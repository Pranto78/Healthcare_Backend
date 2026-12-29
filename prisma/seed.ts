import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcryptjs';
import { localDate, zonedTime } from '../src/common/time.js';
import { PrismaClient, type Role } from '../src/generated/prisma/client.js';

// Fictional demo data. Running it again resets the demo accounts to this state.
const LOCAL_PASSWORD = 'Demo@12345';

const branches = [
  { name: 'Dhanmondi Branch', address: 'House 12, Road 5, Dhanmondi, Dhaka' },
  { name: 'Uttara Branch', address: 'House 8, Sector 7, Uttara, Dhaka' },
];

const users: {
  email: string;
  fullName: string;
  role: Role;
  branch?: string;
}[] = [
  { email: 'admin@healthcare.test', fullName: 'Ayesha Karim', role: 'ADMIN' },
  {
    email: 'reception@healthcare.test',
    fullName: 'Rafiq Hasan',
    role: 'RECEPTIONIST',
    branch: 'Dhanmondi Branch',
  },
  {
    email: 'doctor@healthcare.test',
    fullName: 'Dr. Nadia Rahman',
    role: 'DOCTOR',
  },
  {
    email: 'cardiology@healthcare.test',
    fullName: 'Dr. Arif Hossain',
    role: 'DOCTOR',
  },
  {
    email: 'technician@healthcare.test',
    fullName: 'Tanvir Alam',
    role: 'LAB_TECHNICIAN',
    branch: 'Dhanmondi Branch',
  },
  {
    email: 'reviewer@healthcare.test',
    fullName: 'Dr. Salma Begum',
    role: 'LAB_REVIEWER',
    branch: 'Dhanmondi Branch',
  },
  {
    email: 'patient@healthcare.test',
    fullName: 'Imran Chowdhury',
    role: 'PATIENT',
  },
];

// Every day from 8:00 to 22:00, so the demo has free slots whenever it is tried.
const doctors = [
  {
    email: 'doctor@healthcare.test',
    specialty: 'General medicine',
    feeMinor: 80_000,
    slotMinutes: 15,
    branch: 'Dhanmondi Branch',
  },
  {
    email: 'cardiology@healthcare.test',
    specialty: 'Cardiology',
    feeMinor: 150_000,
    slotMinutes: 20,
    branch: 'Uttara Branch',
  },
];

const patients = [
  {
    fullName: 'Imran Chowdhury',
    phone: '01700000001',
    dateOfBirth: '1990-04-12',
    sex: 'MALE',
    login: 'patient@healthcare.test',
  },
  {
    fullName: 'Farzana Akter',
    phone: '01700000002',
    dateOfBirth: '1984-11-03',
    sex: 'FEMALE',
  },
  {
    fullName: 'Kamal Uddin',
    phone: '01700000003',
    dateOfBirth: '1961-07-25',
    sex: 'MALE',
  },
  {
    fullName: 'Sadia Islam',
    phone: '01700000004',
    dateOfBirth: '2001-02-18',
    sex: 'FEMALE',
  },
  {
    fullName: 'Jamal Mia',
    phone: '01700000005',
    dateOfBirth: '1975-09-30',
    sex: 'MALE',
  },
] as const;

const ZONE = 'Asia/Dhaka';
const MINUTE = 60_000;
// Visits per day for the last 6 days, oldest first, in the order of `doctors`.
const pastWeek = [
  [3, 5, 4, 2, 5, 4],
  [2, 3, 2, 4, 3, 3],
];

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is missing');

// The local password is in a public repository, so it may only be used locally.
const isLocal = ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
const password =
  process.env.SEED_PASSWORD || (isLocal ? LOCAL_PASSWORD : undefined);
if (!password || password.length < 10) {
  throw new Error(
    'Set SEED_PASSWORD (10 or more characters) for this database',
  );
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: url }),
});

try {
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.$transaction(async (tx) => {
    const branchIds = new Map<string, string>();
    for (const branch of branches) {
      const { id } = await tx.branch.upsert({
        where: { name: branch.name },
        create: branch,
        update: branch,
      });
      branchIds.set(branch.name, id);
    }
    const userIds = new Map<string, string>();
    for (const { branch, ...user } of users) {
      const data = {
        ...user,
        passwordHash,
        active: true,
        mustChangePassword: false,
        branchId: branch ? branchIds.get(branch) : null,
      };
      const { id } = await tx.user.upsert({
        where: { email: user.email },
        create: data,
        update: data,
      });
      // Same rule as the app: a new password ends every session.
      await tx.session.deleteMany({ where: { userId: id } });
      userIds.set(user.email, id);
    }

    for (const { email, branch, slotMinutes, ...data } of doctors) {
      const userId = userIds.get(email)!;
      const { id: doctorId } = await tx.doctor.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
      });
      // Hours that were changed by hand stay as they are.
      if (await tx.schedule.count({ where: { doctorId } })) continue;
      await tx.schedule.createMany({
        data: Array.from({ length: 7 }, (_, weekday) => ({
          doctorId,
          branchId: branchIds.get(branch)!,
          weekday,
          startMinute: 8 * 60,
          endMinute: 22 * 60,
          slotMinutes,
        })),
      });
    }

    for (const { dateOfBirth, ...patient } of patients) {
      const { login, ...data } = { login: undefined, ...patient };
      const { fullName, phone } = data;
      if (await tx.patient.findFirst({ where: { fullName, phone } })) continue;
      const userId = login && userIds.get(login);
      if (userId && (await tx.patient.findUnique({ where: { userId } }))) {
        continue;
      }
      await tx.patient.create({
        data: { ...data, userId, dateOfBirth: new Date(dateOfBirth) },
      });
    }

    // One week of visits for the dashboard, only while there are none at all.
    if (await tx.appointment.count()) return;
    const people = await tx.patient.findMany({ orderBy: { number: 'asc' } });
    const now = Date.now();
    for (const [index, { email, branch, slotMinutes }] of doctors.entries()) {
      const { id: doctorId } = await tx.doctor.findUniqueOrThrow({
        where: { userId: userIds.get(email)! },
      });
      const visit = (date: string, startMinute: number, person: number) => {
        const startsAt = zonedTime(date, startMinute, ZONE);
        return {
          doctorId,
          branchId: branchIds.get(branch)!,
          patientId: people[person % people.length].id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + slotMinutes * MINUTE),
          serial: (startMinute - 8 * 60) / slotMinutes + 1,
        };
      };
      // The doctors work at different hours, so no patient is in two places.
      const opens = index === 0 ? 10 * 60 : 15 * 60;
      const past = pastWeek[index].flatMap((count, day) => {
        const date = localDate(new Date(now - (6 - day) * 1440 * MINUTE), ZONE);
        return Array.from({ length: count }, (_, turn) => {
          const row = visit(date, opens + turn * slotMinutes, day + turn);
          if (turn === 3) return { ...row, status: 'NO_SHOW' as const };
          return {
            ...row,
            status: 'COMPLETED' as const,
            calledAt: row.startsAt,
            completedAt: new Date(row.endsAt.getTime() - 2 * MINUTE),
          };
        });
      });
      // Three visits later today, ready to be checked in.
      const today = localDate(new Date(now), ZONE);
      const minuteNow =
        (now - zonedTime(today, 0, ZONE).getTime()) / MINUTE + 30;
      const first = Math.max(8 * 60, Math.ceil(minuteNow / 60) * 60);
      const later =
        index === 0 && first + 3 * slotMinutes <= 22 * 60
          ? [0, 1, 2].map((turn) =>
              visit(today, first + turn * slotMinutes, turn),
            )
          : [];
      await tx.appointment.createMany({ data: [...past, ...later] });
    }
  });
  console.log(`Seeded ${branches.length} branches and ${users.length} users:`);
  for (const user of users)
    console.log(`  ${user.role.padEnd(15)} ${user.email}`);
} finally {
  await prisma.$disconnect();
}

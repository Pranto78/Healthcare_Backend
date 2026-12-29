import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcryptjs';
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
    }
  });
  console.log(`Seeded ${branches.length} branches and ${users.length} users:`);
  for (const user of users)
    console.log(`  ${user.role.padEnd(15)} ${user.email}`);
} finally {
  await prisma.$disconnect();
}

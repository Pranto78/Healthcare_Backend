import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth.decorators.js';
import { localDate } from '../../common/time.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ownBranch } from '../appointments/appointments.service.js';

const DAYS = 7;

export interface DayRow {
  date: string;
  seen: number;
  open: number;
  missed: number;
  waiting: number;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(user: AuthUser) {
    const branchId = user.role === 'RECEPTIONIST' ? ownBranch(user) : undefined;
    const { timezone } = await this.prisma.branch.findFirstOrThrow({
      where: { id: branchId },
      orderBy: { createdAt: 'asc' },
    });
    const today = localDate(new Date(), timezone);
    const mine = Prisma.sql`
      ${branchId ? Prisma.sql`AND a.branch_id = ${branchId}::uuid` : Prisma.empty}
      ${user.role === 'DOCTOR' ? Prisma.sql`AND d.user_id = ${user.id}::uuid` : Prisma.empty}`;

    const [days, doctors, needNewTime] = await Promise.all([
      // Days without visits are included, so the chart has no gaps.
      this.prisma.$queryRaw<DayRow[]>`
        SELECT to_char(day, 'YYYY-MM-DD') AS date,
          count(v.id) FILTER (WHERE v.status = 'COMPLETED')::int AS seen,
          count(v.id) FILTER (WHERE v.status IN
            ('BOOKED', 'CHECKED_IN', 'IN_CONSULTATION', 'SKIPPED'))::int AS open,
          count(v.id) FILTER (WHERE v.status IN ('NO_SHOW', 'CANCELLED'))::int AS missed,
          count(v.id) FILTER (WHERE v.status = 'CHECKED_IN')::int AS waiting
        FROM generate_series(
          ${today}::date - ${DAYS - 1}::int, ${today}::date, interval '1 day') AS day
        LEFT JOIN (
          SELECT a.id, a.status, (a.starts_at AT TIME ZONE ${timezone})::date AS on_day
          FROM appointments a JOIN doctors d ON d.id = a.doctor_id
          WHERE a.starts_at > now() - interval '9 days'
            AND a.starts_at < now() + interval '2 days' ${mine}
        ) v ON v.on_day = day::date
        GROUP BY day ORDER BY day`,
      this.prisma.$queryRaw<
        { name: string; specialty: string; visits: number }[]
      >`
        SELECT u.full_name AS name, d.specialty, count(*)::int AS visits
        FROM appointments a
        JOIN doctors d ON d.id = a.doctor_id JOIN users u ON u.id = d.user_id
        WHERE (a.starts_at AT TIME ZONE ${timezone})::date = ${today}::date
          AND a.status NOT IN ('CANCELLED', 'NEEDS_RESCHEDULE') ${mine}
        GROUP BY d.id, u.full_name, d.specialty
        ORDER BY visits DESC, name LIMIT 6`,
      this.prisma.appointment.count({
        where: {
          status: 'NEEDS_RESCHEDULE',
          branchId,
          ...(user.role === 'DOCTOR' && { doctor: { userId: user.id } }),
        },
      }),
    ]);
    return { today, timezone, days, doctors, needNewTime };
  }
}

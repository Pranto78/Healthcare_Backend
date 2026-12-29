import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth.decorators.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { conflict, forbidden, notFound, stale } from '../../common/errors.js';
import { dayRange, localDate } from '../../common/time.js';
import type {
  AppointmentStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import { brokeRule } from '../../prisma/prisma.errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { FREED, lockDoctor } from '../doctors/doctors.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type {
  CallNextDto,
  QueueAction,
  QueueActionDto,
  QueueQuery,
} from './appointments.dto.js';
import { ownBranch } from './appointments.service.js';
import { averageMinutes, placeInQueue, waitingLine } from './queue.logic.js';

/** People ahead when the "almost next" message is sent. */
const ALMOST_NEXT = 2;

const MOVES: Record<
  QueueAction,
  { from: AppointmentStatus[]; to: AppointmentStatus }
> = {
  'check-in': { from: ['BOOKED'], to: 'CHECKED_IN' },
  skip: { from: ['CHECKED_IN', 'IN_CONSULTATION'], to: 'SKIPPED' },
  return: { from: ['SKIPPED'], to: 'CHECKED_IN' },
  'no-show': { from: ['BOOKED', 'SKIPPED'], to: 'NO_SHOW' },
  complete: { from: ['IN_CONSULTATION'], to: 'COMPLETED' },
};

@Injectable()
export class QueueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async today(user: AuthUser, query: QueueQuery) {
    await this.assertAccess(user, query);
    const rows = await this.rows(this.prisma, query);
    const order = waitingLine(rows).map(({ id }) => id);
    return {
      currentId:
        rows.find(({ status }) => status === 'IN_CONSULTATION')?.id ?? null,
      averageMinutes: Math.round(averageMinutes(rows)),
      // Waiting people in the order they will be called.
      waitingIds: order,
      items: rows.map(({ patient, note, ...row }) => ({
        id: row.id,
        serial: row.serial,
        status: row.status,
        startsAt: row.startsAt,
        calledAt: row.calledAt,
        version: row.version,
        patient,
        note: user.role === 'DOCTOR' ? note : null,
      })),
    };
  }

  /** The patient's own visits today, without anything about other people. */
  async mine(user: AuthUser) {
    const now = new Date();
    const visits = await this.prisma.appointment.findMany({
      where: {
        patient: { userId: user.id },
        status: { notIn: [...FREED, 'NO_SHOW', 'COMPLETED'] },
        startsAt: {
          gte: new Date(now.getTime() - 24 * 60 * 60_000),
          lt: new Date(now.getTime() + 24 * 60 * 60_000),
        },
      },
      include: {
        branch: true,
        doctor: { select: { user: { select: { fullName: true } } } },
      },
      orderBy: { startsAt: 'asc' },
    });
    const today = visits.filter(
      ({ startsAt, branch }) =>
        localDate(startsAt, branch.timezone) ===
        localDate(now, branch.timezone),
    );
    return Promise.all(
      today.map(async (visit) => {
        const rows = await this.rows(this.prisma, visit);
        return {
          id: visit.id,
          serial: visit.serial,
          status: visit.status,
          startsAt: visit.startsAt,
          doctorName: visit.doctor.user.fullName,
          branchName: visit.branch.name,
          timezone: visit.branch.timezone,
          ...placeInQueue(rows, visit.id, now),
        };
      }),
    );
  }

  /** Finishes the current visit and calls the next person. */
  async callNext(user: AuthUser, dto: CallNextDto) {
    await this.assertAccess(user, dto);
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockDoctor(tx, dto.doctorId);
        const rows = await this.rows(tx, dto);
        const current = rows.find(({ status }) => status === 'IN_CONSULTATION');
        // The screen was out of date: a second click, or another device was
        // faster. Nothing changes, and the answer shows the real state.
        if ((current?.id ?? null) !== dto.currentId) return;

        const [next] = waitingLine(rows);
        if (!current && !next) {
          throw conflict('NOBODY_WAITING', 'Nobody is waiting right now.');
        }
        const now = new Date();
        if (current) {
          await tx.appointment.update({
            where: { id: current.id },
            data: {
              status: 'COMPLETED',
              completedAt: now,
              version: { increment: 1 },
            },
          });
          await this.log(tx, user, current.id, 'QUEUE_COMPLETE');
        }
        if (next) {
          await tx.appointment.update({
            where: { id: next.id },
            data: {
              status: 'IN_CONSULTATION',
              calledAt: now,
              version: { increment: 1 },
            },
          });
          await this.log(tx, user, next.id, 'QUEUE_CALLED');
          await this.notifications.toPatient(tx, next.patientId, {
            title: 'It is your turn',
            body: `Serial ${next.serial}: please go to the doctor's room now.`,
            link: '/portal',
          });
        }
        await this.tellAlmostNext(tx, dto);
      });
    } catch (error) {
      if (!brokeRule(error, 'appointments_one_in_consultation')) throw error;
      throw conflict(
        'BUSY_ELSEWHERE',
        'The doctor still has a patient in another queue. Finish that visit first.',
      );
    }
    await this.notifications.deliver();
    return this.today(user, dto);
  }

  async act(
    user: AuthUser,
    id: string,
    action: QueueAction,
    dto: QueueActionDto,
  ) {
    const visit = await this.prisma.appointment.findUnique({
      where: { id },
      include: { branch: true },
    });
    if (!visit) throw notFound('This visit');
    await this.assertAccess(user, visit);
    const { timezone } = visit.branch;
    if (
      localDate(visit.startsAt, timezone) !== localDate(new Date(), timezone)
    ) {
      throw conflict('NOT_TODAY', 'This visit is not today.');
    }
    if (dto.note !== undefined && user.role !== 'DOCTOR') {
      throw forbidden('DOCTOR_ONLY', 'Only the doctor can write a note.');
    }

    const { from, to } = MOVES[action];
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await lockDoctor(tx, visit.doctorId);
      const { count } = await tx.appointment.updateMany({
        where: { id, version: dto.version, status: { in: from } },
        data: {
          status: to,
          version: { increment: 1 },
          note: dto.note,
          ...(action === 'return' && { returnedAt: now }),
          ...(action === 'skip' && { returnedAt: null, calledAt: null }),
          ...(action === 'complete' && { completedAt: now }),
        },
      });
      if (count === 0) throw stale();
      await this.log(
        tx,
        user,
        id,
        `QUEUE_${action.replace('-', '_').toUpperCase()}`,
      );
      if (action === 'skip') {
        await this.notifications.toPatient(tx, visit.patientId, {
          title: 'You missed your turn',
          body: 'We called you but could not find you. Tell reception when you are back and you will be seen next.',
          link: '/portal',
        });
      }
      await this.tellAlmostNext(tx, visit);
    });
    await this.notifications.deliver();
    return this.today(user, visit);
  }

  /** Writes once to each person who has 2 or fewer people ahead. */
  private async tellAlmostNext(
    tx: Prisma.TransactionClient,
    query: QueueQuery,
  ) {
    const rows = await this.rows(tx, query);
    // Before the first patient is called, nobody is "almost next".
    if (!rows.some(({ calledAt }) => calledAt)) return;
    const near = waitingLine(rows)
      .slice(0, ALMOST_NEXT + 1)
      .filter((row) => !row.almostNotifiedAt);
    for (const row of near) {
      await tx.appointment.update({
        where: { id: row.id },
        data: { almostNotifiedAt: new Date() },
      });
      await this.notifications.toPatient(tx, row.patientId, {
        title: 'You are almost next',
        body: `Serial ${row.serial}: please stay near the doctor's room.`,
        link: '/portal',
      });
    }
  }

  private async rows(
    tx: Prisma.TransactionClient,
    { doctorId, branchId }: QueueQuery,
  ) {
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch) throw notFound('This branch');
    return tx.appointment.findMany({
      where: {
        doctorId,
        branchId,
        status: { notIn: FREED },
        startsAt: dayRange(
          localDate(new Date(), branch.timezone),
          branch.timezone,
        ),
      },
      include: {
        patient: { select: { id: true, number: true, fullName: true } },
      },
      orderBy: { serial: 'asc' },
    });
  }

  private async assertAccess(user: AuthUser, query: QueueQuery): Promise<void> {
    if (user.role === 'ADMIN') return;
    if (user.role === 'RECEPTIONIST') {
      if (query.branchId === ownBranch(user)) return;
      throw forbidden('OTHER_BRANCH', 'This queue belongs to another branch.');
    }
    const own = await this.prisma.doctor.count({
      where: { id: query.doctorId, userId: user.id },
    });
    if (!own) throw forbidden('OTHER_DOCTOR', 'This is not your queue.');
  }

  private log(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    entityId: string,
    action: string,
  ) {
    return this.audit.record(tx, {
      actorId: user.id,
      action,
      entityType: 'appointment',
      entityId,
    });
  }
}

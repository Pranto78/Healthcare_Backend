import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth.decorators.js';
import { AuditService } from '../../common/audit/audit.service.js';
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
} from '../../common/errors.js';
import { localDate, weekdayOf } from '../../common/time.js';
import type {
  AppointmentStatus,
  Prisma,
} from '../../generated/prisma/client.js';
import { brokeRule } from '../../prisma/prisma.errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { DoctorProfileDto, LeaveDto, ScheduleDto } from './doctors.dto.js';
import { daySlots, overlaps } from './slots.js';

/** In these states the visit no longer holds its slot. */
export const FREED: AppointmentStatus[] = ['CANCELLED', 'NEEDS_RESCHEDULE'];

/**
 * Booking, leave, schedule changes and the queue all take this lock first, so
 * for one doctor they happen one after another.
 */
export async function lockDoctor(
  tx: Prisma.TransactionClient,
  doctorId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM doctors WHERE id = ${doctorId}::uuid FOR UPDATE`;
  if (!rows.length) throw notFound('This doctor');
}

@Injectable()
export class DoctorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async list() {
    const doctors = await this.prisma.doctor.findMany({
      where: { user: { active: true } },
      orderBy: { user: { fullName: 'asc' } },
      select: {
        id: true,
        userId: true,
        specialty: true,
        feeMinor: true,
        user: { select: { fullName: true } },
        schedules: {
          distinct: ['branchId'],
          select: {
            branch: { select: { id: true, name: true, timezone: true } },
          },
        },
      },
    });
    return doctors.map(({ user, schedules, ...doctor }) => ({
      ...doctor,
      fullName: user.fullName,
      branches: schedules.map(({ branch }) => branch),
    }));
  }

  async saveProfile(actorId: string, id: string, dto: DoctorProfileDto) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.doctor.updateMany({
        where: { id },
        data: dto,
      });
      if (count === 0) throw notFound('This doctor');
      await this.audit.record(tx, {
        actorId,
        action: 'DOCTOR_CHANGED',
        entityType: 'doctor',
        entityId: id,
        details: { ...dto },
      });
    });
  }

  /** Every slot of the day, with whether it can still be booked. */
  async slots(doctorId: string, date: string) {
    const doctor = await this.prisma.doctor.findFirst({
      where: { id: doctorId, user: { active: true } },
      include: { schedules: { include: { branch: true } } },
    });
    if (!doctor) throw notFound('This doctor');
    const slots = daySlots(doctor.schedules, date);
    if (!slots.length) return [];

    const during = {
      startsAt: { lt: slots[slots.length - 1].endsAt },
      endsAt: { gt: slots[0].startsAt },
    };
    const [leaves, booked] = await Promise.all([
      this.prisma.leave.findMany({ where: { doctorId, ...during } }),
      this.prisma.appointment.findMany({
        where: { doctorId, status: { notIn: FREED }, ...during },
        select: { startsAt: true, endsAt: true },
      }),
    ]);
    const now = new Date();
    return slots.map((slot) => ({
      ...slot,
      free:
        slot.startsAt > now &&
        ![...leaves, ...booked].some((busy) => overlaps(slot, busy)),
    }));
  }

  async plan(user: AuthUser, doctorId: string) {
    await this.assertOwn(user, doctorId);
    const [schedules, leaves] = await Promise.all([
      this.prisma.schedule.findMany({
        where: { doctorId },
        include: { branch: { select: { name: true, timezone: true } } },
        orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
      }),
      this.prisma.leave.findMany({
        where: { doctorId, endsAt: { gt: new Date() } },
        orderBy: { startsAt: 'asc' },
      }),
    ]);
    return { schedules, leaves };
  }

  async addSchedule(user: AuthUser, doctorId: string, dto: ScheduleDto) {
    await this.assertOwn(user, doctorId);
    if (dto.endMinute - dto.startMinute < dto.slotMinutes) {
      throw badRequest(
        'WRONG_HOURS',
        'The end time must be after the start time.',
      );
    }
    const branch = await this.prisma.branch.findUnique({
      where: { id: dto.branchId },
    });
    if (!branch) throw notFound('This branch');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockDoctor(tx, doctorId);
        const later = await tx.schedule.count({
          where: {
            doctorId,
            weekday: dto.weekday,
            startMinute: { gt: dto.startMinute },
          },
        });
        // Earlier slots would move the serial numbers patients already have.
        if (later) await this.refuseIfBooked(tx, doctorId, dto.weekday);
        const schedule = await tx.schedule.create({
          data: { doctorId, ...dto },
        });
        await this.audit.record(tx, {
          actorId: user.id,
          action: 'SCHEDULE_ADDED',
          entityType: 'doctor',
          entityId: doctorId,
          details: { ...dto },
        });
        return schedule;
      });
    } catch (error) {
      if (!brokeRule(error, 'schedules_no_overlap')) throw error;
      throw conflict(
        'HOURS_OVERLAP',
        'The doctor already works at that time, here or in another branch.',
      );
    }
  }

  async removeSchedule(user: AuthUser, doctorId: string, id: string) {
    await this.assertOwn(user, doctorId);
    await this.prisma.$transaction(async (tx) => {
      await lockDoctor(tx, doctorId);
      const schedule = await tx.schedule.findFirst({ where: { id, doctorId } });
      if (!schedule) throw notFound('These working hours');
      await this.refuseIfBooked(tx, doctorId, schedule.weekday);
      await tx.schedule.delete({ where: { id } });
      await this.audit.record(tx, {
        actorId: user.id,
        action: 'SCHEDULE_REMOVED',
        entityType: 'doctor',
        entityId: doctorId,
        details: {
          weekday: schedule.weekday,
          startMinute: schedule.startMinute,
        },
      });
    });
  }

  /**
   * Saves the leave, frees every affected visit and writes to each patient, all
   * together. The lock means no booking can slip in between.
   */
  async addLeave(user: AuthUser, doctorId: string, dto: LeaveDto) {
    await this.assertOwn(user, doctorId);
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt || endsAt <= new Date()) {
      throw badRequest(
        'WRONG_LEAVE',
        'The leave must end after it starts, and in the future.',
      );
    }
    const result = await this.prisma.$transaction(async (tx) => {
      await lockDoctor(tx, doctorId);
      const leave = await tx.leave.create({
        data: { doctorId, startsAt, endsAt, reason: dto.reason },
      });
      const affected = await tx.appointment.findMany({
        where: {
          doctorId,
          status: { in: ['BOOKED', 'CHECKED_IN', 'SKIPPED'] },
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
        include: {
          branch: { select: { timezone: true } },
          doctor: { select: { user: { select: { fullName: true } } } },
        },
      });
      await tx.appointment.updateMany({
        where: { id: { in: affected.map(({ id }) => id) } },
        data: { status: 'NEEDS_RESCHEDULE', version: { increment: 1 } },
      });
      for (const visit of affected) {
        await this.notifications.toPatient(tx, visit.patientId, {
          title: 'Please choose a new time',
          body: `${visit.doctor.user.fullName} is not available on ${formatTime(visit.startsAt, visit.branch.timezone)}. Your visit was not cancelled; choose a new time that suits you.`,
          link: `/portal/book?move=${visit.id}`,
        });
      }
      await this.audit.record(tx, {
        actorId: user.id,
        action: 'LEAVE_ADDED',
        entityType: 'doctor',
        entityId: doctorId,
        details: {
          startsAt: dto.startsAt,
          endsAt: dto.endsAt,
          appointments: affected.map(({ id }) => id),
        },
      });
      return { leave, affected: affected.length };
    });
    await this.notifications.deliver();
    return result;
  }

  async removeLeave(user: AuthUser, doctorId: string, id: string) {
    await this.assertOwn(user, doctorId);
    await this.prisma.$transaction(async (tx) => {
      await lockDoctor(tx, doctorId);
      const { count } = await tx.leave.deleteMany({ where: { id, doctorId } });
      if (count === 0) throw notFound('This leave');
      await this.audit.record(tx, {
        actorId: user.id,
        action: 'LEAVE_REMOVED',
        entityType: 'doctor',
        entityId: doctorId,
      });
    });
  }

  /** Admin manages every doctor; a doctor only their own plan. */
  private async assertOwn(user: AuthUser, doctorId: string): Promise<void> {
    if (user.role === 'ADMIN') return;
    const own = await this.prisma.doctor.count({
      where: { id: doctorId, userId: user.id },
    });
    if (!own) {
      throw forbidden(
        'NOT_YOUR_PLAN',
        'You can only change your own schedule.',
      );
    }
  }

  private async refuseIfBooked(
    tx: Prisma.TransactionClient,
    doctorId: string,
    weekday: number,
  ): Promise<void> {
    const upcoming = await tx.appointment.findMany({
      where: {
        doctorId,
        status: { notIn: FREED },
        endsAt: { gt: new Date() },
      },
      select: { startsAt: true, branch: { select: { timezone: true } } },
    });
    const booked = upcoming.filter(
      ({ startsAt, branch }) =>
        weekdayOf(localDate(startsAt, branch.timezone)) === weekday,
    ).length;
    if (!booked) return;
    throw conflict(
      'HAS_BOOKINGS',
      `${booked} upcoming visit(s) are booked on this weekday. Add leave for those days first, so the patients are told.`,
    );
  }
}

export const formatTime = (time: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(time);

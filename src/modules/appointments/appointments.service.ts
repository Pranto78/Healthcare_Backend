import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth.decorators.js';
import { AuditService } from '../../common/audit/audit.service.js';
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  stale,
} from '../../common/errors.js';
import { toSkipTake } from '../../common/pagination.js';
import { dayRange, localDate } from '../../common/time.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { brokeRule } from '../../prisma/prisma.errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { FREED, formatTime, lockDoctor } from '../doctors/doctors.service.js';
import { daySlots } from '../doctors/slots.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type {
  BookDto,
  ListAppointmentsQuery,
  RescheduleDto,
} from './appointments.dto.js';

const DAYS_AHEAD = 60;
const DAY = 24 * 60 * 60_000;

const FIELDS = {
  id: true,
  startsAt: true,
  endsAt: true,
  serial: true,
  status: true,
  version: true,
  doctorId: true,
  branch: { select: { id: true, name: true, timezone: true } },
  doctor: { select: { specialty: true, user: { select: { fullName: true } } } },
  patient: { select: { id: true, number: true, fullName: true, phone: true } },
} satisfies Prisma.AppointmentSelect;

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async book(user: AuthUser, dto: BookDto) {
    const patientId = await this.patientFor(user, dto.patientId);
    const visit = await this.saveSlot(() =>
      this.prisma.$transaction(async (tx) => {
        await lockDoctor(tx, dto.doctorId);
        const slot = await this.findFreeSlot(tx, user, dto);
        const created = await tx.appointment.create({
          data: { patientId, doctorId: dto.doctorId, ...slot },
          select: FIELDS,
        });
        await this.audit.record(tx, {
          actorId: user.id,
          action: 'APPOINTMENT_BOOKED',
          entityType: 'appointment',
          entityId: created.id,
          details: { startsAt: dto.startsAt, serial: created.serial },
        });
        await this.notifications.toPatient(tx, patientId, {
          title: 'Your visit is booked',
          body: `${created.doctor.user.fullName}, ${formatTime(created.startsAt, created.branch.timezone)}, ${created.branch.name}. Your serial is ${created.serial}.`,
          link: '/portal',
        });
        return created;
      }),
    );
    await this.notifications.deliver();
    return flat(visit);
  }

  async reschedule(user: AuthUser, id: string, dto: RescheduleDto) {
    const old = await this.findOwn(user, id);
    const visit = await this.saveSlot(() =>
      this.prisma.$transaction(async (tx) => {
        // Always in the same order, so two moves cannot wait for each other.
        for (const doctorId of [
          ...new Set([old.doctorId, dto.doctorId]),
        ].sort()) {
          await lockDoctor(tx, doctorId);
        }
        // Freed first, so moving to a time next to the old one is possible.
        const { count } = await tx.appointment.updateMany({
          where: {
            id,
            version: dto.version,
            status: { in: ['BOOKED', 'NEEDS_RESCHEDULE'] },
          },
          data: { status: 'NEEDS_RESCHEDULE' },
        });
        if (count === 0) throw stale();
        const slot = await this.findFreeSlot(tx, user, dto);
        const moved = await tx.appointment.update({
          where: { id },
          data: {
            ...slot,
            doctorId: dto.doctorId,
            status: 'BOOKED',
            returnedAt: null,
            almostNotifiedAt: null,
            version: { increment: 1 },
          },
          select: FIELDS,
        });
        await this.audit.record(tx, {
          actorId: user.id,
          action: 'APPOINTMENT_MOVED',
          entityType: 'appointment',
          entityId: id,
          details: { from: old.startsAt.toISOString(), to: dto.startsAt },
        });
        await this.notifications.toPatient(tx, old.patientId, {
          title: 'Your visit has a new time',
          body: `${moved.doctor.user.fullName}, ${formatTime(moved.startsAt, moved.branch.timezone)}, ${moved.branch.name}. Your serial is ${moved.serial}.`,
          link: '/portal',
        });
        return moved;
      }),
    );
    await this.notifications.deliver();
    return flat(visit);
  }

  async cancel(user: AuthUser, id: string, version: number) {
    const visit = await this.findOwn(user, id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.appointment.updateMany({
        where: {
          id,
          version,
          status: {
            in: ['BOOKED', 'CHECKED_IN', 'SKIPPED', 'NEEDS_RESCHEDULE'],
          },
        },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
      if (count === 0) throw stale();
      await this.audit.record(tx, {
        actorId: user.id,
        action: 'APPOINTMENT_CANCELLED',
        entityType: 'appointment',
        entityId: id,
      });
      if (user.role !== 'PATIENT') {
        await this.notifications.toPatient(tx, visit.patientId, {
          title: 'Your visit was cancelled',
          body: `The clinic cancelled your visit on ${formatTime(visit.startsAt, visit.branch.timezone)}. You can book a new time online.`,
          link: '/portal/book',
        });
      }
    });
    await this.notifications.deliver();
  }

  async list(user: AuthUser, query: ListAppointmentsQuery) {
    const { date, doctorId, status, page, pageSize } = query;
    const branchId = user.role === 'RECEPTIONIST' ? ownBranch(user) : undefined;
    // One business, so all branches share a day; the first zone decides it.
    const { timezone } = await this.prisma.branch.findFirstOrThrow({
      where: { id: branchId },
      orderBy: { createdAt: 'asc' },
    });
    const where: Prisma.AppointmentWhereInput = {
      branchId,
      doctorId,
      status,
      ...(user.role === 'DOCTOR' && { doctor: { userId: user.id } }),
      ...(date && { startsAt: dayRange(date, timezone) }),
    };
    const [items, total] = await Promise.all([
      this.prisma.appointment.findMany({
        where,
        select: FIELDS,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        ...toSkipTake(query),
      }),
      this.prisma.appointment.count({ where }),
    ]);
    return { items: items.map(flat), total, page, pageSize };
  }

  async mine(user: AuthUser) {
    const items = await this.prisma.appointment.findMany({
      where: { patient: { userId: user.id } },
      select: FIELDS,
      orderBy: { startsAt: 'desc' },
      take: 50,
    });
    return items.map(flat);
  }

  /** The visit, if this user may change it. Otherwise it "does not exist". */
  private async findOwn(user: AuthUser, id: string) {
    const visit = await this.prisma.appointment.findFirst({
      where: {
        id,
        ...(user.role === 'PATIENT' && { patient: { userId: user.id } }),
        ...(user.role === 'RECEPTIONIST' && { branchId: ownBranch(user) }),
      },
      include: { branch: true },
    });
    if (!visit) throw notFound('This visit');
    return visit;
  }

  private async patientFor(
    user: AuthUser,
    patientId?: string,
  ): Promise<string> {
    if (user.role === 'PATIENT') {
      const own = await this.prisma.patient.findUnique({
        where: { userId: user.id },
      });
      if (own) return own.id;
      throw badRequest('PROFILE_REQUIRED', 'Add your details before booking.');
    }
    if (!patientId) throw badRequest('PATIENT_REQUIRED', 'Choose a patient.');
    if (!(await this.prisma.patient.count({ where: { id: patientId } }))) {
      throw notFound('This patient');
    }
    return patientId;
  }

  /** Runs with the doctor locked, so what it sees stays true until the commit. */
  private async findFreeSlot(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    dto: { doctorId: string; startsAt: string },
  ) {
    const startsAt = new Date(dto.startsAt);
    const now = Date.now();
    if (
      startsAt.getTime() <= now ||
      startsAt.getTime() > now + DAYS_AHEAD * DAY
    ) {
      throw badRequest(
        'WRONG_TIME',
        `Choose a time in the next ${DAYS_AHEAD} days.`,
      );
    }
    const doctor = await tx.doctor.findUniqueOrThrow({
      where: { id: dto.doctorId },
      include: {
        user: { select: { active: true } },
        schedules: { include: { branch: true } },
      },
    });
    const zones = new Set(
      doctor.schedules.map(({ branch }) => branch.timezone),
    );
    const slot = [...zones]
      .flatMap((zone) => daySlots(doctor.schedules, localDate(startsAt, zone)))
      .find((one) => one.startsAt.getTime() === startsAt.getTime());
    if (!slot || !doctor.user.active) {
      throw conflict(
        'NOT_WORKING',
        'The doctor does not see patients at that time.',
      );
    }
    if (user.role === 'RECEPTIONIST' && slot.branchId !== user.branchId) {
      throw forbidden(
        'OTHER_BRANCH',
        'You can only book visits in your own branch.',
      );
    }

    const during = {
      startsAt: { lt: slot.endsAt },
      endsAt: { gt: slot.startsAt },
    };
    const { doctorId } = dto;
    if (await tx.leave.count({ where: { doctorId, ...during } })) {
      throw conflict(
        'ON_LEAVE',
        'The doctor is away at that time. Choose another one.',
      );
    }
    if (
      await tx.appointment.count({
        where: { doctorId, status: { notIn: FREED }, ...during },
      })
    ) {
      throw slotTaken();
    }
    return slot;
  }

  /** The database has the last word, also if the checks above ever miss a case. */
  private async saveSlot<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (error) {
      if (brokeRule(error, 'appointments_doctor_free')) throw slotTaken();
      if (brokeRule(error, 'appointments_patient_free')) {
        throw conflict(
          'PATIENT_BUSY',
          'The patient already has a visit at that time.',
        );
      }
      throw error;
    }
  }
}

const slotTaken = () =>
  conflict('SLOT_TAKEN', 'That slot was just taken. Choose another free time.');

export function ownBranch(user: AuthUser): string {
  if (user.branchId) return user.branchId;
  throw forbidden('NO_BRANCH', 'Your account has no branch yet. Ask an Admin.');
}

function flat<
  T extends { doctor: { specialty: string; user: { fullName: string } } },
>({ doctor, ...visit }: T) {
  return {
    ...visit,
    doctorName: doctor.user.fullName,
    specialty: doctor.specialty,
  };
}

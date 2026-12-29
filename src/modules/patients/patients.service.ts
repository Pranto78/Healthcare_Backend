import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth.decorators.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { badRequest, conflict, notFound, stale } from '../../common/errors.js';
import { toSkipTake } from '../../common/pagination.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { brokeRule, isUniqueViolation } from '../../prisma/prisma.errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type {
  CreatePatientDto,
  OwnProfileDto,
  SearchPatientsQuery,
  UpdatePatientDto,
} from './patients.dto.js';

const FIELDS = {
  id: true,
  number: true,
  fullName: true,
  phone: true,
  dateOfBirth: true,
  sex: true,
  address: true,
  version: true,
  user: { select: { email: true } },
} satisfies Prisma.PatientSelect;

@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Searches all branches: a patient has one record everywhere. */
  async search(query: SearchPatientsQuery) {
    const { search, page, pageSize } = query;
    const number = /^(?:p-)?0*(\d{1,9})$/i.exec(search ?? '')?.[1];
    const where: Prisma.PatientWhereInput = search
      ? {
          OR: [
            { fullName: { contains: search, mode: 'insensitive' } },
            { phone: { contains: search } },
            ...(number ? [{ number: Number(number) }] : []),
          ],
        }
      : {};
    const [items, total] = await Promise.all([
      this.prisma.patient.findMany({
        where,
        select: FIELDS,
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        ...toSkipTake(query),
      }),
      this.prisma.patient.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async create(actorId: string, { confirmedNew, ...dto }: CreatePatientDto) {
    const dateOfBirth = toBirthDate(dto.dateOfBirth);
    const similar = await this.prisma.patient.count({
      where: {
        dateOfBirth,
        OR: [
          { phone: dto.phone },
          { fullName: { equals: dto.fullName, mode: 'insensitive' } },
        ],
      },
    });
    if (similar && !confirmedNew) {
      throw conflict(
        'POSSIBLE_DUPLICATE',
        'A patient with this birth date and the same name or phone already exists. Check the list before adding a new record.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const patient = await tx.patient.create({
        data: { ...dto, dateOfBirth },
        select: FIELDS,
      });
      await this.audit.record(tx, {
        actorId,
        action: 'PATIENT_CREATED',
        entityType: 'patient',
        entityId: patient.id,
        details: { similarRecords: similar },
      });
      return patient;
    });
  }

  own(user: AuthUser) {
    return this.prisma.patient.findUnique({
      where: { userId: user.id },
      select: FIELDS,
    });
  }

  /**
   * A new record for this login. It is never joined to an existing one, even if
   * the details match; reception does that after checking an ID.
   */
  async createOwn(user: AuthUser, dto: OwnProfileDto) {
    const dateOfBirth = toBirthDate(dto.dateOfBirth);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const patient = await tx.patient.create({
          data: {
            ...dto,
            dateOfBirth,
            fullName: user.fullName,
            userId: user.id,
          },
          select: FIELDS,
        });
        await this.audit.record(tx, {
          actorId: user.id,
          action: 'PATIENT_CREATED',
          entityType: 'patient',
          entityId: patient.id,
          details: { byPatient: true },
        });
        return patient;
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw conflict('PROFILE_EXISTS', 'Your details are already saved.');
    }
  }

  /** Opening a record is written to the audit log. */
  async open(user: AuthUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const isDoctor = user.role === 'DOCTOR';
      const patient = await tx.patient.findFirst({
        // A doctor only opens their own patients.
        where: {
          id,
          ...(isDoctor && {
            appointments: { some: { doctor: { userId: user.id } } },
          }),
        },
        select: {
          ...FIELDS,
          appointments: {
            orderBy: { startsAt: 'desc' },
            take: 20,
            select: {
              id: true,
              startsAt: true,
              status: true,
              note: true,
              branch: { select: { name: true, timezone: true } },
              doctor: {
                select: { userId: true, user: { select: { fullName: true } } },
              },
            },
          },
        },
      });
      if (!patient) throw notFound('This patient');
      await this.audit.record(tx, {
        actorId: user.id,
        action: 'PATIENT_VIEWED',
        entityType: 'patient',
        entityId: id,
      });
      return {
        ...patient,
        appointments: patient.appointments.map(
          ({ note, doctor, ...visit }) => ({
            ...visit,
            doctorName: doctor.user.fullName,
            // Notes stay with the doctor who wrote them.
            note: doctor.userId === user.id ? note : null,
          }),
        ),
      };
    });
  }

  async update(actorId: string, id: string, dto: UpdatePatientDto) {
    const { version, ...data } = dto;
    const dateOfBirth = toBirthDate(dto.dateOfBirth);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.patient.updateMany({
        where: { id, version },
        data: { ...data, dateOfBirth, version: { increment: 1 } },
      });
      if (count === 0) {
        if (await tx.patient.count({ where: { id } })) throw stale();
        throw notFound('This patient');
      }
      await this.audit.record(tx, {
        actorId,
        action: 'PATIENT_UPDATED',
        entityType: 'patient',
        entityId: id,
      });
      return tx.patient.findUniqueOrThrow({ where: { id }, select: FIELDS });
    });
  }

  /**
   * Joins a login to a medical record after reception has checked an ID. If the
   * patient already made a record online, its visits move here and it is removed.
   */
  async linkLogin(actorId: string, id: string, email: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.findFirst({
          where: { email, role: 'PATIENT', active: true },
          include: { patient: true },
        });
        if (!user) throw notFound('A patient login with this email');
        const target = await tx.patient.findUnique({ where: { id } });
        if (!target) throw notFound('This patient');
        if (target.userId) {
          throw conflict('HAS_LOGIN', 'This record already has a login.');
        }
        if (user.patient) {
          await tx.appointment.updateMany({
            where: { patientId: user.patient.id },
            data: { patientId: id },
          });
          await tx.patient.delete({ where: { id: user.patient.id } });
        }
        await this.audit.record(tx, {
          actorId,
          action: 'LOGIN_LINKED',
          entityType: 'patient',
          entityId: id,
          details: {
            userId: user.id,
            mergedPatientNumber: user.patient?.number ?? null,
          },
        });
        return tx.patient.update({
          where: { id },
          data: { userId: user.id, version: { increment: 1 } },
          select: FIELDS,
        });
      });
    } catch (error) {
      if (brokeRule(error, 'appointments_patient_free')) {
        throw conflict(
          'VISITS_OVERLAP',
          'Both records have a visit at the same time. Cancel one of them first.',
        );
      }
      throw error;
    }
  }
}

function toBirthDate(value: string): Date {
  const date = new Date(`${value}T00:00:00Z`);
  if (date.getTime() > Date.now() || date.getUTCFullYear() < 1900) {
    throw badRequest('WRONG_BIRTH_DATE', 'Check the date of birth.');
  }
  return date;
}

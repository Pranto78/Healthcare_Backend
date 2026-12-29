import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service.js';
import { toSkipTake } from '../../common/pagination.js';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { isUniqueViolation } from '../../prisma/prisma.errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { hashPassword } from '../auth/password.js';
import { SessionService } from '../auth/session.service.js';
import type { CreateStaffDto, ListUsersQuery } from './users.dto.js';

/** These roles work in one branch and only see that branch. */
const BRANCH_ROLES: Role[] = ['RECEPTIONIST', 'LAB_TECHNICIAN', 'LAB_REVIEWER'];

// Listed one by one, so the password hash can never be returned by accident.
const PUBLIC_FIELDS = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
  active: true,
  mustChangePassword: true,
  branch: { select: { id: true, name: true } },
  createdAt: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListUsersQuery) {
    const { role, search, page, pageSize } = query;
    const where: Prisma.UserWhereInput = {
      role,
      ...(search && {
        OR: [
          { fullName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: PUBLIC_FIELDS,
        orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
        ...toSkipTake(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async createStaff(actorId: string, dto: CreateStaffDto) {
    const { temporaryPassword, ...data } = dto;
    if (BRANCH_ROLES.includes(data.role) && !data.branchId) {
      throw new BadRequestException({
        code: 'BRANCH_REQUIRED',
        message: 'Choose the branch this person works in.',
      });
    }
    if (
      data.branchId &&
      !(await this.prisma.branch.findUnique({ where: { id: data.branchId } }))
    ) {
      throw new BadRequestException({
        code: 'BRANCH_NOT_FOUND',
        message: 'That branch does not exist.',
      });
    }

    const passwordHash = await hashPassword(temporaryPassword);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { ...data, passwordHash, mustChangePassword: true },
          select: PUBLIC_FIELDS,
        });
        if (user.role === 'DOCTOR') {
          await tx.doctor.create({ data: { userId: user.id } });
        }
        await this.audit.record(tx, {
          actorId,
          action: 'USER_CREATED',
          entityType: 'user',
          entityId: user.id,
          details: { role: user.role },
        });
        return user;
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException({
        code: 'EMAIL_TAKEN',
        message: 'An account with this email already exists.',
      });
    }
  }

  async setTemporaryPassword(actorId: string, id: string, password: string) {
    this.refuseSelf(actorId, id);
    const passwordHash = await hashPassword(password);
    return this.change(actorId, id, 'TEMPORARY_PASSWORD_SET', {
      passwordHash,
      mustChangePassword: true,
    });
  }

  async setActive(actorId: string, id: string, active: boolean) {
    this.refuseSelf(actorId, id);
    return this.change(
      actorId,
      id,
      active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      { active },
    );
  }

  /** Both changes end the person's sessions at once. */
  private change(
    actorId: string,
    id: string,
    action: string,
    data: Prisma.UserUpdateManyMutationInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id }, data });
      if (count === 0) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'That user does not exist.',
        });
      }
      await this.sessions.endAll(tx, id);
      await this.audit.record(tx, {
        actorId,
        action,
        entityType: 'user',
        entityId: id,
      });
      return tx.user.findUniqueOrThrow({
        where: { id },
        select: PUBLIC_FIELDS,
      });
    });
  }

  /** Stops an Admin from locking themselves out. */
  private refuseSelf(actorId: string, id: string): void {
    if (actorId !== id) return;
    throw new BadRequestException({
      code: 'OWN_ACCOUNT',
      message: 'You cannot do this to your own account.',
    });
  }
}

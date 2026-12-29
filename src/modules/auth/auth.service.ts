import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthUser } from '../../common/auth.decorators.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { sha256 } from '../../common/crypto.js';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import type { User } from '../../generated/prisma/client.js';
import { isUniqueViolation } from '../../prisma/prisma.errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { ChangePasswordDto, LoginDto, RegisterDto } from './auth.dto.js';
import { hashPassword, verifyPassword } from './password.js';
import { SessionService } from './session.service.js';

const PASSWORD_ATTEMPTS = { max: 10, windowSeconds: 15 * 60 };
// One limit for everybody, until the live site shows which header holds the
// real visitor address (Part 0). A limit per address replaces it then.
const REGISTRATIONS = { max: 100, windowSeconds: 60 * 60 };

export interface LoginResult {
  user: AuthUser;
  token: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async login({ email, password }: LoginDto): Promise<LoginResult> {
    const limitKey = `login:${email}`;
    // Counted before the check, so parallel guesses cannot pass the limit.
    await this.countAttempt(limitKey, PASSWORD_ATTEMPTS);

    const user = await this.prisma.user.findUnique({ where: { email } });
    const matches = await verifyPassword(password, user?.passwordHash);
    if (!user || !matches || !user.active) {
      await this.audit.record(this.prisma, {
        actorId: null,
        action: 'LOGIN_FAILED',
        entityType: 'user',
        entityId: user?.id,
        // The typed email is not kept: people sometimes type a password there.
        details: { reason: failureReason(user, matches) },
      });
      throw new UnauthorizedException({
        code: 'WRONG_LOGIN',
        message: 'The email or password is not correct.',
      });
    }

    const token = await this.prisma.$transaction(async (tx) => {
      // The password may have changed, or the account been turned off, while
      // the hash was being checked. The lock makes such a change wait for us,
      // and it then ends this session too.
      const unchanged = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM users
        WHERE id = ${user.id}::uuid AND active
          AND password_hash = ${user.passwordHash}
        FOR SHARE`;
      if (!unchanged.length) {
        throw new UnauthorizedException({
          code: 'WRONG_LOGIN',
          message: 'The email or password is not correct.',
        });
      }
      await this.audit.record(tx, {
        actorId: user.id,
        action: 'LOGIN',
        entityType: 'user',
        entityId: user.id,
      });
      return this.sessions.create(tx, user);
    });
    await this.rateLimit.clear(limitKey);
    return { user: toAuthUser(user), token };
  }

  /** Creates a login only. Reception links it to a medical record after an ID check. */
  async register(dto: RegisterDto): Promise<LoginResult> {
    await this.countAttempt('register', REGISTRATIONS);
    const passwordHash = await hashPassword(dto.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: dto.email,
            fullName: dto.fullName,
            phone: dto.phone,
            passwordHash,
            role: 'PATIENT',
          },
        });
        await this.audit.record(tx, {
          actorId: user.id,
          action: 'REGISTER',
          entityType: 'user',
          entityId: user.id,
        });
        const token = await this.sessions.create(tx, user);
        return { user: toAuthUser(user), token };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException({
        code: 'EMAIL_TAKEN',
        message: 'An account with this email already exists. Try logging in.',
      });
    }
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.prisma.$transaction(async (tx) => {
      const tokenHash = sha256(token);
      const session = await tx.session.findUnique({ where: { tokenHash } });
      const { count } = await tx.session.deleteMany({ where: { tokenHash } });
      if (!session || count === 0) return;
      await this.audit.record(tx, {
        actorId: session.userId,
        action: 'LOGOUT',
        entityType: 'user',
        entityId: session.userId,
      });
    });
  }

  /** Ends every session of the user, then starts a new one for this browser. */
  async changePassword(
    { id }: AuthUser,
    { currentPassword, newPassword }: ChangePasswordDto,
  ): Promise<LoginResult> {
    const limitKey = `password:${id}`;
    await this.countAttempt(limitKey, PASSWORD_ATTEMPTS);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id } });
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new BadRequestException({
        code: 'WRONG_PASSWORD',
        message: 'Your current password is not correct.',
      });
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException({
        code: 'SAME_PASSWORD',
        message: 'Choose a password that is different from the current one.',
      });
    }

    const passwordHash = await hashPassword(newPassword);
    const token = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id, active: true, passwordHash: user.passwordHash },
        data: { passwordHash, mustChangePassword: false },
      });
      if (count === 0) {
        throw new ConflictException({
          code: 'PASSWORD_CHANGED_ELSEWHERE',
          message: 'Your password was just changed. Please log in again.',
        });
      }
      await this.sessions.endAll(tx, id);
      await this.audit.record(tx, {
        actorId: id,
        action: 'PASSWORD_CHANGED',
        entityType: 'user',
        entityId: id,
      });
      return this.sessions.create(tx, user);
    });
    await this.rateLimit.clear(limitKey);
    return { user: { ...toAuthUser(user), mustChangePassword: false }, token };
  }

  private async countAttempt(
    key: string,
    limit: { max: number; windowSeconds: number },
  ): Promise<void> {
    const { count, retryAfterSeconds } = await this.rateLimit.hit(
      key,
      limit.windowSeconds,
    );
    if (count <= limit.max) return;
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    throw new HttpException(
      {
        code: 'TOO_MANY_ATTEMPTS',
        message: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

function failureReason(user: User | null, matches: boolean): string {
  if (!user) return 'no_account';
  return matches ? 'account_off' : 'wrong_password';
}

const toAuthUser = (user: User): AuthUser => ({
  id: user.id,
  email: user.email,
  fullName: user.fullName,
  role: user.role,
  branchId: user.branchId,
  mustChangePassword: user.mustChangePassword,
});

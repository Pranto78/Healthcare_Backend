import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import type { AuthUser } from '../../common/auth.decorators.js';
import { sha256 } from '../../common/crypto.js';
import type { Env } from '../../config/env.js';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const MINUTE = 60_000;
/** Saves a write on most requests; a session may end up to a minute early. */
const RENEW_AFTER = MINUTE;

const idleTime = (role: Role) =>
  role === 'PATIENT' ? 7 * 24 * 60 * MINUTE : 30 * MINUTE;

@Injectable()
export class SessionService {
  private readonly cookieName: string;
  private readonly cookieOptions: CookieOptions;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    // Browsers accept a `__Host-` cookie only over https.
    const secure = config
      .get('APP_ORIGIN', { infer: true })
      .startsWith('https://');
    this.cookieName = secure ? '__Host-session' : 'session';
    this.cookieOptions = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
  }

  /** Returns the token for the cookie. Only its hash is stored. */
  async create(
    tx: Prisma.TransactionClient,
    user: { id: string; role: Role },
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    await tx.session.deleteMany({
      where: { userId: user.id, expiresAt: { lte: now } },
    });
    await tx.session.create({
      data: {
        tokenHash: sha256(token),
        userId: user.id,
        expiresAt: new Date(now.getTime() + idleTime(user.role)),
      },
    });
    return token;
  }

  async endAll(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.session.deleteMany({ where: { userId } });
  }

  async authenticate(req: Request, res: Response): Promise<AuthUser | null> {
    const token = this.readToken(req);
    if (!token) return null;

    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: true },
    });
    const now = Date.now();
    if (!session?.user.active || session.expiresAt.getTime() <= now) {
      return null;
    }

    const { user } = session;
    // A screen that refreshes by itself does not count as activity. Otherwise
    // a forgotten open page would keep a staff session alive for ever.
    const isActivity = req.headers['x-background'] === undefined;
    if (isActivity && now - session.lastSeenAt.getTime() > RENEW_AFTER) {
      // updateMany: a logout at this moment may already have removed the row.
      const { count } = await this.prisma.session.updateMany({
        where: { id: session.id },
        data: {
          lastSeenAt: new Date(now),
          expiresAt: new Date(now + idleTime(user.role)),
        },
      });
      if (count === 0) return null;
      this.setCookie(res, token, user.role);
    }
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      branchId: user.branchId,
      mustChangePassword: user.mustChangePassword,
    };
  }

  readToken(req: Request): string | undefined {
    const value = (req.cookies as Record<string, unknown> | undefined)?.[
      this.cookieName
    ];
    return typeof value === 'string' && value ? value : undefined;
  }

  setCookie(res: Response, token: string, role: Role): void {
    res.cookie(this.cookieName, token, {
      ...this.cookieOptions,
      maxAge: idleTime(role),
    });
  }

  clearCookie(res: Response): void {
    res.clearCookie(this.cookieName, this.cookieOptions);
  }
}

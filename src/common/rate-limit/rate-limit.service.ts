import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { sha256 } from '../crypto.js';

/** Counters live in PostgreSQL because server instances do not share memory. */
@Injectable()
export class RateLimitService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Counts one attempt, in a single statement so parallel attempts are all
   * counted. The key is hashed because it may hold an email address.
   */
  async hit(
    key: string,
    windowSeconds: number,
  ): Promise<{ count: number; retryAfterSeconds: number }> {
    if (Math.random() < 0.01) await this.removeExpired();
    const [row] = await this.prisma.$queryRaw<
      { count: number; retryAfterSeconds: number }[]
    >`
      INSERT INTO rate_limits AS r (key, count, expires_at)
      VALUES (${sha256(key)}, 1, now() + make_interval(secs => ${windowSeconds}))
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN r.expires_at <= now() THEN 1 ELSE r.count + 1 END,
        expires_at = CASE WHEN r.expires_at <= now()
          THEN excluded.expires_at ELSE r.expires_at END
      RETURNING count,
        ceil(extract(epoch FROM expires_at - now()))::int AS "retryAfterSeconds"`;
    return row;
  }

  async clear(key: string): Promise<void> {
    await this.prisma.rateLimit.deleteMany({ where: { key: sha256(key) } });
  }

  private async removeExpired(): Promise<void> {
    await this.prisma.rateLimit.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
  }
}

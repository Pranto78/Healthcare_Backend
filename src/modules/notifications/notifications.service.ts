import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface Message {
  title: string;
  body: string;
  link?: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly simulated: boolean;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.simulated = config.get('EMAIL_MODE', { infer: true }) === 'simulated';
  }

  /**
   * Saves the message in the caller's transaction, so it cannot be lost and is
   * never about something that did not happen. A patient without a login gets
   * nothing here; reception sees them in its own lists.
   */
  async toPatient(
    tx: Prisma.TransactionClient,
    patientId: string,
    message: Message,
  ): Promise<void> {
    const { user } = await tx.patient.findUniqueOrThrow({
      where: { id: patientId },
      select: { user: { select: { id: true, email: true } } },
    });
    if (!user) return;
    await tx.notification.create({ data: { userId: user.id, ...message } });
    await tx.emailOutbox.create({
      data: { toEmail: user.email, subject: message.title, body: message.body },
    });
  }

  /** Call after the transaction. A failure here never undoes the action. */
  async deliver(): Promise<void> {
    try {
      const pending = { status: 'PENDING' } as const;
      if (this.simulated) {
        await this.prisma.emailOutbox.updateMany({
          where: pending,
          data: { status: 'SENT', sentAt: new Date() },
        });
      } else if (await this.prisma.emailOutbox.count({ where: pending })) {
        this.logger.warn(
          'No email provider is connected yet; emails are waiting',
        );
      }
    } catch (error) {
      this.logger.error('Emails could not be sent; they stay pending', error);
    }
  }

  async list(userId: string) {
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 30,
        omit: { userId: true },
      }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { items, unread };
  }

  async markRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
  }
}

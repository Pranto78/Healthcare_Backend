import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';

export interface AuditEntry {
  /** Who did it. Null when nobody is logged in, such as a failed login. */
  actorId: string | null;
  action: string;
  entityType: string;
  entityId?: string;
  /** Never put passwords, tokens or medical values here. */
  details?: Prisma.InputJsonObject;
}

@Injectable()
export class AuditService {
  /**
   * Takes the caller's transaction, so a change and its audit row are saved
   * together or not at all.
   */
  async record(tx: Prisma.TransactionClient, entry: AuditEntry): Promise<void> {
    await tx.auditLog.create({ data: entry });
  }
}

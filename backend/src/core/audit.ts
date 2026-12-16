import type { DbExecutor } from '../db/index.js';
import { auditLogs } from '../db/schema/index.js';

export interface AuditInput {
  actorId?: number | null;
  actorName?: string | null;
  action: string;
  entityType: string;
  entityId?: number | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

export function writeAudit(db: DbExecutor, input: AuditInput): void {
  db.insert(auditLogs)
    .values({
      actorId: input.actorId ?? null,
      actorName: input.actorName ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      before: input.before ?? null,
      after: input.after ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    })
    .run();
}

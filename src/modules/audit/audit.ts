import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { auditLog } from './schema';

export type AuditActor = { type: 'user'; userId: string } | { type: 'system' } | { type: 'public' };

export interface AuditEntry {
  actor: AuditActor;
  /** Dotted verb, e.g. `auth.login.succeeded`, `patient.read`. */
  action: string;
  entityType?: string;
  entityId?: string;
  /** Never personal data (no names, phones, e-mails, CPF). */
  metadata?: Record<string, string | number | boolean | null>;
  at?: Date;
}

export async function recordAudit(entry: AuditEntry, db: DbOrTx = getDb()): Promise<void> {
  await db.insert(auditLog).values({
    occurredAt: entry.at ?? new Date(),
    actorType: entry.actor.type,
    actorUserId: entry.actor.type === 'user' ? entry.actor.userId : null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    metadata: entry.metadata ?? null,
  });
}

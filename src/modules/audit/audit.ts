import { and, eq, gt, isNull, lte } from 'drizzle-orm';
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

/** In the demo, a repeated view of the same record by the same actor inside this window is not written. */
export const DEMO_REPEAT_VIEW_WINDOW_MS = 10 * 60 * 1000;

/**
 * Audit entry for viewing one record (e.g. an appointment). Outside the demo every view is
 * written (CLAUDE.md, section 9). In the demo, where anyone can open the panel and the links,
 * a view repeated by the same actor within DEMO_REPEAT_VIEW_WINDOW_MS is skipped, so reloading a
 * page cannot grow the log without bound.
 */
export async function recordViewAudit(
  entry: AuditEntry & { entityType: string; entityId: string },
  options: { demoMode: boolean },
  db: DbOrTx = getDb(),
): Promise<void> {
  const at = entry.at ?? new Date();
  if (options.demoMode) {
    const since = new Date(at.getTime() - DEMO_REPEAT_VIEW_WINDOW_MS);
    const [recent] = await db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, entry.entityType),
          eq(auditLog.entityId, entry.entityId),
          eq(auditLog.action, entry.action),
          eq(auditLog.actorType, entry.actor.type),
          entry.actor.type === 'user'
            ? eq(auditLog.actorUserId, entry.actor.userId)
            : isNull(auditLog.actorUserId),
          gt(auditLog.occurredAt, since),
          lte(auditLog.occurredAt, at),
        ),
      )
      .limit(1);
    if (recent) return;
  }
  await recordAudit({ ...entry, at }, db);
}

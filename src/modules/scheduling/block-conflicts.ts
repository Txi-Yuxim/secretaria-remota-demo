import { and, eq, gt, inArray, lt } from 'drizzle-orm';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import {
  AppointmentError,
  cancelAppointment,
  listAppointments,
  type AppointmentContext,
  type AppointmentListItem,
} from './appointments';
import { appointments, availabilityExceptions, type AvailabilityException } from './schema';

/**
 * A block (vacation, conference) may be created over appointments that are already booked.
 * Nothing is cancelled on its own: the team sees the list and decides, one appointment at a
 * time, whether to keep or cancel it.
 */

const OPEN = ['scheduled', 'confirmed'] as const;

export async function getBlock(
  id: string,
  db: DbOrTx = getDb(),
): Promise<AvailabilityException | null> {
  const [row] = await db
    .select()
    .from(availabilityExceptions)
    .where(and(eq(availabilityExceptions.id, id), eq(availabilityExceptions.kind, 'block')));
  return row ?? null;
}

/** Open appointments inside the block, with patient names (audited as an agenda read). */
export async function listBlockConflicts(
  block: AvailabilityException,
  ctx: { actor: AuditActor },
  db: DbOrTx = getDb(),
): Promise<AppointmentListItem[]> {
  const items = await listAppointments({ start: block.startsAt, end: block.endsAt }, ctx, db);
  return items.filter((item) => (OPEN as readonly string[]).includes(item.status));
}

/** How many open appointments fall inside each block. No patient data, so no audit entry. */
export async function countBlockConflicts(
  blocks: readonly AvailabilityException[],
  db: DbOrTx = getDb(),
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const block of blocks) {
    if (block.kind !== 'block') continue;
    const rows = await db
      .select({ id: appointments.id })
      .from(appointments)
      .where(
        and(
          eq(appointments.professionalId, block.professionalId),
          inArray(appointments.status, [...OPEN]),
          lt(appointments.startsAt, block.endsAt),
          gt(appointments.endsAt, block.startsAt),
        ),
      );
    if (rows.length > 0) counts.set(block.id, rows.length);
  }
  return counts;
}

export type BlockDecision = 'keep' | 'cancel';

export class BlockConflictError extends Error {
  constructor(readonly code: 'block_not_found' | 'missing_decision') {
    super(`Block conflict error: ${code}`);
    this.name = 'BlockConflictError';
  }
}

export const BLOCK_CONFLICT_MESSAGES: Record<BlockConflictError['code'], string> = {
  block_not_found: 'Bloqueio não encontrado. Recarregue a página.',
  missing_decision:
    'Escolha manter ou cancelar para cada consulta. Se a lista mudou, confira de novo.',
};

/**
 * Applies the team's decisions. Every open appointment inside the block needs one; decisions
 * for appointments outside it (or already closed) are ignored, so this can never cancel
 * anything the block does not touch. Each cancellation is its own transaction, audited and
 * announced like any other; keeping is audited too.
 */
export async function resolveBlockConflicts(
  blockId: string,
  decisions: ReadonlyMap<string, BlockDecision>,
  ctx: AppointmentContext,
  db: DbOrTx = getDb(),
): Promise<{ kept: number; cancelled: number }> {
  const block = await getBlock(blockId, db);
  if (!block) throw new BlockConflictError('block_not_found');
  const conflicts = await listBlockConflicts(block, ctx, db);
  if (conflicts.some((item) => !decisions.has(item.id))) {
    throw new BlockConflictError('missing_decision');
  }

  let kept = 0;
  let cancelled = 0;
  for (const item of conflicts) {
    if (decisions.get(item.id) === 'cancel') {
      try {
        await cancelAppointment(item.id, ctx, db);
        cancelled++;
      } catch (error) {
        // Closed by someone else meanwhile: nothing left to decide.
        if (!(error instanceof AppointmentError && error.code === 'invalid_state')) throw error;
      }
    } else {
      await recordAudit(
        {
          actor: ctx.actor,
          action: 'appointment.kept_in_block',
          entityType: 'appointment',
          entityId: item.id,
          metadata: { blockId },
        },
        db,
      );
      kept++;
    }
  }
  return { kept, cancelled };
}

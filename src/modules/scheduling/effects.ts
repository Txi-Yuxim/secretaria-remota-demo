import { planAppointmentMessages } from '@/modules/notifications/planner';
import { enqueueSlotFreed } from '@/modules/waitlist/jobs';
import type { DbOrTx } from '@/shared/db/types';
import type { AppointmentChange } from './changes';

/**
 * What must follow an appointment change and may never be lost (CLAUDE.md, section 5): written
 * as jobs in the change's own transaction (outbox), not left to the in-memory event bus.
 * Messages and reminders, and the waiting list when a time becomes free.
 */
export async function recordAppointmentEffects(
  change: AppointmentChange,
  now: Date,
  tx: DbOrTx,
): Promise<void> {
  await planAppointmentMessages(change, now, tx);
  const { appointment } = change;
  // The cause names the freeing event: a cancellation happens once; each move is a new
  // version, so a time freed again later (A→B→A→B) is offered again.
  if (change.kind === 'cancelled') {
    await enqueueSlotFreed(appointment, `${appointment.id}:cancelled`, now, tx);
  }
  if (change.kind === 'rescheduled') {
    const cause = `${appointment.id}:moved:v${appointment.rescheduleCount}`;
    await enqueueSlotFreed(change.previous, cause, now, tx);
  }
}

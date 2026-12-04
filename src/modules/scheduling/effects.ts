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
  if (change.kind === 'cancelled') {
    await enqueueSlotFreed(appointment, appointment.id, now, tx);
  }
  if (change.kind === 'rescheduled') {
    await enqueueSlotFreed(change.previous, appointment.id, now, tx);
  }
}

import { planAppointmentMessages } from '@/modules/notifications/planner';
import type { DbOrTx } from '@/shared/db/types';
import type { AppointmentChange } from './changes';

/**
 * What must follow an appointment change and may never be lost (CLAUDE.md, section 5): written
 * as jobs in the change's own transaction (outbox), not left to the in-memory event bus.
 * Messages and reminders.
 */
export async function recordAppointmentEffects(
  change: AppointmentChange,
  now: Date,
  tx: DbOrTx,
): Promise<void> {
  await planAppointmentMessages(change, now, tx);
}

import type { DbOrTx } from '@/shared/db/types';
import { enqueueJob } from '@/shared/jobs/queue';

/** Job types of the waiting list. A leaf file: the agenda enqueues them without importing more. */
export const SLOT_FREED_JOB = 'waitlist.slot_freed';
export const OFFER_EXPIRE_JOB = 'waitlist.offer_expire';

export function offerSubject(offerId: string): string {
  return `waitlist_offer:${offerId}`;
}

/**
 * A time became free (cancelled or moved appointment, declined or expired offer): offer it to
 * the queue. Call it in the transaction that frees the time. `cause` makes the key unique per
 * freeing event, so the same event never offers the time twice.
 */
export async function enqueueSlotFreed(
  slot: { professionalId: string; startsAt: Date },
  cause: string,
  now: Date,
  tx: DbOrTx,
): Promise<void> {
  if (slot.startsAt <= now) return;
  await enqueueJob(
    {
      type: SLOT_FREED_JOB,
      payload: { professionalId: slot.professionalId, startsAt: slot.startsAt.toISOString() },
      runAt: now,
      idempotencyKey: `waitlist:freed:${cause}:${slot.startsAt.toISOString()}`,
    },
    tx,
  );
}

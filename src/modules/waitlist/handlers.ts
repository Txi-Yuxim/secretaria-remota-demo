import type { JobHandlers } from '@/shared/jobs/queue';
import { OFFER_EXPIRE_JOB, SLOT_FREED_JOB } from './jobs';
import { expireOffer, offerFreedSlot, type WaitlistConfig } from './service';

export function waitlistHandlers(config: WaitlistConfig): JobHandlers {
  return {
    async [SLOT_FREED_JOB](job, { tx, now }) {
      const { professionalId, startsAt } = job.payload;
      if (typeof professionalId !== 'string' || typeof startsAt !== 'string') return;
      await offerFreedSlot({ professionalId, startsAt: new Date(startsAt) }, { now, config }, tx);
    },
    async [OFFER_EXPIRE_JOB](job, { tx, now }) {
      const { offerId } = job.payload;
      if (typeof offerId === 'string') await expireOffer(offerId, now, tx);
    },
  };
}

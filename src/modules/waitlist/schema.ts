import { sql } from 'drizzle-orm';
import { check, index, pgEnum, pgTable, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/schema';
import { patients } from '../patients/schema';
import { serviceTypes } from '../scheduling/schema';

export const waitlistStatus = pgEnum('waitlist_status', [
  'waiting',
  'offered',
  'booked',
  'removed',
]);
export type WaitlistStatus = (typeof waitlistStatus.enumValues)[number];

/**
 * People waiting for an earlier time (CLAUDE.md, sections 2 and 7). First come, first offered:
 * the queue order is `created_at`. The wanted window is absolute (UTC), from the first day the
 * patient can come to the end of the last one.
 */
export const waitlistEntries = pgTable(
  'waitlist_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'restrict' }),
    serviceTypeId: uuid('service_type_id')
      .notNull()
      .references(() => serviceTypes.id, { onDelete: 'restrict' }),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
    status: waitlistStatus('status').notNull().default('waiting'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('waitlist_entries_queue_idx').on(t.status, t.createdAt),
    // One active entry per patient and service type, even when two people add it at once.
    uniqueIndex('waitlist_entries_active_idx')
      .on(t.patientId, t.serviceTypeId)
      .where(sql`${t.status} in ('waiting', 'offered')`),
    check('waitlist_entries_window_check', sql`${t.windowStart} < ${t.windowEnd}`),
  ],
);

export const waitlistOfferStatus = pgEnum('waitlist_offer_status', [
  'pending',
  'accepted',
  'declined',
  'expired',
  /** The time was taken before the answer came. */
  'withdrawn',
]);
export type WaitlistOfferStatus = (typeof waitlistOfferStatus.enumValues)[number];

/**
 * A freed time offered to one person of the queue, until `expires_at`. One pending offer per
 * professional and start time (the database refuses a second), and one offer per person and start time, so an
 * expired or declined time moves on to the next person instead of coming back.
 */
export const waitlistOffers = pgTable(
  'waitlist_offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => waitlistEntries.id, { onDelete: 'restrict' }),
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    status: waitlistOfferStatus('status').notNull().default('pending'),
    /** The appointment booked when the offer was accepted. No foreign key: kept apart. */
    appointmentId: uuid('appointment_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('waitlist_offers_entry_slot_idx').on(t.entryId, t.startsAt),
    uniqueIndex('waitlist_offers_pending_slot_idx')
      .on(t.professionalId, t.startsAt)
      .where(sql`${t.status} = 'pending'`),
    check('waitlist_offers_range_check', sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

export type WaitlistEntry = typeof waitlistEntries.$inferSelect;
export type WaitlistOffer = typeof waitlistOffers.$inferSelect;

import { and, asc, eq, inArray, lte, gt, notExists, sql } from 'drizzle-orm';
import { recordAudit, recordViewAudit, type AuditActor } from '@/modules/audit/audit';
import { users } from '@/modules/auth/schema';
import { BookingError, type BookingContext } from '@/modules/booking/service';
import { appointmentLinkPath, linkExpiryFor, signAppointmentLink } from '@/modules/booking/tokens';
import { deliverMessage, pickChannel, type MessagingConfig } from '@/modules/notifications/send';
import {
  renderWaitlistOfferMessage,
  WAITLIST_OFFER_TEMPLATE,
} from '@/modules/notifications/templates';
import { patients } from '@/modules/patients/schema';
import {
  AppointmentError,
  createAppointment,
  type AppointmentContext,
} from '@/modules/scheduling/appointments';
import { findFreeSlots, getProfessionalId } from '@/modules/scheduling/availability';
import { serviceTypes } from '@/modules/scheduling/schema';
import {
  getSchedulingSettings,
  type SchedulingSettings,
} from '@/modules/settings/scheduling-settings';
import type { AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import { PG_FOREIGN_KEY_VIOLATION, PG_UNIQUE_VIOLATION, pgErrorCode } from '@/shared/db/errors';
import type { DbOrTx } from '@/shared/db/types';
import { createDeferredBus, eventBus } from '@/shared/events/bus';
import { cancelPendingJobs, enqueueJob } from '@/shared/jobs/queue';
import { logger } from '@/shared/logger';
import { readToken, signToken } from '@/shared/signed-token';
import { isLocalDate, localDaysRange, toLocalDate, type LocalDate } from '@/shared/time/zoned';
import { enqueueSlotFreed, OFFER_EXPIRE_JOB, offerSubject } from './jobs';
import {
  waitlistEntries,
  waitlistOffers,
  type WaitlistEntry,
  type WaitlistOffer,
  type WaitlistOfferStatus,
  type WaitlistStatus,
} from './schema';

/**
 * Waiting list (CLAUDE.md, sections 2 and 7): when a time becomes free, it is offered to the
 * first person in the queue whose wanted window holds it, with a deadline to accept. No answer in
 * time (or a "no"), and it moves on to the next person.
 */

export type WaitlistErrorCode =
  'invalid_window' | 'already_waiting' | 'not_found' | 'inactive_type' | 'patient_not_found';

export const WAITLIST_ERROR_MESSAGES: Record<WaitlistErrorCode, string> = {
  invalid_window: 'Informe um período válido, de hoje em diante (a data final não pode vir antes).',
  already_waiting: 'Esse paciente já está na lista de espera para esse tipo de consulta.',
  not_found: 'Pessoa não encontrada na lista de espera.',
  inactive_type: 'Tipo de consulta inexistente ou desativado.',
  patient_not_found: 'Paciente não encontrado.',
};

export class WaitlistError extends Error {
  constructor(readonly code: WaitlistErrorCode) {
    super(`Waitlist error: ${code}`);
    this.name = 'WaitlistError';
  }
}

/** Longest wanted window, so an entry cannot sit in the queue forever. */
export const MAX_WINDOW_DAYS = 180;

const ACTIVE: WaitlistStatus[] = ['waiting', 'offered'];

// --- Panel --------------------------------------------------------------------------------

export interface AddToWaitlistInput {
  patientId: string;
  serviceTypeId: string;
  from: LocalDate;
  to: LocalDate;
}

export async function addToWaitlist(
  input: AddToWaitlistInput,
  ctx: { actor: AuditActor; now: Date },
  db: DbOrTx = getDb(),
): Promise<{ id: string }> {
  const today = toLocalDate(ctx.now);
  if (!isLocalDate(input.from) || !isLocalDate(input.to) || input.to < input.from) {
    throw new WaitlistError('invalid_window');
  }
  if (input.to < today) throw new WaitlistError('invalid_window');
  const range = localDaysRange(input.from < today ? today : input.from, input.to);
  if (range.end.getTime() - range.start.getTime() > (MAX_WINDOW_DAYS + 1) * 86_400_000) {
    throw new WaitlistError('invalid_window');
  }

  return db
    .transaction(async (tx) => {
      const [type] = await tx
        .select({ id: serviceTypes.id })
        .from(serviceTypes)
        .where(and(eq(serviceTypes.id, input.serviceTypeId), eq(serviceTypes.active, true)));
      if (!type) throw new WaitlistError('inactive_type');
      const [existing] = await tx
        .select({ id: waitlistEntries.id })
        .from(waitlistEntries)
        .where(
          and(
            eq(waitlistEntries.patientId, input.patientId),
            eq(waitlistEntries.serviceTypeId, input.serviceTypeId),
            inArray(waitlistEntries.status, ACTIVE),
          ),
        );
      if (existing) throw new WaitlistError('already_waiting');
      const [row] = await tx
        .insert(waitlistEntries)
        .values({
          patientId: input.patientId,
          serviceTypeId: input.serviceTypeId,
          windowStart: range.start,
          windowEnd: range.end,
          // Queue order: the real moment of the insert (never the simulated clock, where two
          // people could share one instant).
        })
        .returning({ id: waitlistEntries.id });
      await recordAudit(
        {
          actor: ctx.actor,
          action: 'waitlist.added',
          entityType: 'waitlist_entry',
          entityId: row!.id,
          metadata: { patientId: input.patientId },
        },
        tx,
      );
      return { id: row!.id };
    })
    .catch((error: unknown) => {
      if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
        throw new WaitlistError('patient_not_found');
      }
      // Two adds at once: both passed the check above, the unique index let one through.
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) throw new WaitlistError('already_waiting');
      throw error;
    });
}

/** Takes someone off the list. A time offered to them goes on to the next person. */
export async function removeFromWaitlist(
  id: string,
  ctx: { actor: AuditActor; now: Date },
  db: DbOrTx = getDb(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(waitlistEntries)
      .where(and(eq(waitlistEntries.id, id), inArray(waitlistEntries.status, ACTIVE)))
      .for('update');
    if (!entry) throw new WaitlistError('not_found');
    await tx
      .update(waitlistEntries)
      .set({ status: 'removed', updatedAt: ctx.now })
      .where(eq(waitlistEntries.id, id));
    const pending = await tx
      .select()
      .from(waitlistOffers)
      .where(and(eq(waitlistOffers.entryId, id), eq(waitlistOffers.status, 'pending')))
      .for('update');
    for (const offer of pending) {
      await closeOffer(offer, 'withdrawn', ctx.now, tx);
      // The time is still free: it goes on to the next person.
      await enqueueSlotFreed(offer, `offer:${offer.id}`, ctx.now, tx);
    }
    await recordAudit(
      {
        actor: ctx.actor,
        action: 'waitlist.removed',
        entityType: 'waitlist_entry',
        entityId: id,
      },
      tx,
    );
  });
}

export interface WaitlistItem {
  id: string;
  patientId: string;
  patientName: string;
  serviceTypeName: string;
  windowStart: Date;
  windowEnd: Date;
  status: WaitlistStatus;
  createdAt: Date;
  offer: { startsAt: Date; expiresAt: Date } | null;
}

/** The queue, in order, with names: audited as a read of patient data. */
export async function listWaitlist(
  ctx: { actor: AuditActor },
  db: DbOrTx = getDb(),
): Promise<WaitlistItem[]> {
  const rows = await db
    .select({
      id: waitlistEntries.id,
      patientId: waitlistEntries.patientId,
      patientName: patients.name,
      serviceTypeName: serviceTypes.name,
      windowStart: waitlistEntries.windowStart,
      windowEnd: waitlistEntries.windowEnd,
      status: waitlistEntries.status,
      createdAt: waitlistEntries.createdAt,
      offerStartsAt: waitlistOffers.startsAt,
      offerExpiresAt: waitlistOffers.expiresAt,
    })
    .from(waitlistEntries)
    .innerJoin(patients, eq(patients.id, waitlistEntries.patientId))
    .innerJoin(serviceTypes, eq(serviceTypes.id, waitlistEntries.serviceTypeId))
    .leftJoin(
      waitlistOffers,
      and(eq(waitlistOffers.entryId, waitlistEntries.id), eq(waitlistOffers.status, 'pending')),
    )
    .where(inArray(waitlistEntries.status, ACTIVE))
    .orderBy(asc(waitlistEntries.createdAt))
    .limit(200);
  await recordAudit(
    {
      actor: ctx.actor,
      action: 'waitlist.list',
      entityType: 'waitlist_entry',
      metadata: { results: rows.length },
    },
    db,
  );
  return rows.map(({ offerStartsAt, offerExpiresAt, ...row }) => ({
    ...row,
    offer:
      offerStartsAt && offerExpiresAt
        ? { startsAt: offerStartsAt, expiresAt: offerExpiresAt }
        : null,
  }));
}

// --- Offering a freed time ------------------------------------------------------------------

export type WaitlistConfig = MessagingConfig &
  Pick<AppConfig, 'sessionSecret' | 'appBaseUrl' | 'calendarProvider' | 'demoMode'>;

const OFFER_LABEL = 'waitlist-offer:v1';
/** An offer's link keeps working for a week after its deadline, to say that it expired. */
const OFFER_LINK_GRACE_MS = 7 * 24 * 60 * 60_000;

export function offerLinkPath(offer: Pick<WaitlistOffer, 'id' | 'expiresAt'>, secret: string) {
  const expiry = new Date(offer.expiresAt.getTime() + OFFER_LINK_GRACE_MS);
  return `/lista-de-espera/${signToken(OFFER_LABEL, offer.id, expiry, secret)}`;
}

/** Whether `startsAt` is a time the agenda would offer now for this service type. */
async function isOfferedTime(
  serviceType: { id: string; durationMinutes: number },
  startsAt: Date,
  now: Date,
  config: Pick<AppConfig, 'calendarProvider' | 'demoMode'>,
  settings: SchedulingSettings,
  db: DbOrTx,
): Promise<boolean> {
  const day = toLocalDate(startsAt);
  const slots = await findFreeSlots({ serviceType, from: day, to: day, now, settings }, config, db);
  return slots.some((slot) => slot.getTime() === startsAt.getTime());
}

/**
 * Job `waitlist.slot_freed`: offers the time to the first person in line whose window holds it
 * and for whom the agenda would offer it. Nothing happens if the time is taken again, too close,
 * or already offered to someone.
 */
export async function offerFreedSlot(
  slot: { professionalId: string; startsAt: Date },
  ctx: { now: Date; config: WaitlistConfig },
  tx: DbOrTx,
): Promise<void> {
  const { now, config } = ctx;
  const { startsAt, professionalId } = slot;
  const settings = await getSchedulingSettings(tx);
  const expiresAt = new Date(
    Math.min(
      now.getTime() + settings.waitlistOfferMinutes * 60_000,
      startsAt.getTime() - settings.minAdvanceMinutes * 60_000,
    ),
  );
  if (expiresAt <= now) return;

  const [held] = await tx
    .select({ id: waitlistOffers.id })
    .from(waitlistOffers)
    .where(
      and(
        eq(waitlistOffers.professionalId, professionalId),
        eq(waitlistOffers.startsAt, startsAt),
        eq(waitlistOffers.status, 'pending'),
      ),
    );
  if (held) return;

  // Who could take this time: waiting, window holds it, never offered it before.
  const eligible = and(
    eq(waitlistEntries.status, 'waiting'),
    eq(serviceTypes.active, true),
    lte(waitlistEntries.windowStart, startsAt),
    gt(waitlistEntries.windowEnd, startsAt),
    notExists(
      tx
        .select({ one: sql`1` })
        .from(waitlistOffers)
        .where(
          and(
            eq(waitlistOffers.entryId, waitlistEntries.id),
            eq(waitlistOffers.startsAt, startsAt),
          ),
        ),
    ),
  );

  // First the service types the agenda would offer at this time (few: one check per type), then
  // the first person in the whole queue waiting for one of them. People ahead waiting for a type
  // the time cannot hold never block the queue, however many they are.
  const waitingTypes = await tx
    .selectDistinct({ id: serviceTypes.id, durationMinutes: serviceTypes.durationMinutes })
    .from(waitlistEntries)
    .innerJoin(serviceTypes, eq(serviceTypes.id, waitlistEntries.serviceTypeId))
    .where(eligible);
  const offeredTypes: string[] = [];
  for (const type of waitingTypes) {
    if (await isOfferedTime(type, startsAt, now, config, settings, tx)) offeredTypes.push(type.id);
  }
  if (offeredTypes.length === 0) return;

  const [candidate] = await tx
    .select({ entry: waitlistEntries, durationMinutes: serviceTypes.durationMinutes })
    .from(waitlistEntries)
    .innerJoin(serviceTypes, eq(serviceTypes.id, waitlistEntries.serviceTypeId))
    .where(and(eligible, inArray(waitlistEntries.serviceTypeId, offeredTypes)))
    .orderBy(asc(waitlistEntries.createdAt))
    .limit(1)
    .for('update', { of: waitlistEntries, skipLocked: true });
  if (!candidate) return;
  const { entry, durationMinutes } = candidate;
  const [offer] = await tx
    .insert(waitlistOffers)
    .values({
      entryId: entry.id,
      professionalId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + durationMinutes * 60_000),
      expiresAt,
      createdAt: now,
    })
    .returning();
  await tx
    .update(waitlistEntries)
    .set({ status: 'offered', updatedAt: now })
    .where(eq(waitlistEntries.id, entry.id));
  await enqueueJob(
    {
      type: OFFER_EXPIRE_JOB,
      payload: { offerId: offer!.id },
      runAt: expiresAt,
      idempotencyKey: `${offerSubject(offer!.id)}:expire`,
      subject: offerSubject(offer!.id),
    },
    tx,
  );
  await recordAudit(
    {
      actor: { type: 'system' },
      action: 'waitlist.offered',
      entityType: 'waitlist_offer',
      entityId: offer!.id,
      metadata: { entryId: entry.id },
      at: now,
    },
    tx,
  );
  await sendOffer(offer!, entry.patientId, ctx, tx);
}

async function sendOffer(
  offer: WaitlistOffer,
  patientId: string,
  ctx: { now: Date; config: WaitlistConfig },
  tx: DbOrTx,
): Promise<void> {
  const [patient] = await tx.select().from(patients).where(eq(patients.id, patientId));
  const [professional] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, offer.professionalId));
  if (!patient || !professional) return;
  const offerUrl = new URL(
    offerLinkPath(offer, ctx.config.sessionSecret),
    ctx.config.appBaseUrl,
  ).toString();
  await deliverMessage(
    {
      patientId,
      ...pickChannel(patient),
      templateKey: WAITLIST_OFFER_TEMPLATE,
      body: renderWaitlistOfferMessage({
        startsAt: offer.startsAt,
        professionalName: professional.name,
        offerUrl,
        expiresAt: offer.expiresAt,
        now: ctx.now,
      }),
      idempotencyKey: `${offerSubject(offer.id)}:message`,
    },
    { config: ctx.config, now: ctx.now, tx },
  );
}

/**
 * Locks an offer's entry, then the offer itself. The waiting list's one lock order: an entry
 * first, then its offers (as "Tirar da lista" does), so answering, expiring and taking someone
 * off the list wait for each other instead of deadlocking. An offer never changes entry.
 */
async function lockOfferAndEntry(
  offerId: string,
  tx: DbOrTx,
): Promise<{ offer: WaitlistOffer; entry: WaitlistEntry } | null> {
  const [peek] = await tx
    .select({ entryId: waitlistOffers.entryId })
    .from(waitlistOffers)
    .where(eq(waitlistOffers.id, offerId));
  if (!peek) return null;
  const [entry] = await tx
    .select()
    .from(waitlistEntries)
    .where(eq(waitlistEntries.id, peek.entryId))
    .for('update');
  const [offer] = await tx
    .select()
    .from(waitlistOffers)
    .where(eq(waitlistOffers.id, offerId))
    .for('update');
  return entry && offer ? { offer, entry } : null;
}

/**
 * Ends a pending offer. Unless it was accepted, the person goes back to waiting (keeping their
 * place) and the time is offered to the next one.
 */
async function closeOffer(
  offer: WaitlistOffer,
  status: Exclude<WaitlistOfferStatus, 'pending'>,
  now: Date,
  tx: DbOrTx,
): Promise<void> {
  await tx
    .update(waitlistOffers)
    .set({ status, respondedAt: now })
    .where(eq(waitlistOffers.id, offer.id));
  await cancelPendingJobs(offerSubject(offer.id), tx);
  if (status === 'accepted') return;
  await tx
    .update(waitlistEntries)
    .set({ status: 'waiting', updatedAt: now })
    .where(and(eq(waitlistEntries.id, offer.entryId), eq(waitlistEntries.status, 'offered')));
  if (status !== 'withdrawn') {
    await enqueueSlotFreed(offer, `offer:${offer.id}`, now, tx);
  }
}

/** Job `waitlist.offer_expire`: no answer in time. */
export async function expireOffer(offerId: string, now: Date, tx: DbOrTx): Promise<void> {
  const locked = await lockOfferAndEntry(offerId, tx);
  if (!locked) return;
  const { offer } = locked;
  if (offer.status !== 'pending' || now < offer.expiresAt) return;
  await closeOffer(offer, 'expired', now, tx);
  await recordAudit(
    {
      actor: { type: 'system' },
      action: 'waitlist.offer_expired',
      entityType: 'waitlist_offer',
      entityId: offer.id,
      at: now,
    },
    tx,
  );
}

// --- The offer link (public) ----------------------------------------------------------------

export interface OfferView {
  startsAt: Date;
  endsAt: Date;
  expiresAt: Date;
  status: WaitlistOfferStatus;
  professionalName: string;
  /** Whether the deadline already passed (the offer may still read "pending" for a moment). */
  expired: boolean;
}

function resolveOffer(token: string, ctx: BookingContext): string {
  const read = readToken(OFFER_LABEL, token, ctx.config.sessionSecret, ctx.now);
  if (!read.ok)
    throw new BookingError(read.reason === 'expired' ? 'offer_expired' : 'link_invalid');
  return read.id;
}

/** What the offer page shows: the time and the deadline, never who is on the list. */
export async function getOfferView(
  token: string,
  ctx: BookingContext,
  db: DbOrTx = getDb(),
): Promise<OfferView> {
  const id = resolveOffer(token, ctx);
  const [row] = await db
    .select({ offer: waitlistOffers, professionalName: users.name })
    .from(waitlistOffers)
    .innerJoin(users, eq(users.id, waitlistOffers.professionalId))
    .where(eq(waitlistOffers.id, id));
  if (!row) throw new BookingError('link_invalid');
  await recordViewAudit(
    {
      actor: { type: 'public' },
      action: 'waitlist_offer.viewed',
      entityType: 'waitlist_offer',
      entityId: id,
      at: ctx.now,
    },
    { demoMode: ctx.config.demoMode },
    db,
  );
  const { offer } = row;
  return {
    startsAt: offer.startsAt,
    endsAt: offer.endsAt,
    expiresAt: offer.expiresAt,
    status: offer.status,
    professionalName: row.professionalName,
    expired: ctx.now >= offer.expiresAt,
  };
}

/** The time could not be booked for the person: it is gone or no longer offered. */
class TimeGoneError extends Error {}

/**
 * Accepts (books the appointment, with the usual messages and reminders) or declines an offer.
 * Accepting twice returns the same appointment. Returns the path to go to next.
 */
export async function respondToOffer(
  token: string,
  answer: 'accept' | 'decline',
  ctx: BookingContext,
  db: DbOrTx = getDb(),
): Promise<{ path: string }> {
  const id = resolveOffer(token, ctx);
  const deferred = createDeferredBus(ctx.events ?? eventBus);
  const actx: AppointmentContext = {
    actor: { type: 'public' },
    now: ctx.now,
    config: ctx.config,
    events: deferred,
  };

  const outcome = await db.transaction(async (tx) => {
    const locked = await lockOfferAndEntry(id, tx);
    if (!locked) throw new BookingError('link_invalid');
    const { offer, entry } = locked;
    if (offer.status === 'accepted' && offer.appointmentId && answer === 'accept') {
      return { kind: 'booked' as const, appointmentId: offer.appointmentId, endsAt: offer.endsAt };
    }
    if (offer.status !== 'pending') throw new BookingError('offer_unavailable');
    if (ctx.now >= offer.expiresAt) throw new BookingError('offer_expired');

    const audit = (action: string) =>
      recordAudit(
        {
          actor: { type: 'public' },
          action,
          entityType: 'waitlist_offer',
          entityId: offer.id,
          at: ctx.now,
        },
        tx,
      );

    if (answer === 'decline') {
      await closeOffer(offer, 'declined', ctx.now, tx);
      await audit('waitlist.offer_declined');
      return { kind: 'declined' as const };
    }

    const professionalId = await getProfessionalId(tx);
    if (professionalId !== offer.professionalId) throw new BookingError('offer_unavailable');

    let appointment;
    try {
      appointment = await createAppointment(
        {
          patient: { id: entry.patientId },
          serviceTypeId: entry.serviceTypeId,
          startsAt: offer.startsAt,
          durationMinutes: (offer.endsAt.getTime() - offer.startsAt.getTime()) / 60_000,
          source: 'public',
        },
        actx,
        tx,
        {
          // With the agenda locked: the time must still be one the agenda offers.
          beforeWrite: async (locked) => {
            const [type] = await locked
              .select({ id: serviceTypes.id, durationMinutes: serviceTypes.durationMinutes })
              .from(serviceTypes)
              .where(eq(serviceTypes.id, entry.serviceTypeId));
            const settings = await getSchedulingSettings(locked);
            if (
              !type ||
              !(await isOfferedTime(type, offer.startsAt, ctx.now, ctx.config, settings, locked))
            ) {
              throw new TimeGoneError();
            }
          },
        },
      );
    } catch (error) {
      if (!(error instanceof TimeGoneError || error instanceof AppointmentError)) throw error;
      // Only the appointment's savepoint rolled back: the offer is closed for good.
      await closeOffer(offer, 'withdrawn', ctx.now, tx);
      await audit('waitlist.offer_withdrawn');
      return { kind: 'gone' as const };
    }

    await closeOffer(offer, 'accepted', ctx.now, tx);
    await tx
      .update(waitlistOffers)
      .set({ appointmentId: appointment.id })
      .where(eq(waitlistOffers.id, offer.id));
    await tx
      .update(waitlistEntries)
      .set({ status: 'booked', updatedAt: ctx.now })
      .where(eq(waitlistEntries.id, offer.entryId));
    await audit('waitlist.offer_accepted');
    return { kind: 'booked' as const, appointmentId: appointment.id, endsAt: appointment.endsAt };
  });

  await deferred.flush().catch((error) => {
    logger.error('domain event handler failed', { event: 'appointment.created', error });
  });

  switch (outcome.kind) {
    case 'gone':
      throw new BookingError('slot_unavailable');
    case 'declined':
      return { path: `/lista-de-espera/${token}?recusada=1` };
    case 'booked': {
      const appointmentToken = signAppointmentLink(
        outcome.appointmentId,
        linkExpiryFor(outcome.endsAt),
        ctx.config.sessionSecret,
      );
      return { path: `${appointmentLinkPath(appointmentToken)}?marcada=1` };
    }
  }
}

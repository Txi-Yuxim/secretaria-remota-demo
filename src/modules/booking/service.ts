import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit, recordViewAudit, type AuditActor } from '@/modules/audit/audit';
import { users } from '@/modules/auth/schema';
import { currentBookingConsent, recordConsent } from '@/modules/patients/consent';
import {
  validatePatientInput,
  type FieldErrors,
  EMAIL_MAX,
  NAME_MAX,
} from '@/modules/patients/validation';
import {
  AppointmentError,
  cancelAppointment,
  createAppointment,
  rescheduleAppointment,
  setAppointmentStatus,
  type AppointmentContext,
} from '@/modules/scheduling/appointments';
import { findFreeSlots } from '@/modules/scheduling/availability';
import { formatPrice } from '@/modules/scheduling/availability-input';
import {
  appointments,
  serviceTypes,
  type Appointment,
  type AppointmentStatus,
  type Modality,
} from '@/modules/scheduling/schema';
import {
  getSchedulingSettings,
  type SchedulingSettings,
} from '@/modules/settings/scheduling-settings';
import type { AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { createDeferredBus, eventBus, type EventBus } from '@/shared/events/bus';
import { consumeRateLimit, rateLimitKey, refundRateLimit } from '@/shared/rate-limit/rate-limit';
import { logger } from '@/shared/logger';
import { addDays, isLocalDate, toLocalDate, type LocalDate } from '@/shared/time/zoned';
import { linkPermissions, type LinkPermissions, type LinkRefusal } from './policy';
import { linkExpiryFor, linkStillValid, readAppointmentLink, signAppointmentLink } from './tokens';

/**
 * Online booking and the patient's secure link (CLAUDE.md, sections 2 and 7).
 *
 * Nothing that leaves this module carries another patient's data: answers are the same whether
 * the patient was new or already known, a taken slot never says by whom, and the link view
 * holds no personal data at all (only date, time, professional, modality and link).
 */

const PUBLIC: AuditActor = { type: 'public' };

export type BookingErrorCode =
  | 'closed'
  | 'invalid_input'
  | 'consent_required'
  | 'rejected'
  | 'inactive_type'
  | 'slot_unavailable'
  | 'link_invalid'
  | 'link_expired'
  | 'rate_limited'
  | 'offer_unavailable'
  | 'offer_expired'
  | LinkRefusal;

export const BOOKING_ERROR_MESSAGES: Record<BookingErrorCode, string> = {
  closed: 'O agendamento online ainda não está disponível. Fale com o consultório.',
  invalid_input: 'Confira os dados informados.',
  consent_required: 'Para marcar, é preciso concordar com o uso dos dados.',
  rejected: 'Não foi possível concluir. Recarregue a página e tente de novo.',
  inactive_type: 'Esse tipo de consulta não está disponível. Escolha outro.',
  slot_unavailable: 'Esse horário não está mais livre. Escolha outro.',
  link_invalid: 'Link inválido. Confira se ele foi copiado inteiro.',
  link_expired: 'Este link expirou. Para mudar a consulta, fale com o consultório.',
  // Same words for the per-IP and the per-phone limit: the answer never tells which one,
  // so it reveals nothing about bookings made with someone else's number.
  rate_limited: 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.',
  offer_unavailable: 'Este horário não está mais reservado para você.',
  offer_expired: 'O prazo para aceitar este horário já passou. Ele foi oferecido a outra pessoa.',
  not_open: 'Esta consulta já foi cancelada ou encerrada.',
  started: 'O horário desta consulta já passou.',
  already_confirmed: 'Presença já confirmada.',
  deadline_passed: 'O prazo para cancelar ou remarcar por aqui já passou. Fale com o consultório.',
  reschedule_limit:
    'Esta consulta já foi remarcada o máximo de vezes permitido por aqui. Fale com o consultório.',
};

export class BookingError extends Error {
  constructor(
    readonly code: BookingErrorCode,
    readonly fieldErrors?: FieldErrors,
    readonly retryAfterSeconds?: number,
  ) {
    super(`Booking error: ${code}`);
    this.name = 'BookingError';
  }
}

export interface BookingContext {
  now: Date;
  config: Pick<
    AppConfig,
    | 'demoMode'
    | 'sessionSecret'
    | 'calendarProvider'
    | 'meetingLinkProvider'
    | 'staticMeetingUrl'
    | 'encryptionKey'
    | 'encryptionPreviousKeys'
    | 'rateLimitSecret'
    | 'bookingPhoneLimit'
  >;
  events?: EventBus;
}

function appointmentContext(ctx: BookingContext, events?: EventBus): AppointmentContext {
  return { actor: PUBLIC, now: ctx.now, config: ctx.config, events: events ?? ctx.events };
}

/** Errors of the agenda, as the patient should read them. Anything else is a real failure. */
function fromAppointmentError(error: unknown): never {
  if (error instanceof AppointmentError) {
    switch (error.code) {
      case 'slot_taken':
      case 'past_start':
        throw new BookingError('slot_unavailable');
      case 'inactive_type':
        throw new BookingError('inactive_type');
      case 'invalid_state':
        throw new BookingError('not_open');
      case 'not_found':
        throw new BookingError('link_invalid');
    }
  }
  throw error;
}

export function linkUrlFor(token: string): string {
  return `/consulta/${token}`;
}

function signFor(appointment: Pick<Appointment, 'id' | 'endsAt'>, ctx: BookingContext): string {
  return signAppointmentLink(
    appointment.id,
    linkExpiryFor(appointment.endsAt),
    ctx.config.sessionSecret,
  );
}

// --- What the booking page shows --------------------------------------------------------

export interface PublicServiceType {
  id: string;
  name: string;
  durationMinutes: number;
  modality: Modality;
  /** Only when the doctor chose to show it. */
  priceLabel: string | null;
}

export async function listPublicServiceTypes(db: DbOrTx = getDb()): Promise<PublicServiceType[]> {
  const rows = await db
    .select()
    .from(serviceTypes)
    .where(eq(serviceTypes.active, true))
    .orderBy(serviceTypes.name);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    durationMinutes: row.durationMinutes,
    modality: row.modality,
    priceLabel: row.showPrice && row.priceCents !== null ? formatPrice(row.priceCents) : null,
  }));
}

/** Whether `startsAt` is exactly one of the start times the page offers right now. */
async function isOfferedSlot(
  serviceType: { id: string; durationMinutes: number },
  startsAt: Date,
  ctx: BookingContext,
  db: DbOrTx,
  options: { excludeAppointmentId?: string; settings?: SchedulingSettings } = {},
): Promise<boolean> {
  const day = toLocalDate(startsAt);
  const slots = await findFreeSlots(
    {
      serviceType,
      from: day,
      to: day,
      now: ctx.now,
      excludeAppointmentId: options.excludeAppointmentId,
      settings: options.settings,
    },
    ctx.config,
    db,
  );
  return slots.some((slot) => slot.getTime() === startsAt.getTime());
}

/** Refuses a time the page would not offer now. Call it with the agenda locked. */
async function requireOfferedSlot(...args: Parameters<typeof isOfferedSlot>): Promise<void> {
  if (!(await isOfferedSlot(...args))) throw new BookingError('slot_unavailable');
}

// --- Booking -----------------------------------------------------------------------------

/** What the public form sends. Sizes are capped before anything else looks at it. */
export const bookingRequestSchema = z.object({
  serviceTypeId: z.uuid(),
  startsAt: z.iso.datetime(),
  name: z.string().max(NAME_MAX * 2),
  phone: z.string().max(40),
  email: z.string().max(EMAIL_MAX).default(''),
  consent: z.boolean(),
  /** Trap field: hidden from people, filled by robots. */
  website: z.string().max(200).default(''),
});

export interface BookingResult {
  appointmentId: string;
  token: string;
}

/**
 * Books from the public page: the time must be one the page offers, the patient's contact
 * passes the same rules as everywhere else (in the demo, only fictitious data), and the patient,
 * the appointment and the consent are written in one transaction.
 *
 * A known patient (same phone and same name, as in the CSV import) is reused and never changed;
 * the answer is the same either way, so the page reveals nothing about who is registered.
 */
export async function bookAppointment(
  raw: unknown,
  ctx: BookingContext,
  db: DbOrTx = getDb(),
): Promise<BookingResult> {
  const consent = currentBookingConsent(ctx.config);
  if (!consent) throw new BookingError('closed');

  const parsed = bookingRequestSchema.safeParse(raw);
  if (!parsed.success) throw new BookingError('invalid_input');
  const input = parsed.data;
  if (input.website.trim() !== '') {
    await recordAudit(
      {
        actor: PUBLIC,
        action: 'booking.rejected',
        metadata: { reason: 'trap_field' },
        at: ctx.now,
      },
      db,
    );
    throw new BookingError('rejected');
  }
  if (!input.consent) throw new BookingError('consent_required');

  const patient = validatePatientInput(
    { name: input.name, phone: input.phone, email: input.email, preferredChannel: 'whatsapp' },
    { demoMode: ctx.config.demoMode },
  );
  if (!patient.ok) throw new BookingError('invalid_input', patient.errors);

  const [type] = await db
    .select()
    .from(serviceTypes)
    .where(and(eq(serviceTypes.id, input.serviceTypeId), eq(serviceTypes.active, true)));
  if (!type) throw new BookingError('inactive_type');
  const startsAt = new Date(input.startsAt);

  // Per phone, on top of the per-IP limit: only bookings that go through count. The hit is
  // taken first and given back on failure, so the count stays exact under concurrent requests.
  const phoneLimit = ctx.config.bookingPhoneLimit;
  const phoneKey = rateLimitKey('booking:phone', patient.value.phone, ctx.config.rateLimitSecret);
  const phoneHit = await consumeRateLimit(
    phoneKey,
    { limit: phoneLimit.maxBookings, windowSeconds: phoneLimit.windowSeconds },
    ctx.now,
    db,
  );
  if (!phoneHit.allowed) {
    await refundRateLimit(phoneKey, phoneHit.windowStart, db);
    await recordAudit(
      {
        actor: PUBLIC,
        action: 'booking.rejected',
        metadata: { reason: 'phone_limit' },
        at: ctx.now,
      },
      db,
    );
    throw new BookingError('rate_limited', undefined, phoneHit.retryAfterSeconds);
  }

  // Events only go out once everything below is committed.
  const deferred = createDeferredBus(ctx.events ?? eventBus);
  const appointment = await db
    .transaction(async (tx) => {
      const created = await createAppointment(
        {
          // Looked up with the agenda locked: two simultaneous bookings of the same new patient
          // end with one registration.
          patient: { reuseOrCreate: patient.value },
          serviceTypeId: type.id,
          startsAt,
          source: 'public',
        },
        appointmentContext(ctx, deferred),
        tx,
        // Checked with the agenda locked: two simultaneous requests for neighbouring times
        // cannot both pass the minimum gap.
        { beforeWrite: (locked) => requireOfferedSlot(type, startsAt, ctx, locked) },
      );
      await recordConsent(
        {
          patientId: created.patientId,
          consent,
          source: 'public',
          acceptedAt: ctx.now,
          appointmentId: created.id,
          actor: PUBLIC,
        },
        tx,
      );
      return created;
    })
    .catch(async (error: unknown) => {
      await refundRateLimit(phoneKey, phoneHit.windowStart, db);
      return fromAppointmentError(error);
    });
  await deferred.flush().catch((error) => {
    logger.error('domain event handler failed', { event: 'appointment.created', error });
  });
  return { appointmentId: appointment.id, token: signFor(appointment, ctx) };
}

// --- The secure link --------------------------------------------------------------------

/** Everything the link page shows. Deliberately no patient data and no service type name. */
export interface LinkView {
  appointmentId: string;
  serviceTypeId: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  modality: Modality;
  /** Only while the appointment is open. */
  meetingUrl: string | null;
  professionalName: string;
  permissions: LinkPermissions;
}

/**
 * The appointment a link points to, if the link is genuine and still valid. Validity follows the
 * appointment's current end (a week after it), so moving the appointment later keeps the old
 * link working until the new date. Forged links never learn whether an appointment exists.
 */
async function resolveLink(token: string, ctx: BookingContext, db: DbOrTx): Promise<string> {
  const read = readAppointmentLink(token, ctx.config.sessionSecret);
  if (!read.ok) throw new BookingError('link_invalid');
  const [row] = await db
    .select({ endsAt: appointments.endsAt })
    .from(appointments)
    .where(eq(appointments.id, read.appointmentId));
  if (!row) throw new BookingError('link_invalid');
  if (!linkStillValid(read.signedExpiresAt, row.endsAt, ctx.now)) {
    throw new BookingError('link_expired');
  }
  return read.appointmentId;
}

async function loadLinkView(
  appointmentId: string,
  ctx: BookingContext,
  db: DbOrTx,
  settings?: SchedulingSettings,
): Promise<LinkView> {
  const [row] = await db
    .select({ appointment: appointments, professionalName: users.name })
    .from(appointments)
    .innerJoin(users, eq(users.id, appointments.professionalId))
    .where(eq(appointments.id, appointmentId));
  if (!row) throw new BookingError('link_invalid');
  const a = row.appointment;
  const open = a.status === 'scheduled' || a.status === 'confirmed';
  return {
    appointmentId: a.id,
    serviceTypeId: a.serviceTypeId,
    startsAt: a.startsAt,
    endsAt: a.endsAt,
    status: a.status,
    modality: a.modality,
    meetingUrl: open ? a.meetingUrl : null,
    professionalName: row.professionalName,
    permissions: linkPermissions(a, settings ?? (await getSchedulingSettings(db)), ctx.now),
  };
}

/**
 * The appointment behind a link. Audited: it is a read of a patient's appointment (in the demo,
 * a repeated view within a few minutes is not written again).
 */
export async function getLinkView(
  token: string,
  ctx: BookingContext,
  db: DbOrTx = getDb(),
): Promise<LinkView> {
  const view = await loadLinkView(await resolveLink(token, ctx, db), ctx, db);
  await recordViewAudit(
    {
      actor: PUBLIC,
      action: 'appointment.link_viewed',
      entityType: 'appointment',
      entityId: view.appointmentId,
      at: ctx.now,
    },
    { demoMode: ctx.config.demoMode },
    db,
  );
  return view;
}

/** Turns a refusal into an error, inside the transaction, on the locked row. */
function guard(
  pick: (p: LinkPermissions) => LinkRefusal | null,
  settings: SchedulingSettings,
  now: Date,
  ignore: LinkRefusal[] = [],
) {
  return (current: Appointment) => {
    const refusal = pick(linkPermissions(current, settings, now));
    if (refusal && !ignore.includes(refusal)) throw new BookingError(refusal);
  };
}

export type LinkAction =
  { action: 'confirm' } | { action: 'cancel' } | { action: 'reschedule'; startsAt: Date };

/**
 * Confirms, cancels or reschedules through the link, within the doctor's rules (deadline and
 * number of reschedules). Returns the token to use from now on: rescheduling issues a new one,
 * because a link's validity follows the appointment's time.
 */
export async function applyLinkAction(
  token: string,
  request: LinkAction,
  ctx: BookingContext,
  db: DbOrTx = getDb(),
): Promise<{ token: string }> {
  const id = await resolveLink(token, ctx, db);
  const result = await applyPatientAction(id, request, ctx, db);
  return { token: request.action === 'reschedule' ? signFor(result, ctx) : token };
}

/**
 * The patient's own change to an appointment, within the doctor's rules (deadline and number of
 * reschedules): the same rules for the secure link and for the WhatsApp chatbot. The caller has
 * already established that the appointment is the patient's (a signed link, or the WhatsApp
 * number). Returns the appointment as it is now.
 */
export async function applyPatientAction(
  id: string,
  request: LinkAction,
  ctx: BookingContext,
  db: DbOrTx = getDb(),
): Promise<Appointment> {
  const settings = await getSchedulingSettings(db);
  const actx = appointmentContext(ctx);

  try {
    switch (request.action) {
      case 'confirm':
        // Confirming twice is harmless: the second time changes nothing.
        return await setAppointmentStatus(id, 'confirmed', actx, db, {
          check: guard((p) => p.confirm, settings, ctx.now, ['already_confirmed']),
        });
      case 'cancel':
        return await cancelAppointment(id, actx, db, {
          check: guard((p) => p.cancel, settings, ctx.now),
        });
      case 'reschedule': {
        const view = await loadLinkView(id, ctx, db, settings);
        if (view.permissions.reschedule) throw new BookingError(view.permissions.reschedule);
        const duration = (view.endsAt.getTime() - view.startsAt.getTime()) / 60_000;
        return await rescheduleAppointment(id, request.startsAt, actx, db, {
          byPatient: true,
          check: guard((p) => p.reschedule, settings, ctx.now),
          beforeWrite: (locked) =>
            requireOfferedSlot(
              { id: view.serviceTypeId, durationMinutes: duration },
              request.startsAt,
              ctx,
              locked,
              { excludeAppointmentId: id, settings },
            ),
        });
      }
    }
  } catch (error) {
    return fromAppointmentError(error);
  }
}

/** What the link-action endpoint accepts. */
export const linkActionRequestSchema = z.discriminatedUnion('action', [
  z.object({ token: z.string().max(300), action: z.literal('confirm') }),
  z.object({ token: z.string().max(300), action: z.literal('cancel') }),
  z.object({
    token: z.string().max(300),
    action: z.literal('reschedule'),
    startsAt: z.iso.datetime(),
  }),
]);

// --- Days shown on the public pages ------------------------------------------------------

/** How many days one screen of the booking page lists. */
export const DAYS_PER_PAGE = 14;

/**
 * The dates one screen shows: from `requested` (or today), never before today nor past the
 * maximum advance, at most DAYS_PER_PAGE days. Pure.
 */
export function visibleDays(
  requested: LocalDate | null,
  now: Date,
  settings: Pick<SchedulingSettings, 'maxAdvanceDays'>,
): { from: LocalDate; to: LocalDate; first: LocalDate; last: LocalDate } {
  const first = toLocalDate(now);
  const last = toLocalDate(new Date(now.getTime() + settings.maxAdvanceDays * 86_400_000));
  let from = requested && isLocalDate(requested) ? requested : first;
  if (from < first) from = first;
  if (from > last) from = last;
  const end = addDays(from, DAYS_PER_PAGE - 1);
  return { from, to: end < last ? end : last, first, last };
}

/** Free start times for each local date of [from, to]. Only times: never who holds the rest. */
export async function freeSlotsByDay(
  request: {
    serviceType: { id: string; durationMinutes: number };
    from: LocalDate;
    to: LocalDate;
    excludeAppointmentId?: string;
    settings?: SchedulingSettings;
  },
  ctx: BookingContext,
  db: DbOrTx = getDb(),
): Promise<Map<LocalDate, Date[]>> {
  const slots = await findFreeSlots({ ...request, now: ctx.now }, ctx.config, db);
  const byDay = new Map<LocalDate, Date[]>();
  for (const slot of slots) {
    const day = toLocalDate(slot);
    byDay.set(day, [...(byDay.get(day) ?? []), slot]);
  }
  return byDay;
}

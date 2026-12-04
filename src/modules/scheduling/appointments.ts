import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, gte, lt, lte, sql } from 'drizzle-orm';
import { recordAudit, recordViewAudit, type AuditActor } from '@/modules/audit/audit';
import { createMeetingLinkProvider } from '@/modules/calendar-sync';
import { patients } from '@/modules/patients/schema';
import { createPatient, findPatientByPhoneAndName } from '@/modules/patients/service';
import type { PatientInput } from '@/modules/patients/validation';
import type { AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import {
  PG_EXCLUSION_VIOLATION,
  PG_FOREIGN_KEY_VIOLATION,
  pgConstraint,
  pgErrorCode,
} from '@/shared/db/errors';
import type { DbOrTx } from '@/shared/db/types';
import {
  eventBus,
  type DomainEventMap,
  type DomainEventType,
  type EventBus,
} from '@/shared/events/bus';
import { logger } from '@/shared/logger';
import { getProfessionalId } from './availability';
import { recordAppointmentEffects } from './effects';
import {
  appointments,
  serviceTypes,
  type Appointment,
  type AppointmentSource,
  type AppointmentStatus,
  type Modality,
} from './schema';
import type { Interval } from './slots';

export type AppointmentErrorCode =
  | 'slot_taken'
  | 'past_start'
  | 'not_found'
  | 'patient_not_found'
  | 'inactive_type'
  | 'invalid_state'
  | 'not_started';

export const APPOINTMENT_ERROR_MESSAGES: Record<AppointmentErrorCode, string> = {
  slot_taken: 'Esse horário já está ocupado por outra consulta.',
  past_start: 'Escolha um horário que ainda não passou.',
  not_found: 'Consulta não encontrada.',
  patient_not_found: 'Paciente não encontrado.',
  inactive_type: 'Tipo de consulta inexistente ou desativado.',
  invalid_state: 'Essa consulta já foi cancelada ou encerrada.',
  not_started: 'Só dá para marcar realizada ou falta depois do horário de início.',
};

export class AppointmentError extends Error {
  constructor(readonly code: AppointmentErrorCode) {
    super(`Appointment error: ${code}`);
    this.name = 'AppointmentError';
  }
}

export interface AppointmentContext {
  actor: AuditActor;
  now: Date;
  config: Pick<
    AppConfig,
    | 'meetingLinkProvider'
    | 'staticMeetingUrl'
    | 'demoMode'
    | 'encryptionKey'
    | 'encryptionPreviousKeys'
  >;
  events?: EventBus;
}

/**
 * Extra rules for a change, checked inside the transaction on the locked row, so they hold
 * even when two requests race. Throw to refuse. Used by the patient's secure link (D2).
 */
export interface ChangeOptions {
  check?: (current: Appointment) => void;
  /** The patient moved it through the secure link: counts toward their reschedule allowance. */
  byPatient?: boolean;
  /**
   * Runs inside the transaction once the professional's agenda is locked, right before the
   * write. Rules that look at other appointments (such as the minimum gap) belong here, so two
   * simultaneous requests cannot both pass them. Throw to refuse.
   */
  beforeWrite?: (tx: DbOrTx) => Promise<void>;
}

/**
 * Serializes writes to one professional's agenda until the transaction ends
 * (`pg_advisory_xact_lock`, plain Postgres). The no-overlap constraint already stops double
 * booking; this lock is what makes rules that look at neighbouring appointments, such as the
 * minimum gap, hold when two requests arrive at the same time.
 */
export async function lockProfessionalAgenda(professionalId: string, tx: DbOrTx): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`agenda:${professionalId}`}, 0))`,
  );
}

const OPEN_STATUSES: readonly AppointmentStatus[] = ['scheduled', 'confirmed'];

/** The database refuses overlapping appointments; this turns that refusal into a clear error. */
function translateDbError(error: unknown): never {
  const code = pgErrorCode(error);
  if (code === PG_EXCLUSION_VIOLATION) throw new AppointmentError('slot_taken');
  if (code === PG_FOREIGN_KEY_VIOLATION && pgConstraint(error)?.includes('patient')) {
    throw new AppointmentError('patient_not_found');
  }
  throw error;
}

/**
 * Events go out after the commit. The bus lives in memory, so nothing that must not be lost
 * may depend on it (CLAUDE.md, section 5): a failing handler is logged, never rolled back.
 */
async function publish<T extends DomainEventType>(
  ctx: AppointmentContext,
  type: T,
  payload: DomainEventMap[T],
): Promise<void> {
  try {
    await (ctx.events ?? eventBus).publish(type, payload);
  } catch (error) {
    logger.error('domain event handler failed', { event: type, error });
  }
}

async function meetingUrlFor(
  modality: Modality,
  appointmentId: string,
  ctx: AppointmentContext,
): Promise<string | null> {
  if (modality !== 'online') return null;
  return createMeetingLinkProvider(ctx.config).createLink(appointmentId);
}

async function lockOpenAppointment(id: string, tx: DbOrTx): Promise<Appointment> {
  const [row] = await tx.select().from(appointments).where(eq(appointments.id, id)).for('update');
  if (!row) throw new AppointmentError('not_found');
  if (!OPEN_STATUSES.includes(row.status)) throw new AppointmentError('invalid_state');
  return row;
}

export interface CreateAppointmentInput {
  /**
   * An existing patient, a new one created in the same transaction as the booking, or
   * `reuseOrCreate`: the patient with the same phone and name if there is one, else a new one.
   * That lookup runs with the agenda locked, so two simultaneous bookings of the same new
   * patient end with a single registration.
   */
  patient: { id: string } | { create: PatientInput } | { reuseOrCreate: PatientInput };
  serviceTypeId: string;
  startsAt: Date;
  /** Defaults to the service type's duration (the CSV import may give its own). */
  durationMinutes?: number;
  /** Defaults to the service type's modality. */
  modality?: Modality;
  source: AppointmentSource;
}

/** The patient of a new appointment. Call it with the agenda locked (see `reuseOrCreate`). */
async function resolvePatient(
  input: CreateAppointmentInput,
  ctx: AppointmentContext,
  tx: DbOrTx,
): Promise<string> {
  const { patient } = input;
  if ('id' in patient) return patient.id;
  const data = 'create' in patient ? patient.create : patient.reuseOrCreate;
  if ('reuseOrCreate' in patient) {
    const known = await findPatientByPhoneAndName(data.phone, data.name, tx);
    if (known) return known.id;
  }
  const created = await createPatient(
    data,
    { actor: ctx.actor, config: ctx.config, via: input.source },
    tx,
  );
  return created.id;
}

/**
 * Books an appointment in one transaction with its audit entry. Overlaps are refused by the
 * database (`appointments_no_overlap`), so two simultaneous bookings can never both succeed.
 */
export async function createAppointment(
  input: CreateAppointmentInput,
  ctx: AppointmentContext,
  db: DbOrTx = getDb(),
  options: Pick<ChangeOptions, 'beforeWrite'> = {},
): Promise<Appointment> {
  if (input.startsAt <= ctx.now) throw new AppointmentError('past_start');
  const created = await db
    .transaction(async (tx) => {
      const [type] = await tx
        .select()
        .from(serviceTypes)
        .where(and(eq(serviceTypes.id, input.serviceTypeId), eq(serviceTypes.active, true)));
      if (!type) throw new AppointmentError('inactive_type');
      const professionalId = await getProfessionalId(tx);
      await lockProfessionalAgenda(professionalId, tx);
      await options.beforeWrite?.(tx);

      const patientId = await resolvePatient(input, ctx, tx);
      const id = randomUUID();
      const modality = input.modality ?? type.modality;
      const duration = input.durationMinutes ?? type.durationMinutes;
      const [row] = await tx
        .insert(appointments)
        .values({
          id,
          professionalId,
          patientId,
          serviceTypeId: type.id,
          startsAt: input.startsAt,
          endsAt: new Date(input.startsAt.getTime() + duration * 60_000),
          modality,
          meetingUrl: await meetingUrlFor(modality, id, ctx),
          source: input.source,
        })
        .returning();
      await recordAudit(
        {
          actor: ctx.actor,
          action: 'appointment.created',
          entityType: 'appointment',
          entityId: id,
          metadata: { source: input.source, patientId },
        },
        tx,
      );
      // Reminders and the "booked" message, in this same transaction (outbox).
      await recordAppointmentEffects({ kind: 'created', appointment: row! }, ctx.now, tx);
      return row!;
    })
    .catch(translateDbError);
  await publish(ctx, 'appointment.created', { appointmentId: created.id });
  return created;
}

/** Moves an open appointment, keeping its duration. It needs a new confirmation. */
export async function rescheduleAppointment(
  id: string,
  startsAt: Date,
  ctx: AppointmentContext,
  db: DbOrTx = getDb(),
  options: ChangeOptions = {},
): Promise<Appointment> {
  if (startsAt <= ctx.now) throw new AppointmentError('past_start');
  const { row, previous } = await db
    .transaction(async (tx) => {
      // Agenda lock first, then the row: the same order as a new booking, so no deadlock.
      const [owner] = await tx
        .select({ professionalId: appointments.professionalId })
        .from(appointments)
        .where(eq(appointments.id, id));
      if (!owner) throw new AppointmentError('not_found');
      await lockProfessionalAgenda(owner.professionalId, tx);
      const current = await lockOpenAppointment(id, tx);
      options.check?.(current);
      await options.beforeWrite?.(tx);
      const duration = current.endsAt.getTime() - current.startsAt.getTime();
      const [row] = await tx
        .update(appointments)
        .set({
          startsAt,
          endsAt: new Date(startsAt.getTime() + duration),
          status: 'scheduled',
          rescheduleCount: current.rescheduleCount + 1,
          patientRescheduleCount: current.patientRescheduleCount + (options.byPatient ? 1 : 0),
          updatedAt: ctx.now,
        })
        .where(eq(appointments.id, id))
        .returning();
      await recordAudit(
        {
          actor: ctx.actor,
          action: 'appointment.rescheduled',
          entityType: 'appointment',
          entityId: id,
          metadata: {
            previousStartsAt: current.startsAt.toISOString(),
            ...(options.byPatient ? { byPatient: true } : {}),
          },
        },
        tx,
      );
      await recordAppointmentEffects(
        { kind: 'rescheduled', appointment: row!, previous: current },
        ctx.now,
        tx,
      );
      return { row: row!, previous: current.startsAt };
    })
    .catch(translateDbError);
  await publish(ctx, 'appointment.rescheduled', {
    appointmentId: id,
    previousStartsAt: previous.toISOString(),
  });
  return row;
}

/** Changes the type (and so the length) or the modality of an open appointment. */
export async function updateAppointment(
  id: string,
  input: { serviceTypeId: string; modality: Modality },
  ctx: AppointmentContext,
  db: DbOrTx = getDb(),
): Promise<Appointment> {
  return db
    .transaction(async (tx) => {
      const current = await lockOpenAppointment(id, tx);
      const changes: Partial<typeof appointments.$inferInsert> = {};
      if (input.serviceTypeId !== current.serviceTypeId) {
        const [type] = await tx
          .select()
          .from(serviceTypes)
          .where(and(eq(serviceTypes.id, input.serviceTypeId), eq(serviceTypes.active, true)));
        if (!type) throw new AppointmentError('inactive_type');
        changes.serviceTypeId = type.id;
        changes.endsAt = new Date(current.startsAt.getTime() + type.durationMinutes * 60_000);
      }
      if (input.modality !== current.modality) {
        changes.modality = input.modality;
        changes.meetingUrl = await meetingUrlFor(input.modality, id, ctx);
      }
      const fields = Object.keys(changes).filter((f) => f !== 'endsAt' && f !== 'meetingUrl');
      if (fields.length === 0) return current;

      const [row] = await tx
        .update(appointments)
        .set({ ...changes, updatedAt: ctx.now })
        .where(eq(appointments.id, id))
        .returning();
      await recordAudit(
        {
          actor: ctx.actor,
          action: 'appointment.updated',
          entityType: 'appointment',
          entityId: id,
          metadata: { fields: fields.sort().join(',') },
        },
        tx,
      );
      return row!;
    })
    .catch(translateDbError);
}

/**
 * Frees the time slot. In the same transaction: pending reminders are cancelled, the
 * cancellation notice is planned and the waiting list is told (outbox).
 */
export async function cancelAppointment(
  id: string,
  ctx: AppointmentContext,
  db: DbOrTx = getDb(),
  options: Pick<ChangeOptions, 'check'> = {},
): Promise<Appointment> {
  const row = await db.transaction(async (tx) => {
    const current = await lockOpenAppointment(id, tx);
    options.check?.(current);
    const [row] = await tx
      .update(appointments)
      .set({ status: 'cancelled', cancelledAt: ctx.now, updatedAt: ctx.now })
      .where(eq(appointments.id, id))
      .returning();
    await recordAudit(
      {
        actor: ctx.actor,
        action: 'appointment.cancelled',
        entityType: 'appointment',
        entityId: id,
      },
      tx,
    );
    await recordAppointmentEffects({ kind: 'cancelled', appointment: row! }, ctx.now, tx);
    return row!;
  });
  await publish(ctx, 'appointment.cancelled', { appointmentId: id });
  return row;
}

export type ManualStatus = 'confirmed' | 'completed' | 'no_show';

const STATUS_EVENTS = {
  confirmed: 'appointment.confirmed',
  completed: 'appointment.completed',
  no_show: 'appointment.no_show',
} as const satisfies Record<ManualStatus, DomainEventType>;

/**
 * Status set by the team: confirmed (e.g. by phone), completed, or no-show.
 * Completed and no-show only once the appointment has started.
 */
export async function setAppointmentStatus(
  id: string,
  status: ManualStatus,
  ctx: AppointmentContext,
  db: DbOrTx = getDb(),
  options: Pick<ChangeOptions, 'check'> = {},
): Promise<Appointment> {
  const row = await db.transaction(async (tx) => {
    const current = await lockOpenAppointment(id, tx);
    options.check?.(current);
    if (status === 'confirmed' && current.status === 'confirmed') return current;
    if (status !== 'confirmed' && current.startsAt > ctx.now) {
      throw new AppointmentError('not_started');
    }
    const [row] = await tx
      .update(appointments)
      .set({ status, updatedAt: ctx.now })
      .where(eq(appointments.id, id))
      .returning();
    await recordAudit(
      {
        actor: ctx.actor,
        action: `appointment.${status}`,
        entityType: 'appointment',
        entityId: id,
      },
      tx,
    );
    if (status !== 'confirmed') {
      await recordAppointmentEffects({ kind: 'closed', appointment: row! }, ctx.now, tx);
    }
    return row!;
  });
  await publish(ctx, STATUS_EVENTS[status], { appointmentId: id });
  return row;
}

// --- Reading ---------------------------------------------------------------------------

export interface AppointmentListItem {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  modality: Modality;
  meetingUrl: string | null;
  source: AppointmentSource;
  rescheduleCount: number;
  patientId: string;
  patientName: string;
  patientPhone: string;
  serviceTypeId: string;
  serviceTypeName: string;
}

const listColumns = {
  id: appointments.id,
  startsAt: appointments.startsAt,
  endsAt: appointments.endsAt,
  status: appointments.status,
  modality: appointments.modality,
  meetingUrl: appointments.meetingUrl,
  source: appointments.source,
  rescheduleCount: appointments.rescheduleCount,
  patientId: appointments.patientId,
  patientName: patients.name,
  patientPhone: patients.phone,
  serviceTypeId: appointments.serviceTypeId,
  serviceTypeName: serviceTypes.name,
};

/** Appointments that touch the range, with patient names: audited as a read of patient data. */
export async function listAppointments(
  range: Interval,
  ctx: { actor: AuditActor },
  db: DbOrTx = getDb(),
): Promise<AppointmentListItem[]> {
  const rows = await db
    .select(listColumns)
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(serviceTypes, eq(serviceTypes.id, appointments.serviceTypeId))
    .where(and(lt(appointments.startsAt, range.end), gt(appointments.endsAt, range.start)))
    .orderBy(asc(appointments.startsAt));
  await recordAudit(
    {
      actor: ctx.actor,
      action: 'appointment.list',
      entityType: 'appointment',
      metadata: {
        from: range.start.toISOString(),
        to: range.end.toISOString(),
        results: rows.length,
      },
    },
    db,
  );
  return rows;
}

/** One appointment with its patient's name: audited (in the demo, repeated views are skipped). */
export async function getAppointment(
  id: string,
  ctx: { actor: AuditActor; demoMode: boolean },
  db: DbOrTx = getDb(),
): Promise<AppointmentListItem | null> {
  const [row] = await db
    .select(listColumns)
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(serviceTypes, eq(serviceTypes.id, appointments.serviceTypeId))
    .where(eq(appointments.id, id));
  if (!row) return null;
  await recordViewAudit(
    {
      actor: ctx.actor,
      action: 'appointment.read',
      entityType: 'appointment',
      entityId: id,
      metadata: { patientId: row.patientId },
    },
    { demoMode: ctx.demoMode },
    db,
  );
  return row;
}

/** A patient's appointments from `from` on, for the patient screen (already audited there). */
export async function listPatientAppointments(
  patientId: string,
  from: Date,
  db: DbOrTx = getDb(),
): Promise<AppointmentListItem[]> {
  return db
    .select(listColumns)
    .from(appointments)
    .innerJoin(patients, eq(patients.id, appointments.patientId))
    .innerJoin(serviceTypes, eq(serviceTypes.id, appointments.serviceTypeId))
    .where(and(eq(appointments.patientId, patientId), gt(appointments.endsAt, from)))
    .orderBy(asc(appointments.startsAt))
    .limit(50);
}

/** "Pending confirmation": not confirmed yet and starting within this window. */
export const PENDING_CONFIRMATION_WINDOW_MS = 48 * 60 * 60_000;
/** No-shows the panel lists, counted back from now. */
export const NO_SHOW_LOOKBACK_MS = 30 * 24 * 60 * 60_000;

export interface FollowUps {
  /** Starting soon (within PENDING_CONFIRMATION_WINDOW_MS) and still not confirmed. */
  pendingConfirmations: AppointmentListItem[];
  /** Marked as no-show in the last NO_SHOW_LOOKBACK_MS, newest first. */
  noShows: AppointmentListItem[];
}

/** What the team should follow up on (panel home). Audited as one read of patient data. */
export async function listFollowUps(
  now: Date,
  ctx: { actor: AuditActor },
  db: DbOrTx = getDb(),
): Promise<FollowUps> {
  const base = () =>
    db
      .select(listColumns)
      .from(appointments)
      .innerJoin(patients, eq(patients.id, appointments.patientId))
      .innerJoin(serviceTypes, eq(serviceTypes.id, appointments.serviceTypeId));
  const pendingConfirmations = await base()
    .where(
      and(
        eq(appointments.status, 'scheduled'),
        gt(appointments.startsAt, now),
        lte(appointments.startsAt, new Date(now.getTime() + PENDING_CONFIRMATION_WINDOW_MS)),
      ),
    )
    .orderBy(asc(appointments.startsAt))
    .limit(50);
  const noShows = await base()
    .where(
      and(
        eq(appointments.status, 'no_show'),
        gte(appointments.startsAt, new Date(now.getTime() - NO_SHOW_LOOKBACK_MS)),
        lte(appointments.startsAt, now),
      ),
    )
    .orderBy(desc(appointments.startsAt))
    .limit(50);
  await recordAudit(
    {
      actor: ctx.actor,
      action: 'appointment.list',
      entityType: 'appointment',
      metadata: {
        view: 'follow_ups',
        results: pendingConfirmations.length + noShows.length,
      },
    },
    db,
  );
  return { pendingConfirmations, noShows };
}

export const STATUS_LABELS: Record<AppointmentStatus, string> = {
  scheduled: 'Agendada',
  confirmed: 'Confirmada',
  cancelled: 'Cancelada',
  completed: 'Realizada',
  no_show: 'Falta',
};

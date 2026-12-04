import { and, asc, eq, gt, inArray, isNull, lt, ne } from 'drizzle-orm';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import { users } from '@/modules/auth/schema';
import { createCalendarProvider } from '@/modules/calendar-sync';
import {
  getSchedulingSettings,
  type SchedulingSettings,
} from '@/modules/settings/scheduling-settings';
import type { AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { localDaysRange, type LocalDate } from '@/shared/time/zoned';
import type { ExceptionInput, RuleInput, ServiceTypeInput } from './availability-input';
import {
  appointments,
  availabilityExceptions,
  availabilityRules,
  serviceTypes,
  type AvailabilityException,
  type AvailabilityRule,
  type ServiceType,
} from './schema';
import { computeFreeSlots, type Interval } from './slots';

/**
 * Today there is one professional: the doctor (the oldest active `owner` user).
 * Every rule, block and appointment already carries `professional_id`, so a second
 * professional only needs a way to choose one.
 */
export async function getProfessionalId(db: DbOrTx = getDb()): Promise<string> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'owner'), isNull(users.disabledAt)))
    .orderBy(asc(users.createdAt))
    .limit(1);
  if (!row) throw new Error('No doctor (owner user) exists yet');
  return row.id;
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = 'NotFoundError';
  }
}

async function audit(
  actor: AuditActor,
  action: string,
  entityType: string,
  entityId: string,
  db: DbOrTx,
) {
  await recordAudit({ actor, action, entityType, entityId }, db);
}

// --- Service types ---------------------------------------------------------------------

export async function listServiceTypes(
  options: { activeOnly?: boolean } = {},
  db: DbOrTx = getDb(),
): Promise<ServiceType[]> {
  return db
    .select()
    .from(serviceTypes)
    .where(options.activeOnly ? eq(serviceTypes.active, true) : undefined)
    .orderBy(asc(serviceTypes.name));
}

export async function getServiceType(
  id: string,
  db: DbOrTx = getDb(),
): Promise<ServiceType | null> {
  const [row] = await db.select().from(serviceTypes).where(eq(serviceTypes.id, id));
  return row ?? null;
}

export async function createServiceType(
  input: ServiceTypeInput,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<ServiceType> {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(serviceTypes).values(input).returning();
    await audit(actor, 'service_type.created', 'service_type', row!.id, tx);
    return row!;
  });
}

/** Types are never deleted (appointments point to them): deactivate instead. */
export async function updateServiceType(
  id: string,
  input: ServiceTypeInput,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<ServiceType> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(serviceTypes)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(serviceTypes.id, id))
      .returning();
    if (!row) throw new NotFoundError('Service type');
    await audit(actor, 'service_type.updated', 'service_type', id, tx);
    return row;
  });
}

// --- Weekly rules ----------------------------------------------------------------------

export async function listRules(
  professionalId: string,
  db: DbOrTx = getDb(),
): Promise<AvailabilityRule[]> {
  return db
    .select()
    .from(availabilityRules)
    .where(eq(availabilityRules.professionalId, professionalId))
    .orderBy(asc(availabilityRules.weekday), asc(availabilityRules.startMinute));
}

export async function createRule(
  input: RuleInput,
  ctx: { actor: AuditActor; professionalId: string },
  db: DbOrTx = getDb(),
): Promise<AvailabilityRule> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(availabilityRules)
      .values({ ...input, professionalId: ctx.professionalId })
      .returning();
    await audit(ctx.actor, 'availability_rule.created', 'availability_rule', row!.id, tx);
    return row!;
  });
}

export async function updateRule(
  id: string,
  input: RuleInput,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(availabilityRules)
      .set(input)
      .where(eq(availabilityRules.id, id))
      .returning({ id: availabilityRules.id });
    if (updated.length === 0) throw new NotFoundError('Rule');
    await audit(actor, 'availability_rule.updated', 'availability_rule', id, tx);
  });
}

export async function deleteRule(id: string, actor: AuditActor, db: DbOrTx = getDb()) {
  await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(availabilityRules)
      .where(eq(availabilityRules.id, id))
      .returning({ id: availabilityRules.id });
    if (deleted.length === 0) throw new NotFoundError('Rule');
    await audit(actor, 'availability_rule.deleted', 'availability_rule', id, tx);
  });
}

// --- Blocks and extra openings ---------------------------------------------------------

/** Exceptions that touch [from, to). */
export async function listExceptions(
  professionalId: string,
  range: Interval,
  db: DbOrTx = getDb(),
): Promise<AvailabilityException[]> {
  return db
    .select()
    .from(availabilityExceptions)
    .where(
      and(
        eq(availabilityExceptions.professionalId, professionalId),
        lt(availabilityExceptions.startsAt, range.end),
        gt(availabilityExceptions.endsAt, range.start),
      ),
    )
    .orderBy(asc(availabilityExceptions.startsAt));
}

export async function createException(
  input: ExceptionInput,
  ctx: { actor: AuditActor; professionalId: string },
  db: DbOrTx = getDb(),
): Promise<AvailabilityException> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(availabilityExceptions)
      .values({ ...input, professionalId: ctx.professionalId })
      .returning();
    await audit(ctx.actor, 'availability_exception.created', 'availability_exception', row!.id, tx);
    return row!;
  });
}

export async function updateException(
  id: string,
  input: ExceptionInput,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(availabilityExceptions)
      .set(input)
      .where(eq(availabilityExceptions.id, id))
      .returning({ id: availabilityExceptions.id });
    if (updated.length === 0) throw new NotFoundError('Exception');
    await audit(actor, 'availability_exception.updated', 'availability_exception', id, tx);
  });
}

export async function deleteException(id: string, actor: AuditActor, db: DbOrTx = getDb()) {
  await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(availabilityExceptions)
      .where(eq(availabilityExceptions.id, id))
      .returning({ id: availabilityExceptions.id });
    if (deleted.length === 0) throw new NotFoundError('Exception');
    await audit(actor, 'availability_exception.deleted', 'availability_exception', id, tx);
  });
}

// --- Free slots ------------------------------------------------------------------------

/** Time taken by appointments that still count (everything except cancelled). */
export async function activeAppointmentIntervals(
  professionalId: string,
  range: Interval,
  options: { excludeAppointmentId?: string } = {},
  db: DbOrTx = getDb(),
): Promise<Interval[]> {
  const conditions = [
    eq(appointments.professionalId, professionalId),
    ne(appointments.status, 'cancelled'),
    lt(appointments.startsAt, range.end),
    gt(appointments.endsAt, range.start),
  ];
  if (options.excludeAppointmentId) {
    conditions.push(ne(appointments.id, options.excludeAppointmentId));
  }
  const rows = await db
    .select({ start: appointments.startsAt, end: appointments.endsAt })
    .from(appointments)
    .where(and(...conditions));
  return rows;
}

export interface FreeSlotsRequest {
  serviceType: Pick<ServiceType, 'id' | 'durationMinutes'>;
  from: LocalDate;
  to: LocalDate;
  now: Date;
  /** When rescheduling: the appointment's own time is not "busy". */
  excludeAppointmentId?: string;
  settings?: SchedulingSettings;
}

/** Loads everything the pure calculation needs, then runs it. */
export async function findFreeSlots(
  request: FreeSlotsRequest,
  config: Pick<AppConfig, 'calendarProvider' | 'demoMode'>,
  db: DbOrTx = getDb(),
): Promise<Date[]> {
  const professionalId = await getProfessionalId(db);
  const range = localDaysRange(request.from, request.to);
  // Busy time is widened by a day so the buffer around neighbours is respected at the edges.
  const wide = {
    start: new Date(range.start.getTime() - 24 * 3600_000),
    end: new Date(range.end.getTime() + 24 * 3600_000),
  };
  // One query at a time: `db` may be a transaction, and a transaction is a single connection
  // (node-postgres refuses overlapping queries on one client from pg@9 on).
  const settings = request.settings ?? (await getSchedulingSettings(db));
  const rules = await listRules(professionalId, db);
  const exceptions = await listExceptions(professionalId, wide, db);
  const booked = await activeAppointmentIntervals(
    professionalId,
    wide,
    { excludeAppointmentId: request.excludeAppointmentId },
    db,
  );
  const external = await createCalendarProvider(config).getBusyIntervals(wide);
  return computeFreeSlots({
    from: request.from,
    to: request.to,
    now: request.now,
    serviceType: request.serviceType,
    rules,
    exceptions: exceptions.map((e) => ({
      kind: e.kind,
      start: e.startsAt,
      end: e.endsAt,
      serviceTypeId: e.serviceTypeId,
    })),
    busy: [...booked, ...external],
    settings,
  });
}

/** Service types by id, for screens that list appointments. */
export async function serviceTypesById(ids: string[], db: DbOrTx = getDb()) {
  if (ids.length === 0) return new Map<string, ServiceType>();
  const rows = await db.select().from(serviceTypes).where(inArray(serviceTypes.id, ids));
  return new Map(rows.map((row) => [row.id, row]));
}

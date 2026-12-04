import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/schema';
import { patients } from '../patients/schema';

export const modality = pgEnum('modality', ['in_person', 'online']);
export type Modality = (typeof modality.enumValues)[number];

export const appointmentStatus = pgEnum('appointment_status', [
  'scheduled',
  'confirmed',
  'cancelled',
  'completed',
  'no_show',
]);
export type AppointmentStatus = (typeof appointmentStatus.enumValues)[number];

export const appointmentSource = pgEnum('appointment_source', [
  'public',
  'panel',
  'import',
  'google',
]);
export type AppointmentSource = (typeof appointmentSource.enumValues)[number];

export const availabilityExceptionKind = pgEnum('availability_exception_kind', ['block', 'extra']);
export type AvailabilityExceptionKind = (typeof availabilityExceptionKind.enumValues)[number];

export const serviceTypes = pgTable(
  'service_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    modality: modality('modality').notNull(),
    /** Optional, in centavos. Shown on the public page only when `showPrice` is true. */
    priceCents: integer('price_cents'),
    showPrice: boolean('show_price').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('service_types_duration_check', sql`${t.durationMinutes} BETWEEN 5 AND 480`),
    check('service_types_price_check', sql`${t.priceCents} IS NULL OR ${t.priceCents} >= 0`),
  ],
);

/**
 * Weekly opening hours in local time (America/Sao_Paulo), as minutes since midnight.
 * `weekday`: 0 = Sunday … 6 = Saturday. No service type means any type.
 */
export const availabilityRules = pgTable(
  'availability_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    weekday: smallint('weekday').notNull(),
    startMinute: integer('start_minute').notNull(),
    endMinute: integer('end_minute').notNull(),
    serviceTypeId: uuid('service_type_id').references(() => serviceTypes.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('availability_rules_professional_idx').on(t.professionalId),
    check('availability_rules_weekday_check', sql`${t.weekday} BETWEEN 0 AND 6`),
    check(
      'availability_rules_minutes_check',
      sql`${t.startMinute} >= 0 AND ${t.endMinute} <= 1440 AND ${t.startMinute} < ${t.endMinute}`,
    ),
  ],
);

/** Blocks (vacation, conferences) and extra openings, as absolute UTC intervals. */
export const availabilityExceptions = pgTable(
  'availability_exceptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: availabilityExceptionKind('kind').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    /** Short internal label such as "Férias". Never patient data. */
    label: text('label'),
    /** Only for extra openings: restricts them to one service type. */
    serviceTypeId: uuid('service_type_id').references(() => serviceTypes.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('availability_exceptions_range_idx').on(t.professionalId, t.startsAt),
    check('availability_exceptions_range_check', sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

/**
 * No "reason" or any clinical field, ever (CLAUDE.md rule 1).
 * Double booking is refused by the database: see the exclusion constraint
 * `appointments_no_overlap` in drizzle/0002_appointments_no_overlap.sql.
 */
export const appointments = pgTable(
  'appointments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    professionalId: uuid('professional_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'restrict' }),
    serviceTypeId: uuid('service_type_id')
      .notNull()
      .references(() => serviceTypes.id, { onDelete: 'restrict' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    modality: modality('modality').notNull(),
    meetingUrl: text('meeting_url'),
    status: appointmentStatus('status').notNull().default('scheduled'),
    source: appointmentSource('source').notNull(),
    googleEventId: text('google_event_id'),
    rescheduleCount: integer('reschedule_count').notNull().default(0),
    /** Reschedules made by the patient through the secure link; limited by the settings. */
    patientRescheduleCount: integer('patient_reschedule_count').notNull().default(0),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('appointments_starts_at_idx').on(t.professionalId, t.startsAt),
    index('appointments_patient_idx').on(t.patientId),
    check('appointments_range_check', sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

export type ServiceType = typeof serviceTypes.$inferSelect;
export type AvailabilityRule = typeof availabilityRules.$inferSelect;
export type AvailabilityException = typeof availabilityExceptions.$inferSelect;
export type Appointment = typeof appointments.$inferSelect;

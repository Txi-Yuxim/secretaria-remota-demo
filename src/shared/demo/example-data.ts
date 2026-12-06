import { asc, count, eq } from 'drizzle-orm';
import type { AuditActor } from '@/modules/audit/audit';
import { users } from '@/modules/auth/schema';
import { receiveMessage } from '@/modules/chatbot/conversations';
import { createPatient } from '@/modules/patients/service';
import { patients } from '@/modules/patients/schema';
import {
  createAppointment,
  setAppointmentStatus,
  type AppointmentContext,
} from '@/modules/scheduling/appointments';
import { appointments, serviceTypes } from '@/modules/scheduling/schema';
import { addToWaitlist } from '@/modules/waitlist/service';
import type { AppConfig } from '../config/env';
import type { DbOrTx } from '../db/types';
import type { EventBus } from '../events/bus';
import { addDays, localToInstant, toLocalDate, weekdayOf } from '../time/zoned';
import { isDemoSafeEmail, isDemoSafePhone } from './guards';

/**
 * Example patients, appointments, a waiting list entry and two WhatsApp conversations for the
 * public demo (CLAUDE.md, section 15). Everything is obviously fictitious: names end in
 * "Exemplo", phones use the non-existent area code 00, e-mails use example.com.
 */

export const EXAMPLE_PATIENTS = [
  { name: 'Ana Exemplo', phone: '+5500900000101', email: 'ana@example.com' },
  { name: 'Bruno Exemplo', phone: '+5500900000102', email: 'bruno@example.com' },
  { name: 'Carla Exemplo', phone: '+5500900000103', email: null },
  { name: 'Davi Exemplo', phone: '+5500900000104', email: 'davi@example.com' },
  { name: 'Elisa Exemplo', phone: '+5500900000105', email: null },
  { name: 'Fábio Exemplo', phone: '+5500900000106', email: 'fabio@example.com' },
] as const;

/** Numbers of the example conversations (no patient behind them, like a first contact). */
export const EXAMPLE_CHATS = [
  { phone: '+5500900000107', text: 'Oi! Quanto custa a consulta?' },
  { phone: '+5500900000108', text: 'Quero falar com uma pessoa, por favor' },
] as const;

/** Local start times offered to the example appointments, in minutes after midnight. */
const EXAMPLE_TIMES = [9, 10, 11, 14, 15, 16].map((hour) => hour * 60);

/** Seeding announces nothing: events would only reach in-memory handlers of this process. */
const SILENT_BUS: EventBus = {
  subscribe: () => () => undefined,
  publish: async () => undefined,
};

/**
 * Future start times for the example agenda: today and tomorrow (whatever the weekday, so the
 * panel is never empty), then weekdays, at least 1 hour after `now`.
 */
export function exampleStarts(now: Date, wanted: number): Date[] {
  const today = toLocalDate(now);
  const starts: Date[] = [];
  for (let day = 0; day < 14 && starts.length < wanted; day++) {
    const date = addDays(today, day);
    const weekday = weekdayOf(date);
    if (day > 1 && (weekday === 0 || weekday === 6)) continue;
    for (const minutes of EXAMPLE_TIMES) {
      const start = localToInstant(date, minutes);
      if (start.getTime() >= now.getTime() + 60 * 60_000) starts.push(start);
      if (starts.length === wanted) break;
    }
  }
  return starts;
}

/**
 * Creates the example data through the same services the panel and the chat use (audit, jobs of
 * the "booked" messages and reminders, bot answers). Only on an empty patient list, so running
 * the seed twice never duplicates anything; needs the base seed (`seedDemo`) first.
 */
export async function seedExampleData(db: DbOrTx, config: AppConfig, now: Date): Promise<void> {
  if (!config.demoMode) throw new Error('The demo example data only exists with DEMO_MODE=true');
  const [existing] = await db.select({ n: count() }).from(patients);
  if (existing!.n > 0) return;

  const types = await db.select().from(serviceTypes).where(eq(serviceTypes.active, true));
  const inPerson = types.find((type) => type.modality === 'in_person');
  const online = types.find((type) => type.modality === 'online');
  const [doctor] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'owner'))
    .orderBy(asc(users.createdAt))
    .limit(1);
  if (!inPerson || !online || !doctor) throw new Error('Run the base demo seed first');

  const actor: AuditActor = { type: 'system' };
  const ctx: AppointmentContext = { actor, now, config, events: SILENT_BUS };

  const ids: string[] = [];
  for (const example of EXAMPLE_PATIENTS) {
    // Belt and braces: the demo never stores anything that may be real (rule 9).
    if (!isDemoSafePhone(example.phone) || (example.email && !isDemoSafeEmail(example.email))) {
      throw new Error('Example data must be fictitious');
    }
    const patient = await createPatient(
      { ...example, cpf: null, preferredChannel: 'whatsapp' },
      { actor, config, via: 'seed' },
      db,
    );
    ids.push(patient.id);
  }

  // Upcoming agenda: one confirmed, one online, the rest waiting for confirmation.
  const starts = exampleStarts(now, 8);
  const upcoming = [
    { patient: 0, start: 0, type: inPerson.id, confirm: true },
    { patient: 1, start: 1, type: inPerson.id, confirm: false },
    { patient: 2, start: 3, type: online.id, confirm: false },
    { patient: 3, start: 5, type: inPerson.id, confirm: false },
    { patient: 4, start: 7, type: inPerson.id, confirm: true },
  ];
  for (const item of upcoming) {
    const startsAt = starts[item.start];
    if (!startsAt) continue;
    const created = await createAppointment(
      { patient: { id: ids[item.patient]! }, serviceTypeId: item.type, startsAt, source: 'panel' },
      ctx,
      db,
    );
    if (item.confirm) await setAppointmentStatus(created.id, 'confirmed', ctx, db);
  }

  // Recent history: one completed, one no-show (the services never write the past).
  const today = toLocalDate(now);
  const past = [
    { patient: 5, daysAgo: 6, status: 'completed' as const },
    { patient: 1, daysAgo: 3, status: 'no_show' as const },
  ];
  for (const item of past) {
    const startsAt = localToInstant(addDays(today, -item.daysAgo), 10 * 60);
    await db.insert(appointments).values({
      professionalId: doctor.id,
      patientId: ids[item.patient]!,
      serviceTypeId: inPerson.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + inPerson.durationMinutes * 60_000),
      modality: 'in_person',
      status: item.status,
      source: 'panel',
    });
  }

  // Waiting for an earlier time in the next two weeks.
  await addToWaitlist(
    { patientId: ids[5]!, serviceTypeId: inPerson.id, from: today, to: addDays(today, 14) },
    { actor, now },
    db,
  );

  // A question the bot answers and a conversation waiting for the team.
  for (const [index, chat] of EXAMPLE_CHATS.entries()) {
    await receiveMessage(
      { phone: chat.phone, text: chat.text, externalId: `exemplo-${index + 1}` },
      { now, config, events: SILENT_BUS },
      db,
    );
  }
}

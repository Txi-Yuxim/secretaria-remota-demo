import { asc, count, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyLinkAction } from '@/modules/booking/service';
import { signAppointmentLink, linkExpiryFor } from '@/modules/booking/tokens';
import { runDueJobs } from '@/modules/jobs';
import { createPatient } from '@/modules/patients/service';
import {
  cancelAppointment,
  createAppointment,
  rescheduleAppointment,
  setAppointmentStatus,
  type AppointmentContext,
} from '@/modules/scheduling/appointments';
import { createServiceType } from '@/modules/scheduling/availability';
import { appointmentSubject } from '@/modules/scheduling/changes';
import { appointments, type AppointmentSource } from '@/modules/scheduling/schema';
import { getConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { createEventBus } from '@/shared/events/bus';
import { listJobs } from '@/shared/jobs/queue';
import { scheduledJobs } from '@/shared/jobs/schema';
import { APPOINTMENT_MESSAGE_JOB } from './planner';
import { demoOutbox, messageLog } from './schema';

// Monday 2026-12-07, 09:00 in São Paulo (UTC-3).
const now = new Date('2026-12-07T12:00:00Z');
// Thursday 2026-12-10, 14:00 local.
const thursday14 = new Date('2026-12-10T17:00:00Z');
const actor = { type: 'system' as const };
const SECRET_TYPE_NAME = 'Psiquiatria infantil';
const PATIENT_NAME = 'Paciente Sigiloso Exemplo';

let ctx: AppointmentContext;
let patientId: string;
let typeId: string;

beforeEach(async () => {
  await seedDemo(getDb(), { demoMode: true });
  const config = getConfig();
  ctx = { actor, now, config, events: createEventBus() };
  patientId = (
    await createPatient(
      {
        name: PATIENT_NAME,
        phone: '+5500900000001',
        email: null,
        cpf: null,
        preferredChannel: 'whatsapp',
      },
      { actor, config },
    )
  ).id;
  typeId = (
    await createServiceType(
      {
        name: SECRET_TYPE_NAME,
        durationMinutes: 50,
        modality: 'in_person',
        priceCents: null,
        showPrice: false,
        active: true,
      },
      actor,
    )
  ).id;
});

const book = (startsAt = thursday14, source: AppointmentSource = 'panel', db = getDb()) =>
  createAppointment(
    { patient: { id: patientId }, serviceTypeId: typeId, startsAt, source },
    ctx,
    db,
  );

async function messageJobs(appointmentId: string) {
  return (await listJobs(appointmentSubject(appointmentId))).map((j) => ({
    kind: j.payload.kind,
    status: j.status,
    runAt: j.runAt.toISOString(),
  }));
}

async function totalJobs() {
  const [row] = await getDb().select({ n: count() }).from(scheduledJobs);
  return row!.n;
}

async function outbox() {
  return getDb().select().from(demoOutbox).orderBy(asc(demoOutbox.id));
}

describe('outbox: jobs are written in the same transaction as the appointment', () => {
  it('a committed booking has its reminders and its "booked" message', async () => {
    const appointment = await book();
    expect(await messageJobs(appointment.id)).toEqual([
      { kind: 'booking_confirmation', status: 'pending', runAt: now.toISOString() },
      // Day before at 18:00 local (default), and 3 h before (default).
      { kind: 'reminder_day_before', status: 'pending', runAt: '2026-12-09T21:00:00.000Z' },
      { kind: 'reminder_hours_before', status: 'pending', runAt: '2026-12-10T14:00:00.000Z' },
    ]);
  });

  it('a booking whose transaction fails leaves no job behind', async () => {
    let createdId: string | undefined;
    await expect(
      getDb().transaction(async (tx) => {
        const appointment = await book(thursday14, 'panel', tx);
        createdId = appointment.id;
        // Inside the transaction the jobs exist...
        const [inside] = await tx.select({ n: count() }).from(scheduledJobs);
        expect(inside!.n).toBe(3);
        // ...then something later in the same transaction fails.
        throw new Error('write failed after the appointment');
      }),
    ).rejects.toThrow('write failed');
    expect(createdId).toBeDefined();
    expect(await getDb().select().from(appointments)).toEqual([]);
    expect(await totalJobs()).toBe(0);
  });

  it('a refused booking (time taken) adds no job', async () => {
    await book();
    const before = await totalJobs();
    await expect(book(new Date(thursday14.getTime() + 20 * 60_000))).rejects.toMatchObject({
      code: 'slot_taken',
    });
    expect(await totalJobs()).toBe(before);
  });

  it('reminders whose time already passed are not planned; imports get no "booked" message', async () => {
    // Tomorrow 10:00 local: the day-before reminder (today 18:00) is still ahead; 3 h before too.
    const tomorrow10 = new Date('2026-12-08T13:00:00Z');
    const imported = await book(tomorrow10, 'import');
    expect((await messageJobs(imported.id)).map((j) => j.kind)).toEqual([
      'reminder_day_before',
      'reminder_hours_before',
    ]);
    // Today 11:00 local: both reminder times are already past.
    const today11 = new Date('2026-12-07T14:00:00Z');
    const soon = await book(today11, 'panel');
    expect((await messageJobs(soon.id)).map((j) => j.kind)).toEqual(['booking_confirmation']);
  });

  it('rescheduling cancels the old reminders, plans new ones and frees the old time', async () => {
    const appointment = await book();
    const friday9 = new Date('2026-12-11T12:00:00Z');
    await rescheduleAppointment(appointment.id, friday9, ctx);
    const jobs = await messageJobs(appointment.id);
    expect(jobs.filter((j) => j.status === 'pending').map((j) => j.kind)).toEqual([
      'reschedule_notice',
      'reminder_day_before',
      'reminder_hours_before',
    ]);
    expect(jobs.filter((j) => j.status === 'cancelled').map((j) => j.kind)).toEqual([
      'booking_confirmation',
      'reminder_day_before',
      'reminder_hours_before',
    ]);
    const [freed] = await getDb()
      .select()
      .from(scheduledJobs)
      .where(eq(scheduledJobs.type, 'waitlist.slot_freed'));
    expect(freed!.payload.startsAt).toBe(thursday14.toISOString());
  });

  it('moving back and forth (A→B→A→B) announces every move and frees A both times', async () => {
    const a = thursday14;
    const b = new Date('2026-12-11T12:00:00Z'); // Friday 09:00 local
    const appointment = await book(a);
    await runDueJobs(now, { systemNow: now });
    for (const to of [b, a, b]) {
      await rescheduleAppointment(appointment.id, to, ctx);
      await runDueJobs(now, { systemNow: now });
    }
    const notices = (await outbox()).filter((m) => m.templateKey === 'reschedule_notice');
    expect(notices.map((m) => m.body.match(/remarcada para (.+?)\./)?.[1])).toEqual([
      'sexta, 11/12/2026, às 09:00',
      'quinta, 10/12/2026, às 14:00',
      'sexta, 11/12/2026, às 09:00',
    ]);
    // The last time (B) has its own reminders, pending.
    const pending = (await messageJobs(appointment.id)).filter((j) => j.status === 'pending');
    expect(pending.map((j) => j.kind)).toEqual(['reminder_day_before', 'reminder_hours_before']);
    // A was freed twice (A→B and again A→B): the waiting list hears about it both times.
    const freedA = (
      await getDb()
        .select({ payload: scheduledJobs.payload })
        .from(scheduledJobs)
        .where(eq(scheduledJobs.type, 'waitlist.slot_freed'))
    ).filter((j) => j.payload.startsAt === a.toISOString());
    expect(freedA).toHaveLength(2);
  });

  it('cancelling cancels the reminders, announces it and tells the waiting list', async () => {
    const appointment = await book();
    await cancelAppointment(appointment.id, ctx);
    const jobs = await messageJobs(appointment.id);
    expect(jobs.filter((j) => j.status === 'pending').map((j) => j.kind)).toEqual([
      'cancellation_notice',
    ]);
    expect(jobs.filter((j) => j.status === 'cancelled')).toHaveLength(3);
    const types = await getDb().select({ type: scheduledJobs.type }).from(scheduledJobs);
    expect(types.map((t) => t.type)).toContain('waitlist.slot_freed');
  });

  it('a no-show or completed appointment has nothing more to remind', async () => {
    const soon = await book(new Date('2026-12-08T13:00:00Z'), 'import');
    const later = { ...ctx, now: new Date('2026-12-08T13:30:00Z') };
    await setAppointmentStatus(soon.id, 'no_show', later);
    expect((await messageJobs(soon.id)).every((j) => j.status === 'cancelled')).toBe(true);
  });
});

describe('sending: what the patient receives', () => {
  it('sends to the simulated outbox, discreetly, once, with the patient link', async () => {
    const appointment = await book();
    await runDueJobs(now, { systemNow: now });
    await runDueJobs(now, { systemNow: now });
    const [message, ...rest] = await outbox();
    expect(rest).toEqual([]);
    expect(message).toMatchObject({
      channel: 'whatsapp',
      recipient: '+5500900000001',
      templateKey: 'booking_confirmation',
    });
    expect(message!.body).toContain('Dra. Marina Exemplo');
    expect(message!.body).toContain('quinta, 10/12/2026, às 14:00');
    expect(message!.body).toMatch(/http:\/\/localhost:3100\/consulta\/[\w-]+\.[\w-]+/);
    // Rule 2: never the patient's name, the service type or anything clinical.
    expect(message!.body).not.toContain(PATIENT_NAME);
    expect(message!.body).not.toContain(SECRET_TYPE_NAME);
    expect(message!.body.toLowerCase()).not.toContain('psiquiatria');

    const log = await getDb().select().from(messageLog);
    expect(log).toEqual([
      expect.objectContaining({
        patientId,
        channel: 'whatsapp',
        direction: 'outbound',
        templateKey: 'booking_confirmation',
        status: 'simulated',
      }),
    ]);
    expect(appointment.id).toBeTruthy();
  });

  it('sends the reminders when their time comes (fake clock), asking for confirmation', async () => {
    await book();
    await runDueJobs(new Date('2026-12-09T20:59:00Z'));
    expect((await outbox()).map((m) => m.templateKey)).toEqual(['booking_confirmation']);
    const evening = new Date('2026-12-09T21:00:00Z');
    await runDueJobs(evening);
    const reminder = (await outbox()).at(-1)!;
    expect(reminder.templateKey).toBe('reminder_day_before');
    expect(reminder.body).toMatch(
      /^Lembrete: consulta com Dra\. Marina Exemplo amanhã \(quinta, 10\/12\/2026\), às 14:00\. Confirme sua presença: http/,
    );
    expect(reminder.createdAt).toEqual(evening);
  });

  it('a confirmation through the link updates the status and the next reminder says so', async () => {
    const appointment = await book();
    const config = getConfig();
    const token = signAppointmentLink(
      appointment.id,
      linkExpiryFor(appointment.endsAt),
      config.sessionSecret,
    );
    await applyLinkAction(token, { action: 'confirm' }, { now, config, events: createEventBus() });
    const [row] = await getDb()
      .select({ status: appointments.status })
      .from(appointments)
      .where(eq(appointments.id, appointment.id));
    expect(row!.status).toBe('confirmed');
    await runDueJobs(new Date('2026-12-10T14:00:00Z'));
    const last = (await outbox()).at(-1)!;
    expect(last.templateKey).toBe('reminder_hours_before');
    expect(last.body).toContain('hoje, às 14:00. Presença confirmada.');
  });

  it('cancelled through the link: no reminder goes out, the cancellation notice does', async () => {
    const appointment = await book();
    const config = getConfig();
    const token = signAppointmentLink(
      appointment.id,
      linkExpiryFor(appointment.endsAt),
      config.sessionSecret,
    );
    await applyLinkAction(token, { action: 'cancel' }, { now, config, events: createEventBus() });
    await runDueJobs(new Date('2026-12-10T16:00:00Z'));
    const sent = (await outbox()).map((m) => m.templateKey);
    expect(sent).toEqual(['cancellation_notice']);
    expect((await outbox())[0]!.body).toContain(
      'foi cancelada. Para marcar outro horário: http://localhost:3100/agendar',
    );
  });

  it('a reminder that runs late, after the start, is dropped instead of sent', async () => {
    await book();
    // The clock jumps past the start before any run.
    await runDueJobs(new Date('2026-12-10T18:00:00Z'));
    expect((await outbox()).map((m) => m.templateKey)).toEqual(['booking_confirmation']);
    const reminders = await getDb()
      .select({ status: scheduledJobs.status })
      .from(scheduledJobs)
      .where(eq(scheduledJobs.type, APPOINTMENT_MESSAGE_JOB));
    expect(reminders.every((r) => r.status === 'done')).toBe(true);
  });
});

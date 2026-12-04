import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { createPatient } from '@/modules/patients/service';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { createEventBus } from '@/shared/events/bus';
import {
  AppointmentError,
  cancelAppointment,
  createAppointment,
  listAppointments,
  rescheduleAppointment,
  setAppointmentStatus,
  updateAppointment,
  type AppointmentContext,
} from './appointments';
import { createServiceType, getProfessionalId } from './availability';
import { patients } from '@/modules/patients/schema';
import { appointments } from './schema';

const now = new Date('2026-12-01T12:00:00Z');
const actor = { type: 'user' as const, userId: '00000000-0000-4000-8000-000000000001' };
const patientConfig = {
  demoMode: true,
  encryptionKey: Buffer.alloc(32, 7).toString('base64'),
  encryptionPreviousKeys: [],
};
const config = {
  ...patientConfig,
  meetingLinkProvider: 'none' as const,
  staticMeetingUrl: undefined,
};
const ctx: AppointmentContext = { actor, now, config, events: createEventBus() };

let patientId: string;
let otherPatientId: string;
let typeId: string;

async function newPatient(phone: string) {
  const patient = await createPatient(
    { name: 'Paciente Exemplo', phone, email: null, cpf: null, preferredChannel: 'whatsapp' },
    { actor, config: patientConfig },
  );
  return patient.id;
}

beforeEach(async () => {
  await seedDemo(getDb(), { demoMode: true });
  patientId = await newPatient('+5500900000001');
  otherPatientId = await newPatient('+5500900000002');
  typeId = (
    await createServiceType(
      {
        name: 'Consulta',
        durationMinutes: 60,
        modality: 'in_person',
        priceCents: null,
        showPrice: false,
        active: true,
      },
      actor,
    )
  ).id;
});

const at = (iso: string) => new Date(iso);
const book = (startsAt: string, patient = patientId) =>
  createAppointment(
    { patient: { id: patient }, serviceTypeId: typeId, startsAt: at(startsAt), source: 'panel' },
    ctx,
  );

describe('double booking is refused by the database', () => {
  it('refuses an overlapping appointment with a clear error', async () => {
    await book('2026-12-07T12:00:00Z');
    await expect(book('2026-12-07T12:30:00Z', otherPatientId)).rejects.toMatchObject({
      code: 'slot_taken',
    });
  });

  it('allows back-to-back appointments', async () => {
    await book('2026-12-07T12:00:00Z');
    await expect(book('2026-12-07T13:00:00Z', otherPatientId)).resolves.toBeDefined();
  });

  it('a refused booking for a new patient leaves no patient behind', async () => {
    await book('2026-12-07T12:00:00Z');
    const before = await getDb().select().from(patients);
    await expect(
      createAppointment(
        {
          patient: {
            create: {
              name: 'Novo Exemplo',
              phone: '+5500900000099',
              email: null,
              cpf: null,
              preferredChannel: 'whatsapp',
            },
          },
          serviceTypeId: typeId,
          startsAt: at('2026-12-07T12:00:00Z'),
          source: 'panel',
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: 'slot_taken' });
    expect(await getDb().select().from(patients)).toHaveLength(before.length);
  });

  it('frees the time once an appointment is cancelled', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    await cancelAppointment(first.id, ctx);
    await expect(book('2026-12-07T12:00:00Z', otherPatientId)).resolves.toBeDefined();
  });

  it('holds even for writes that skip the service (constraint in the database itself)', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    const insert = getDb()
      .insert(appointments)
      .values({
        professionalId: first.professionalId,
        patientId: otherPatientId,
        serviceTypeId: typeId,
        startsAt: at('2026-12-07T12:59:00Z'),
        endsAt: at('2026-12-07T14:00:00Z'),
        modality: 'in_person',
        source: 'panel',
      });
    await expect(insert).rejects.toMatchObject({ cause: { code: '23P01' } });
  });

  it('refuses a reschedule onto a taken slot and keeps the original time', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    const second = await book('2026-12-07T14:00:00Z', otherPatientId);
    await expect(
      rescheduleAppointment(second.id, at('2026-12-07T12:30:00Z'), ctx),
    ).rejects.toMatchObject({
      code: 'slot_taken',
    });
    const [row] = await getDb().select().from(appointments).where(eq(appointments.id, second.id));
    expect(row!.startsAt).toEqual(at('2026-12-07T14:00:00Z'));
    expect(first.id).not.toBe(second.id);
  });

  it('refuses a longer type that would run into the next appointment', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    await book('2026-12-07T13:00:00Z', otherPatientId);
    const longType = await createServiceType(
      {
        name: 'Longa',
        durationMinutes: 90,
        modality: 'in_person',
        priceCents: null,
        showPrice: false,
        active: true,
      },
      actor,
    );
    await expect(
      updateAppointment(first.id, { serviceTypeId: longType.id, modality: 'in_person' }, ctx),
    ).rejects.toMatchObject({ code: 'slot_taken' });
  });
});

describe('concurrent bookings', () => {
  it('lets exactly one of several simultaneous bookings of the same slot through', async () => {
    const people = [patientId, otherPatientId, await newPatient('+5500900000003')];
    for (let round = 0; round < 5; round++) {
      const startsAt = `2026-12-0${round + 3}T12:00:00Z`;
      const results = await Promise.allSettled(people.map((p) => book(startsAt, p)));

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(people.length - 1);
      for (const r of rejected) {
        expect((r as PromiseRejectedResult).reason).toBeInstanceOf(AppointmentError);
        expect((r as PromiseRejectedResult).reason.code).toBe('slot_taken');
      }
    }
    const [{ count }] = (
      await getDb().execute<{ count: number }>(
        sql`SELECT count(*)::int AS count FROM appointments WHERE status <> 'cancelled'`,
      )
    ).rows as [{ count: number }];
    expect(count).toBe(5);
  });

  it('two simultaneous reschedules onto the same free slot: only one wins', async () => {
    const a = await book('2026-12-07T12:00:00Z');
    const b = await book('2026-12-07T15:00:00Z', otherPatientId);
    const results = await Promise.allSettled([
      rescheduleAppointment(a.id, at('2026-12-08T12:00:00Z'), ctx),
      rescheduleAppointment(b.id, at('2026-12-08T12:30:00Z'), ctx),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
});

describe('appointment lifecycle', () => {
  it('refuses times in the past', async () => {
    await expect(book('2026-12-01T11:00:00Z')).rejects.toMatchObject({ code: 'past_start' });
  });

  it('reschedules keeping the duration, resets confirmation and counts it', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    await setAppointmentStatus(first.id, 'confirmed', ctx);
    const moved = await rescheduleAppointment(first.id, at('2026-12-08T13:00:00Z'), ctx);
    expect(moved).toMatchObject({
      startsAt: at('2026-12-08T13:00:00Z'),
      endsAt: at('2026-12-08T14:00:00Z'),
      status: 'scheduled',
      rescheduleCount: 1,
    });
  });

  it('cannot change a cancelled appointment', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    await cancelAppointment(first.id, ctx);
    await expect(cancelAppointment(first.id, ctx)).rejects.toMatchObject({ code: 'invalid_state' });
    await expect(
      rescheduleAppointment(first.id, at('2026-12-09T12:00:00Z'), ctx),
    ).rejects.toMatchObject({ code: 'invalid_state' });
  });

  it('marks completed or no-show only after the start', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    await expect(setAppointmentStatus(first.id, 'no_show', ctx)).rejects.toMatchObject({
      code: 'not_started',
    });
    const later = { ...ctx, now: at('2026-12-07T12:10:00Z') };
    await expect(setAppointmentStatus(first.id, 'no_show', later)).resolves.toMatchObject({
      status: 'no_show',
    });
  });

  it('publishes domain events after each change', async () => {
    const events = createEventBus();
    const seen: string[] = [];
    for (const type of [
      'appointment.created',
      'appointment.rescheduled',
      'appointment.cancelled',
    ] as const) {
      events.subscribe(type, () => {
        seen.push(type);
      });
    }
    const c = { ...ctx, events };
    const first = await createAppointment(
      {
        patient: { id: patientId },
        serviceTypeId: typeId,
        startsAt: at('2026-12-07T12:00:00Z'),
        source: 'panel',
      },
      c,
    );
    await rescheduleAppointment(first.id, at('2026-12-07T15:00:00Z'), c);
    await cancelAppointment(first.id, c);
    expect(seen).toEqual([
      'appointment.created',
      'appointment.rescheduled',
      'appointment.cancelled',
    ]);
  });

  it('a failing event handler does not undo the booking', async () => {
    const events = createEventBus();
    events.subscribe('appointment.created', () => {
      throw new Error('handler down');
    });
    await expect(
      createAppointment(
        {
          patient: { id: patientId },
          serviceTypeId: typeId,
          startsAt: at('2026-12-07T12:00:00Z'),
          source: 'panel',
        },
        { ...ctx, events },
      ),
    ).resolves.toBeDefined();
  });

  it('uses the doctor as the professional', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    expect(first.professionalId).toBe(await getProfessionalId());
  });
});

describe('audit', () => {
  it('records every change and every read of the agenda (which shows patient names)', async () => {
    const first = await book('2026-12-07T12:00:00Z');
    await rescheduleAppointment(first.id, at('2026-12-07T15:00:00Z'), ctx);
    await cancelAppointment(first.id, ctx);
    await listAppointments(
      { start: at('2026-12-07T00:00:00Z'), end: at('2026-12-08T00:00:00Z') },
      { actor },
    );

    const rows = await getDb()
      .select({ action: auditLog.action, entityId: auditLog.entityId, metadata: auditLog.metadata })
      .from(auditLog)
      .where(sql`${auditLog.action} LIKE 'appointment.%'`)
      .orderBy(auditLog.id);
    expect(rows.map((r) => r.action)).toEqual([
      'appointment.created',
      'appointment.rescheduled',
      'appointment.cancelled',
      'appointment.list',
    ]);
    expect(rows[3]!.metadata).toMatchObject({ results: 1 });
    // No names or phones in audit metadata.
    expect(JSON.stringify(rows)).not.toMatch(/Exemplo|\+5500/);
  });
});

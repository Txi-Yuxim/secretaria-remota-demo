import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BookingContext } from '@/modules/booking/service';
import { runDueJobs } from '@/modules/jobs';
import { demoOutbox } from '@/modules/notifications/schema';
import { createPatient } from '@/modules/patients/service';
import {
  cancelAppointment,
  createAppointment,
  type AppointmentContext,
} from '@/modules/scheduling/appointments';
import { createServiceType } from '@/modules/scheduling/availability';
import { appointments, serviceTypes } from '@/modules/scheduling/schema';
import { getConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import { pgErrorCode } from '@/shared/db/errors';
import { seedDemo } from '@/shared/demo/seed';
import { createEventBus } from '@/shared/events/bus';
import { waitlistEntries, waitlistOffers } from './schema';
import {
  addToWaitlist,
  expireOffer,
  listWaitlist,
  removeFromWaitlist,
  respondToOffer,
} from './service';

// Monday 2026-12-07, 09:00 in São Paulo. The seed opens Mon–Fri 08–12 and 14–18.
const now = new Date('2026-12-07T12:00:00Z');
const thursday14 = new Date('2026-12-10T17:00:00Z');
const actor = { type: 'system' as const };
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);

let typeId: string;
let ctx: AppointmentContext;
const patients: Record<'booked' | 'first' | 'second' | 'otherWeek' | 'intruder', string> = {
  booked: '',
  first: '',
  second: '',
  otherWeek: '',
  intruder: '',
};
let appointmentId: string;

const bookingCtx = (at: Date = now): BookingContext => ({
  now: at,
  config: getConfig(),
  events: createEventBus(),
});

beforeEach(async () => {
  await seedDemo(getDb(), { demoMode: true });
  const config = getConfig();
  ctx = { actor, now, config, events: createEventBus() };
  const [type] = await getDb()
    .select()
    .from(serviceTypes)
    .where(eq(serviceTypes.modality, 'in_person'));
  typeId = type!.id;
  let n = 1;
  for (const key of Object.keys(patients) as (keyof typeof patients)[]) {
    patients[key] = (
      await createPatient(
        {
          name: `Paciente ${key}`,
          phone: `+550090000000${n++}`,
          email: null,
          cpf: null,
          preferredChannel: 'whatsapp',
        },
        { actor, config },
      )
    ).id;
  }
  appointmentId = (
    await createAppointment(
      {
        patient: { id: patients.booked },
        serviceTypeId: typeId,
        startsAt: thursday14,
        source: 'panel',
      },
      ctx,
    )
  ).id;
  // Queue order: first, second (same window), then someone who wants another week.
  for (const [key, from, to] of [
    ['first', '2026-12-08', '2026-12-11'],
    ['second', '2026-12-08', '2026-12-11'],
    ['otherWeek', '2026-12-14', '2026-12-18'],
  ] as const) {
    await addToWaitlist(
      { patientId: patients[key], serviceTypeId: typeId, from, to },
      { actor, now },
    );
  }
});

async function offersByPatient() {
  const rows = await getDb()
    .select({ patientId: waitlistEntries.patientId, status: waitlistOffers.status })
    .from(waitlistOffers)
    .innerJoin(waitlistEntries, eq(waitlistEntries.id, waitlistOffers.entryId))
    .orderBy(asc(waitlistOffers.createdAt));
  const name = (id: string) => Object.entries(patients).find(([, v]) => v === id)![0];
  return rows.map((r) => `${name(r.patientId)}:${r.status}`);
}

async function offerTokenFor(phone: string): Promise<string> {
  const messages = await getDb()
    .select()
    .from(demoOutbox)
    .where(and(eq(demoOutbox.recipient, phone), eq(demoOutbox.templateKey, 'waitlist_offer')))
    .orderBy(asc(demoOutbox.id));
  const match = /\/lista-de-espera\/([\w-]+\.[\w-]+)/.exec(messages.at(-1)?.body ?? '');
  if (!match) throw new Error(`no offer message for ${phone}`);
  return match[1]!;
}

async function entryStatus(key: keyof typeof patients) {
  const [row] = await getDb()
    .select({ status: waitlistEntries.status })
    .from(waitlistEntries)
    .where(eq(waitlistEntries.patientId, patients[key]));
  return row!.status;
}

describe('waiting list', () => {
  it('a cancellation offers the time to the first in line only, with a deadline', async () => {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now, { systemNow: now });
    expect(await offersByPatient()).toEqual(['first:pending']);
    expect(await entryStatus('first')).toBe('offered');
    expect(await entryStatus('second')).toBe('waiting');

    const [offer] = await getDb().select().from(waitlistOffers);
    // Default deadline: 120 minutes.
    expect(offer!.expiresAt).toEqual(minutes(120));
    const [message] = await getDb()
      .select()
      .from(demoOutbox)
      .where(eq(demoOutbox.templateKey, 'waitlist_offer'));
    expect(message!.recipient).toBe('+5500900000002');
    expect(message!.body).toContain(
      'Abriu um horário com Dra. Marina Exemplo: quinta, 10/12/2026, às 14:00.',
    );
    expect(message!.body).toContain('até 07/12/2026 às 11:00');
    expect(message!.body).not.toContain('Paciente');
    expect(message!.body).not.toContain('Consulta');
  });

  it('looks past any number of people ahead whose service type the time cannot hold', async () => {
    // Longer than any free period of the seed (08–12, 14–18): never offered at 14:00.
    const long = await createServiceType(
      {
        name: 'Atendimento longo',
        durationMinutes: 300,
        modality: 'in_person',
        priceCents: null,
        showPrice: false,
        active: true,
      },
      actor,
    );
    const ahead: string[] = [];
    for (let i = 0; i < 12; i++) {
      const patient = await createPatient(
        {
          name: `Paciente na frente ${i}`,
          phone: `+55009000011${String(i).padStart(2, '0')}`,
          email: null,
          cpf: null,
          preferredChannel: 'whatsapp',
        },
        { actor, config: getConfig() },
      );
      ahead.push(
        (
          await addToWaitlist(
            { patientId: patient.id, serviceTypeId: long.id, from: '2026-12-08', to: '2026-12-11' },
            { actor, now },
          )
        ).id,
      );
    }
    // All twelve entered the queue before "first".
    await getDb()
      .update(waitlistEntries)
      .set({ createdAt: sql`now() - interval '1 hour'` })
      .where(inArray(waitlistEntries.id, ahead));

    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now, { systemNow: now });
    expect(await offersByPatient()).toEqual(['first:pending']);
    expect(await entryStatus('first')).toBe('offered');
  });

  it('accepting books the time for that person, once', async () => {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now);
    const token = await offerTokenFor('+5500900000002');
    const at = minutes(30);
    const { path } = await respondToOffer(token, 'accept', bookingCtx(at));
    expect(path).toMatch(/^\/consulta\/[\w-]+\.[\w-]+\?marcada=1$/);
    const again = await respondToOffer(token, 'accept', bookingCtx(at));
    expect(again.path).toBe(path);

    const booked = await getDb()
      .select()
      .from(appointments)
      .where(eq(appointments.patientId, patients.first));
    expect(booked).toHaveLength(1);
    expect(booked[0]).toMatchObject({
      startsAt: thursday14,
      status: 'scheduled',
      source: 'public',
    });
    expect(await offersByPatient()).toEqual(['first:accepted']);
    expect(await entryStatus('first')).toBe('booked');
    // The new appointment gets the usual "booked" message and reminders.
    await runDueJobs(at);
    const templates = await getDb()
      .select({ key: demoOutbox.templateKey })
      .from(demoOutbox)
      .where(eq(demoOutbox.recipient, '+5500900000002'));
    expect(templates.map((t) => t.key)).toEqual(['waitlist_offer', 'booking_confirmation']);
  });

  it('no answer by the deadline: the time goes to the next in line', async () => {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now);
    await runDueJobs(minutes(119));
    expect(await offersByPatient()).toEqual(['first:pending']);
    await runDueJobs(minutes(120));
    expect(await offersByPatient()).toEqual(['first:expired', 'second:pending']);
    // The first person keeps their place for other times.
    expect(await entryStatus('first')).toBe('waiting');
    await offerTokenFor('+5500900000003');

    const firstToken = await offerTokenFor('+5500900000002');
    await expect(
      respondToOffer(firstToken, 'accept', bookingCtx(minutes(121))),
    ).rejects.toMatchObject({ code: 'offer_unavailable' });
  });

  it('an answer after the deadline (before the job runs) is refused', async () => {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now);
    const token = await offerTokenFor('+5500900000002');
    await expect(respondToOffer(token, 'accept', bookingCtx(minutes(120)))).rejects.toMatchObject({
      code: 'offer_expired',
    });
  });

  it('declining passes the time on to the next in line', async () => {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now);
    const { path } = await respondToOffer(
      await offerTokenFor('+5500900000002'),
      'decline',
      bookingCtx(minutes(5)),
    );
    expect(path).toMatch(/recusada=1$/);
    await runDueJobs(minutes(5));
    expect(await offersByPatient()).toEqual(['first:declined', 'second:pending']);
  });

  it('if the time was taken meanwhile, accepting fails and the offer is withdrawn', async () => {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now);
    await createAppointment(
      {
        patient: { id: patients.intruder },
        serviceTypeId: typeId,
        startsAt: thursday14,
        source: 'panel',
      },
      { ...ctx, now: minutes(10) },
    );
    await expect(
      respondToOffer(await offerTokenFor('+5500900000002'), 'accept', bookingCtx(minutes(20))),
    ).rejects.toMatchObject({ code: 'slot_unavailable' });
    expect(await offersByPatient()).toEqual(['first:withdrawn']);
    expect(await entryStatus('first')).toBe('waiting');
    const ofFirst = await getDb()
      .select()
      .from(appointments)
      .where(eq(appointments.patientId, patients.first));
    expect(ofFirst).toEqual([]);
  });

  it('taking someone off the list while a time is offered passes it on', async () => {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now);
    const [first] = await getDb()
      .select({ id: waitlistEntries.id })
      .from(waitlistEntries)
      .where(eq(waitlistEntries.patientId, patients.first));
    await removeFromWaitlist(first!.id, { actor, now: minutes(1) });
    await runDueJobs(minutes(1));
    expect(await offersByPatient()).toEqual(['first:withdrawn', 'second:pending']);
    const list = await listWaitlist({ actor });
    expect(list.map((item) => item.patientName)).toEqual(['Paciente second', 'Paciente otherWeek']);
    expect(list[0]!.offer).toMatchObject({ startsAt: thursday14 });
  });

  it('refuses a duplicate entry and a window in the past', async () => {
    await expect(
      addToWaitlist(
        { patientId: patients.first, serviceTypeId: typeId, from: '2026-12-08', to: '2026-12-09' },
        { actor, now },
      ),
    ).rejects.toMatchObject({ code: 'already_waiting' });
    await expect(
      addToWaitlist(
        {
          patientId: patients.intruder,
          serviceTypeId: typeId,
          from: '2026-12-01',
          to: '2026-12-06',
        },
        { actor, now },
      ),
    ).rejects.toMatchObject({ code: 'invalid_window' });
  });

  it('a forged or altered offer link is refused without saying anything', async () => {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now);
    const token = await offerTokenFor('+5500900000002');
    const altered = `${token.slice(0, -2)}xx`;
    await expect(respondToOffer(altered, 'accept', bookingCtx())).rejects.toMatchObject({
      code: 'link_invalid',
    });
  });
});

describe('waiting list under concurrency', () => {
  /** Resolves when some other connection of this database is waiting on a row lock. */
  async function someoneWaitsOnALock(): Promise<void> {
    for (let i = 0; i < 250; i++) {
      const result = await getDb().execute(
        sql`select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
      );
      if ((result.rows[0] as { n: number }).n > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('nobody waited on a lock');
  }

  /**
   * Holds the entry's row lock, as "Tirar da lista" does first, lets `run` start and block, then
   * tries to lock the offer without waiting, as "Tirar da lista" does next. With one lock order
   * for everyone (entry, then offer), `run` waits on the entry without holding the offer, so the
   * offer is free; with the opposite order the two would deadlock.
   */
  async function offerFreeWhileEntryHeld(
    entryId: string,
    offerId: string,
    run: () => Promise<unknown>,
  ) {
    let offerLock: unknown = null;
    let entryHeld!: () => void;
    const held = new Promise<void>((resolve) => (entryHeld = resolve));
    let goOn!: () => void;
    const go = new Promise<void>((resolve) => (goOn = resolve));
    const holder = getDb().transaction(async (tx) => {
      await tx
        .select({ id: waitlistEntries.id })
        .from(waitlistEntries)
        .where(eq(waitlistEntries.id, entryId))
        .for('update');
      entryHeld();
      await go;
      try {
        await tx.transaction((sp) =>
          sp.execute(sql`select id from waitlist_offers where id = ${offerId} for update nowait`),
        );
      } catch (error) {
        offerLock = pgErrorCode(error) ?? error;
      }
    });
    await held;
    const running = run();
    await someoneWaitsOnALock();
    goOn();
    await holder;
    await running;
    return offerLock;
  }

  async function pendingOfferOfFirst() {
    await cancelAppointment(appointmentId, ctx);
    await runDueJobs(now, { systemNow: now });
    const [row] = await getDb()
      .select({ entryId: waitlistEntries.id, offerId: waitlistOffers.id })
      .from(waitlistOffers)
      .innerJoin(waitlistEntries, eq(waitlistEntries.id, waitlistOffers.entryId))
      .where(eq(waitlistEntries.patientId, patients.first));
    return row!;
  }

  it('answering an offer locks the entry before the offer, like taking someone off the list', async () => {
    const { entryId, offerId } = await pendingOfferOfFirst();
    const token = await offerTokenFor('+5500900000002');
    const offerLock = await offerFreeWhileEntryHeld(entryId, offerId, () =>
      respondToOffer(token, 'decline', bookingCtx(minutes(5))),
    );
    expect(offerLock).toBeNull();
    expect(await offersByPatient()).toEqual(['first:declined']);
  });

  it('an offer expiring locks the entry before the offer too', async () => {
    const { entryId, offerId } = await pendingOfferOfFirst();
    const offerLock = await offerFreeWhileEntryHeld(entryId, offerId, () =>
      getDb().transaction((tx) => expireOffer(offerId, minutes(121), tx)),
    );
    expect(offerLock).toBeNull();
    expect(await offersByPatient()).toEqual(['first:expired']);
  });

  it('taking off and answering at the same moment both finish, without a deadlock', async () => {
    const { entryId } = await pendingOfferOfFirst();
    const token = await offerTokenFor('+5500900000002');
    const results = await Promise.allSettled([
      removeFromWaitlist(entryId, { actor, now: minutes(5) }),
      respondToOffer(token, 'accept', bookingCtx(minutes(5))),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        // Losing the race is fine (offer already closed); a deadlock is not.
        expect(pgErrorCode(result.reason)).not.toBe('40P01');
        expect(result.reason).toMatchObject({ code: 'offer_unavailable' });
      }
    }
  });

  it('the database refuses a second active entry for the same patient and type', async () => {
    const [existing] = await getDb()
      .select()
      .from(waitlistEntries)
      .where(eq(waitlistEntries.patientId, patients.first));
    const error = await getDb()
      .insert(waitlistEntries)
      .values({
        patientId: existing!.patientId,
        serviceTypeId: existing!.serviceTypeId,
        windowStart: existing!.windowStart,
        windowEnd: existing!.windowEnd,
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(pgErrorCode(error)).toBe('23505');
  });

  it('two people adding the same patient at once create one entry', async () => {
    const add = () =>
      addToWaitlist(
        {
          patientId: patients.intruder,
          serviceTypeId: typeId,
          from: '2026-12-08',
          to: '2026-12-11',
        },
        { actor, now },
      );
    const results = await Promise.allSettled([add(), add(), add(), add()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const result of results.filter((r) => r.status === 'rejected')) {
      expect((result as PromiseRejectedResult).reason).toMatchObject({ code: 'already_waiting' });
    }
    const rows = await getDb()
      .select()
      .from(waitlistEntries)
      .where(eq(waitlistEntries.patientId, patients.intruder));
    expect(rows).toHaveLength(1);
  });
});

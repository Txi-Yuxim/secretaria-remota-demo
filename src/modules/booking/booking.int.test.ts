import { count, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { DEMO_BOOKING_CONSENT } from '@/modules/patients/consent';
import { consents, patients } from '@/modules/patients/schema';
import { DEMO_PHONE_ERROR, DEMO_EMAIL_ERROR } from '@/modules/patients/validation';
import { lockProfessionalAgenda, rescheduleAppointment } from '@/modules/scheduling/appointments';
import { getProfessionalId } from '@/modules/scheduling/availability';
import { appointments, serviceTypes } from '@/modules/scheduling/schema';
import { saveSchedulingSettings } from '@/modules/settings/scheduling-settings';
import { getDb } from '@/shared/db/client';
import { rateLimits } from '@/shared/rate-limit/schema';
import { seedDemo } from '@/shared/demo/seed';
import { createEventBus, type EventBus } from '@/shared/events/bus';
import {
  applyLinkAction,
  bookAppointment,
  BookingError,
  getLinkView,
  type BookingContext,
} from './service';
import { signAppointmentLink, verifyAppointmentLink } from './tokens';

// Monday 2026-12-07, 09:00 in São Paulo. The seed opens Mon–Fri 08–12 and 14–18.
const now = new Date('2026-12-07T12:00:00Z');
const tuesday9 = '2026-12-08T12:00:00.000Z'; // Tuesday 09:00 local
const tuesday10 = '2026-12-08T13:00:00.000Z';
const tuesday14 = '2026-12-08T17:00:00.000Z';
const secret = 'test-session-secret-'.padEnd(40, 'x');

const config: BookingContext['config'] = {
  demoMode: true,
  sessionSecret: secret,
  calendarProvider: 'internal',
  meetingLinkProvider: 'static',
  staticMeetingUrl: 'https://sala.example.com/demo',
  encryptionKey: Buffer.alloc(32, 7).toString('base64'),
  encryptionPreviousKeys: [],
  rateLimitSecret: 'test-rate-limit-secret-'.padEnd(40, 'y'),
  bookingPhoneLimit: { maxBookings: 3, windowSeconds: 86400 },
};

let events: EventBus;
let seen: string[];
const ctxAt = (at: Date = now): BookingContext => ({ now: at, config, events });

let inPersonId: string;
let onlineId: string;

beforeEach(async () => {
  await seedDemo(getDb(), { demoMode: true });
  const types = await getDb().select().from(serviceTypes);
  inPersonId = types.find((t) => t.modality === 'in_person')!.id;
  onlineId = types.find((t) => t.modality === 'online')!.id;
  events = createEventBus();
  seen = [];
  for (const type of ['appointment.created', 'appointment.cancelled'] as const) {
    events.subscribe(type, (p) => {
      seen.push(`${type} ${p.appointmentId}`);
    });
  }
});

const request = (over: Record<string, unknown> = {}) => ({
  serviceTypeId: inPersonId,
  startsAt: tuesday9,
  name: 'Helena Exemplo',
  phone: '+55 00 90000-0101',
  email: 'helena@example.com',
  consent: true,
  website: '',
  ...over,
});

async function rows() {
  const db = getDb();
  const [p] = await db.select({ n: count() }).from(patients);
  const [a] = await db.select({ n: count() }).from(appointments);
  const [c] = await db.select({ n: count() }).from(consents);
  return { patients: p!.n, appointments: a!.n, consents: c!.n };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BookingError);
  expect((error as BookingError).code).toBe(code);
  return error as BookingError;
}

describe('online booking', () => {
  it('books an offered time: patient, appointment and consent together, and a signed link', async () => {
    const result = await bookAppointment(request(), ctxAt());

    const [appointment] = await getDb().select().from(appointments);
    expect(appointment).toMatchObject({
      id: result.appointmentId,
      source: 'public',
      status: 'scheduled',
      startsAt: new Date(tuesday9),
      endsAt: new Date('2026-12-08T12:50:00Z'),
      meetingUrl: null,
    });
    const [patient] = await getDb().select().from(patients);
    expect(patient).toMatchObject({
      name: 'Helena Exemplo',
      phone: '+5500900000101',
      email: 'helena@example.com',
      cpfEncrypted: null,
    });
    const [consent] = await getDb().select().from(consents);
    expect(consent).toMatchObject({
      patientId: patient!.id,
      purpose: 'booking',
      policyVersion: DEMO_BOOKING_CONSENT.version,
      policyText: DEMO_BOOKING_CONSENT.text,
      source: 'public',
      acceptedAt: now,
      appointmentId: appointment!.id,
    });

    expect(verifyAppointmentLink(result.token, secret, now)).toMatchObject({
      ok: true,
      appointmentId: appointment!.id,
    });
    expect(seen).toEqual([`appointment.created ${appointment!.id}`]);
    const actions = await getDb()
      .select({ action: auditLog.action, actor: auditLog.actorType })
      .from(auditLog);
    expect(actions).toEqual([
      { action: 'patient.created', actor: 'public' },
      { action: 'appointment.created', actor: 'public' },
      { action: 'consent.recorded', actor: 'public' },
    ]);
  });

  it('gives an online appointment the simulated meeting link', async () => {
    await bookAppointment(request({ serviceTypeId: onlineId }), ctxAt());
    const [appointment] = await getDb().select().from(appointments);
    expect(appointment).toMatchObject({
      modality: 'online',
      meetingUrl: 'https://sala.example.com/demo',
    });
  });

  it('in the demo, refuses a real-looking phone or e-mail and explains why', async () => {
    const phone = await expectCode(
      bookAppointment(request({ phone: '(11) 91234-5678' }), ctxAt()),
      'invalid_input',
    );
    expect(phone.fieldErrors).toEqual({ phone: DEMO_PHONE_ERROR });
    expect(DEMO_PHONE_ERROR).toMatch(/demonstração.*DDD 00/);

    const email = await expectCode(
      bookAppointment(request({ email: 'helena@gmail.com' }), ctxAt()),
      'invalid_input',
    );
    expect(email.fieldErrors).toEqual({ email: DEMO_EMAIL_ERROR });
    expect(await rows()).toEqual({ patients: 0, appointments: 0, consents: 0 });
  });

  it('never takes a CPF from the public page, even if one is sent', async () => {
    await bookAppointment(request({ cpf: '123.456.789-09' }), ctxAt());
    const [patient] = await getDb().select().from(patients);
    expect(patient!.cpfEncrypted).toBeNull();
  });

  it('requires the consent box', async () => {
    await expectCode(bookAppointment(request({ consent: false }), ctxAt()), 'consent_required');
    expect(await rows()).toEqual({ patients: 0, appointments: 0, consents: 0 });
  });

  it('refuses robots that fill the trap field, writing only an audit entry', async () => {
    await expectCode(bookAppointment(request({ website: 'http://spam' }), ctxAt()), 'rejected');
    expect(await rows()).toEqual({ patients: 0, appointments: 0, consents: 0 });
    const [entry] = await getDb().select().from(auditLog);
    expect(entry).toMatchObject({ action: 'booking.rejected', metadata: { reason: 'trap_field' } });
  });

  it.each([
    ['off the offered grid', '2026-12-08T12:10:00.000Z'],
    ['in the lunch break', '2026-12-08T16:00:00.000Z'],
    ['on a Saturday', '2026-12-12T12:00:00.000Z'],
    ['sooner than the minimum advance', '2026-12-07T13:00:00.000Z'],
    ['in the past', '2026-12-01T12:00:00.000Z'],
    ['past the maximum advance', '2027-03-02T12:00:00.000Z'],
  ])('refuses a time %s', async (_label, startsAt) => {
    await expectCode(bookAppointment(request({ startsAt }), ctxAt()), 'slot_unavailable');
    expect(await rows()).toEqual({ patients: 0, appointments: 0, consents: 0 });
  });

  it('refuses a taken time without saying by whom, and leaves no patient behind', async () => {
    await bookAppointment(request(), ctxAt());
    const error = await expectCode(
      bookAppointment(request({ name: 'Igor Exemplo', phone: '+55 00 90000-0102' }), ctxAt()),
      'slot_unavailable',
    );
    expect(error.message).not.toContain('Helena');
    expect(await rows()).toEqual({ patients: 1, appointments: 1, consents: 1 });
  });

  it('lets only one of two simultaneous bookings of the same time through', async () => {
    const results = await Promise.allSettled([
      bookAppointment(request(), ctxAt()),
      bookAppointment(request({ name: 'Igor Exemplo', phone: '+55 00 90000-0102' }), ctxAt()),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ code: 'slot_unavailable' });
    expect(await rows()).toEqual({ patients: 1, appointments: 1, consents: 1 });
    expect(seen).toHaveLength(1);
  });

  describe('minimum gap between appointments under concurrency', () => {
    // With a 5-minute grid, 09:00 (until 09:50) and 09:55 do not overlap, but are only
    // 5 minutes apart: the 10-minute gap allows one of them, never both.
    const nineFiftyFive = '2026-12-08T12:55:00.000Z';
    const igor = { name: 'Igor Exemplo', phone: '+55 00 90000-0102' };

    beforeEach(async () => {
      await saveSchedulingSettings({ slotStepMinutes: 5 }, { type: 'system' });
    });

    it('lets only one of two simultaneous bookings of neighbouring times through', async () => {
      for (let round = 0; round < 5; round++) {
        // Each round starts clean, including the per-phone counters.
        await getDb().delete(consents);
        await getDb().delete(appointments);
        await getDb().delete(rateLimits);
        const results = await Promise.allSettled([
          bookAppointment(request(), ctxAt()),
          bookAppointment(request({ ...igor, startsAt: nineFiftyFive }), ctxAt()),
        ]);
        expect(
          results.filter((r) => r.status === 'fulfilled'),
          `round ${round}`,
        ).toHaveLength(1);
        const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
        expect(failed.reason).toMatchObject({ code: 'slot_unavailable' });
      }
    });

    it('a patient moving next to a simultaneous new booking: only one gets through', async () => {
      const { token } = await bookAppointment(
        request({ startsAt: '2026-12-08T17:00:00.000Z' }),
        ctxAt(),
      );
      const results = await Promise.allSettled([
        applyLinkAction(token, { action: 'reschedule', startsAt: new Date(tuesday9) }, ctxAt()),
        bookAppointment(request({ ...igor, startsAt: nineFiftyFive }), ctxAt()),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    });
  });

  it('reuses a known patient (same phone and name) without changing their data', async () => {
    const first = await bookAppointment(request(), ctxAt());
    const second = await bookAppointment(
      request({ startsAt: tuesday14, name: ' helena  exemplo ', email: 'outro@example.com' }),
      ctxAt(),
    );
    expect(Object.keys(second)).toEqual(Object.keys(first));
    expect(await rows()).toEqual({ patients: 1, appointments: 2, consents: 2 });
    const [patient] = await getDb().select().from(patients);
    expect(patient).toMatchObject({ name: 'Helena Exemplo', email: 'helena@example.com' });
  });

  it('two simultaneous bookings of the same new patient end with one registration', async () => {
    // Hold the agenda lock, let both bookings queue behind it, then let them go: whatever each
    // looked up before the lock, only what it looks up after the lock can see the other one.
    const professionalId = await getProfessionalId();
    const waitingForLock = async () => {
      const result = await getDb().execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`,
      );
      return result.rows[0]!.n;
    };
    const bookings = await getDb().transaction(async (tx) => {
      await lockProfessionalAgenda(professionalId, tx);
      const started = Promise.all([
        bookAppointment(request(), ctxAt()),
        bookAppointment(request({ startsAt: tuesday14, name: 'helena exemplo' }), ctxAt()),
      ]);
      for (let i = 0; (await waitingForLock()) < 2; i++) {
        if (i > 200) throw new Error('the bookings never reached the agenda lock');
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return { started };
    });
    expect(await bookings.started).toHaveLength(2);
    expect(await rows()).toEqual({ patients: 1, appointments: 2, consents: 2 });
    const owners = await getDb().select({ id: appointments.patientId }).from(appointments);
    expect(new Set(owners.map((o) => o.id)).size).toBe(1);
  });

  it('a different name on the same phone is a different patient (families share numbers)', async () => {
    await bookAppointment(request(), ctxAt());
    await bookAppointment(request({ startsAt: tuesday14, name: 'Davi Exemplo' }), ctxAt());
    expect(await rows()).toMatchObject({ patients: 2 });
  });

  it('refuses unknown or inactive types', async () => {
    await getDb().update(serviceTypes).set({ active: false }).where(eq(serviceTypes.id, onlineId));
    await expectCode(
      bookAppointment(request({ serviceTypeId: onlineId }), ctxAt()),
      'inactive_type',
    );
    await expectCode(
      bookAppointment(request({ serviceTypeId: '00000000-0000-4000-8000-000000000000' }), ctxAt()),
      'inactive_type',
    );
  });

  it('refuses malformed or oversized input before looking at anything', async () => {
    for (const bad of [
      null,
      'text',
      request({ startsAt: 'amanhã' }),
      request({ serviceTypeId: 'x' }),
      request({ consent: 'yes' }),
      request({ name: 'x'.repeat(1000) }),
    ]) {
      await expectCode(bookAppointment(bad, ctxAt()), 'invalid_input');
    }
  });

  it('stays closed outside the demo until the doctor approves a consent text', async () => {
    await expectCode(
      bookAppointment(request(), { ...ctxAt(), config: { ...config, demoMode: false } }),
      'closed',
    );
    expect(await rows()).toEqual({ patients: 0, appointments: 0, consents: 0 });
  });
});

describe('per-phone limit on online bookings', () => {
  const limited = (at: Date = now): BookingContext => ({
    ...ctxAt(at),
    config: { ...config, bookingPhoneLimit: { maxBookings: 2, windowSeconds: 86400 } },
  });
  const times = [
    '2026-12-08T12:00:00.000Z',
    '2026-12-08T13:00:00.000Z',
    '2026-12-08T14:00:00.000Z',
  ];

  it('refuses the booking past the limit, however the number is written', async () => {
    await bookAppointment(request({ startsAt: times[0] }), limited());
    await bookAppointment(
      request({ startsAt: times[1], name: 'Davi Exemplo', phone: '(00) 90000-0101' }),
      limited(),
    );
    const error = await expectCode(
      bookAppointment(request({ startsAt: times[2], name: 'Eva Exemplo' }), limited()),
      'rate_limited',
    );
    expect(error.retryAfterSeconds).toBeGreaterThan(0);
    expect(await rows()).toEqual({ patients: 2, appointments: 2, consents: 2 });
    const rejected = await getDb()
      .select({ metadata: auditLog.metadata })
      .from(auditLog)
      .where(eq(auditLog.action, 'booking.rejected'));
    expect(rejected).toEqual([{ metadata: { reason: 'phone_limit' } }]);
  });

  it('another phone is not affected', async () => {
    await bookAppointment(request({ startsAt: times[0] }), limited());
    await bookAppointment(request({ startsAt: times[1] }), limited());
    await bookAppointment(
      request({ startsAt: times[2], name: 'Igor Exemplo', phone: '+55 00 90000-0102' }),
      limited(),
    );
  });

  it('only bookings that go through count: refused attempts give their hit back', async () => {
    await bookAppointment(
      request({ startsAt: times[0], name: 'Igor Exemplo', phone: '+55 00 90000-0102' }),
      limited(),
    );
    for (let i = 0; i < 3; i++) {
      await expectCode(
        bookAppointment(request({ startsAt: times[0] }), limited()),
        'slot_unavailable',
      );
    }
    await bookAppointment(request({ startsAt: times[1] }), limited());
    await bookAppointment(request({ startsAt: times[2] }), limited());
  });

  it('starts over when the window ends', async () => {
    await bookAppointment(request({ startsAt: times[0] }), limited());
    await bookAppointment(request({ startsAt: times[1] }), limited());
    const nextDay = new Date(now.getTime() + 86400_000);
    await bookAppointment(request({ startsAt: '2026-12-09T13:00:00.000Z' }), limited(nextDay));
  });
});

describe('secure link', () => {
  let token: string;
  let appointmentId: string;

  beforeEach(async () => {
    ({ token, appointmentId } = await bookAppointment(request(), ctxAt()));
  });

  it('shows the appointment and nothing about the patient', async () => {
    const view = await getLinkView(token, ctxAt());
    expect(view).toMatchObject({
      appointmentId,
      status: 'scheduled',
      modality: 'in_person',
      professionalName: 'Dra. Marina Exemplo',
      startsAt: new Date(tuesday9),
      permissions: { confirm: null, cancel: null, reschedule: null, reschedulesLeft: 2 },
    });
    const text = JSON.stringify(view);
    for (const personal of ['Helena', '0101', 'helena@example.com', 'patient']) {
      expect(text).not.toContain(personal);
    }
  });

  it('in the demo, a link viewed again within minutes is audited once', async () => {
    const linkViews = () =>
      getDb().select().from(auditLog).where(eq(auditLog.action, 'appointment.link_viewed'));
    await getLinkView(token, ctxAt());
    await getLinkView(token, ctxAt(new Date(now.getTime() + 5 * 60_000)));
    expect(await linkViews()).toHaveLength(1);
    await getLinkView(token, ctxAt(new Date(now.getTime() + 10 * 60_000)));
    expect(await linkViews()).toHaveLength(2);
    // Outside the demo, every view is written.
    const real = { now, config: { ...config, demoMode: false }, events };
    await getLinkView(token, real);
    await getLinkView(token, real);
    expect(await linkViews()).toHaveLength(4);
  });

  it('refuses forged, foreign and expired links', async () => {
    await expectCode(getLinkView(`${token.slice(0, -3)}abc`, ctxAt()), 'link_invalid');
    await expectCode(
      getLinkView(
        signAppointmentLink(appointmentId, new Date('2027-01-01'), 'y'.repeat(40)),
        ctxAt(),
      ),
      'link_invalid',
    );
    await expectCode(getLinkView(token, ctxAt(new Date('2026-12-15T13:00:00Z'))), 'link_expired');
    const unknown = signAppointmentLink(
      '00000000-0000-4000-8000-000000000000',
      new Date('2027-01-01'),
      secret,
    );
    await expectCode(applyLinkAction(unknown, { action: 'cancel' }, ctxAt()), 'link_invalid');
  });

  it('keeps an old link working when the team moves the appointment past its old expiry', async () => {
    // Signed to expire on 2026-12-15 (a week after Tuesday's end). The team moves it to January.
    const january = new Date('2027-01-12T12:00:00.000Z'); // Tuesday 09:00 local
    await rescheduleAppointment(appointmentId, january, {
      actor: { type: 'system' },
      now,
      config,
      events,
    });
    const view = await getLinkView(token, ctxAt(new Date('2027-01-05T12:00:00Z')));
    expect(view).toMatchObject({ appointmentId, startsAt: january });
    await applyLinkAction(token, { action: 'confirm' }, ctxAt(new Date('2027-01-05T12:00:00Z')));
    // Still a week after the new end, then no more.
    await getLinkView(token, ctxAt(new Date('2027-01-19T12:49:00Z')));
    await expectCode(getLinkView(token, ctxAt(new Date('2027-01-19T12:50:00Z'))), 'link_expired');
  });

  it('confirms, and confirming again changes nothing', async () => {
    await applyLinkAction(token, { action: 'confirm' }, ctxAt());
    await applyLinkAction(token, { action: 'confirm' }, ctxAt());
    const [row] = await getDb().select().from(appointments);
    expect(row!.status).toBe('confirmed');
    const view = await getLinkView(token, ctxAt());
    expect(view.permissions.confirm).toBe('already_confirmed');
  });

  it('cancels before the deadline, then allows nothing else', async () => {
    await applyLinkAction(token, { action: 'cancel' }, ctxAt());
    const [row] = await getDb().select().from(appointments);
    expect(row).toMatchObject({ status: 'cancelled', cancelledAt: now });
    expect(seen).toContain(`appointment.cancelled ${appointmentId}`);
    await expectCode(applyLinkAction(token, { action: 'confirm' }, ctxAt()), 'not_open');
    await expectCode(applyLinkAction(token, { action: 'cancel' }, ctxAt()), 'not_open');
    const view = await getLinkView(token, ctxAt());
    expect(view.meetingUrl).toBeNull();
  });

  it('after the deadline, cancels and reschedules nothing, but still confirms', async () => {
    // 23 hours before Tuesday 09:00: inside the default 24-hour deadline.
    const late = ctxAt(new Date('2026-12-07T13:00:00Z'));
    await expectCode(applyLinkAction(token, { action: 'cancel' }, late), 'deadline_passed');
    await expectCode(
      applyLinkAction(token, { action: 'reschedule', startsAt: new Date(tuesday14) }, late),
      'deadline_passed',
    );
    await applyLinkAction(token, { action: 'confirm' }, late);
    const [row] = await getDb().select().from(appointments);
    expect(row!.status).toBe('confirmed');
  });

  it('follows the deadline the doctor sets', async () => {
    await saveSchedulingSettings({ cancelDeadlineHours: 2 }, { type: 'system' });
    await applyLinkAction(token, { action: 'cancel' }, ctxAt(new Date('2026-12-07T13:00:00Z')));
    const [row] = await getDb().select().from(appointments);
    expect(row!.status).toBe('cancelled');
  });

  it('reschedules to an offered time, needs a new confirmation and issues a new link', async () => {
    await applyLinkAction(token, { action: 'confirm' }, ctxAt());
    const result = await applyLinkAction(
      token,
      { action: 'reschedule', startsAt: new Date(tuesday14) },
      ctxAt(),
    );
    const [row] = await getDb().select().from(appointments);
    expect(row).toMatchObject({
      startsAt: new Date(tuesday14),
      endsAt: new Date('2026-12-08T17:50:00Z'),
      status: 'scheduled',
      rescheduleCount: 1,
      patientRescheduleCount: 1,
    });
    expect(result.token).not.toBe(token);
    const view = await getLinkView(result.token, ctxAt());
    expect(view.permissions.reschedulesLeft).toBe(1);
  });

  it('may move to a time next to its own current one', async () => {
    await applyLinkAction(
      token,
      { action: 'reschedule', startsAt: new Date('2026-12-08T12:30:00Z') },
      ctxAt(),
    );
    const [row] = await getDb().select().from(appointments);
    expect(row!.startsAt).toEqual(new Date('2026-12-08T12:30:00Z'));
  });

  it('stops at the number of reschedules the doctor allows', async () => {
    await saveSchedulingSettings({ maxReschedules: 1 }, { type: 'system' });
    const { token: next } = await applyLinkAction(
      token,
      { action: 'reschedule', startsAt: new Date(tuesday14) },
      ctxAt(),
    );
    await expectCode(
      applyLinkAction(next, { action: 'reschedule', startsAt: new Date(tuesday10) }, ctxAt()),
      'reschedule_limit',
    );
    // Cancelling is still possible.
    await applyLinkAction(next, { action: 'cancel' }, ctxAt());
  });

  it('reschedules done by the team do not use up the patient allowance', async () => {
    await saveSchedulingSettings({ maxReschedules: 1 }, { type: 'system' });
    for (const startsAt of [tuesday10, tuesday14]) {
      await rescheduleAppointment(appointmentId, new Date(startsAt), {
        actor: { type: 'system' },
        now,
        config,
        events,
      });
    }
    const view = await getLinkView(token, ctxAt());
    expect(view.permissions).toMatchObject({ reschedule: null, reschedulesLeft: 1 });
  });

  it('refuses a time that is not offered, such as one next to another patient', async () => {
    await bookAppointment(
      request({ startsAt: tuesday14, name: 'Igor Exemplo', phone: '+55 00 90000-0102' }),
      ctxAt(),
    );
    for (const startsAt of [tuesday14, '2026-12-08T17:30:00Z', '2026-12-08T12:10:00Z']) {
      await expectCode(
        applyLinkAction(token, { action: 'reschedule', startsAt: new Date(startsAt) }, ctxAt()),
        'slot_unavailable',
      );
    }
    const [row] = await getDb()
      .select()
      .from(appointments)
      .where(eq(appointments.id, appointmentId));
    expect(row!.startsAt).toEqual(new Date(tuesday9));
  });
});

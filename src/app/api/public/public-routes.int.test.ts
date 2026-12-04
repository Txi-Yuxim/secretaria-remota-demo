import { randomUUID } from 'node:crypto';
import { count, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { publicPost } from '@/modules/booking/http';
import { freeSlotsByDay } from '@/modules/booking/service';
import { consents, patients } from '@/modules/patients/schema';
import { createPatient } from '@/modules/patients/service';
import { getProfessionalId } from '@/modules/scheduling/availability';
import { waitlistEntries, waitlistOffers } from '@/modules/waitlist/schema';
import { addToWaitlist, offerLinkPath } from '@/modules/waitlist/service';
import { appointments, serviceTypes } from '@/modules/scheduling/schema';
import { getConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { RATE_LIMITS } from '@/shared/rate-limit/policies';
import { rateLimits } from '@/shared/rate-limit/schema';
import { addDays, toLocalDate } from '@/shared/time/zoned';
import { POST as linkPost } from './appointment-links/route';
import { POST as bookingPost } from './bookings/route';
import { POST as offerPost } from './waitlist-offers/route';

/**
 * The public API routes called the way a browser (or an attacker) would: a plain Request in,
 * a Response out, with the real clock and the test environment's config.
 */

const APP = () => getConfig().appBaseUrl;
let ipCounter = 0;

function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  raw?: string,
): Request {
  return new Request(new URL(path, APP()), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: new URL(APP()).origin,
      'sec-fetch-site': 'same-origin',
      'x-forwarded-for': `203.0.113.${ipCounter}`,
      ...headers,
    },
    body: raw ?? JSON.stringify(body),
  });
}

async function counts() {
  const db = getDb();
  const [p] = await db.select({ n: count() }).from(patients);
  const [a] = await db.select({ n: count() }).from(appointments);
  const [c] = await db.select({ n: count() }).from(consents);
  const [r] = await db.select({ n: count() }).from(rateLimits);
  return { patients: p!.n, appointments: a!.n, consents: c!.n, rateLimits: r!.n };
}

let typeId: string;
let slots: Date[];

beforeEach(async () => {
  ipCounter += 1;
  await seedDemo(getDb(), { demoMode: true });
  const [type] = await getDb().select().from(serviceTypes);
  typeId = type!.id;
  // Real clock: free times in the next weeks (the seed opens Mon–Fri).
  const now = new Date();
  const from = addDays(toLocalDate(now), 7);
  const byDay = await freeSlotsByDay(
    { serviceType: type!, from, to: addDays(from, 13) },
    { now, config: getConfig() },
  );
  slots = [...byDay.values()].flat();
  expect(slots.length).toBeGreaterThan(3);
});

const booking = (over: Record<string, unknown> = {}) => ({
  serviceTypeId: typeId,
  startsAt: slots[0]!.toISOString(),
  name: 'Helena Exemplo',
  phone: '+55 00 90000-0101',
  email: 'helena@example.com',
  consent: true,
  website: '',
  ...over,
});

async function book(over: Record<string, unknown> = {}): Promise<string> {
  const response = await bookingPost(post('/api/public/bookings', booking(over)));
  expect(response.status).toBe(201);
  const body = (await response.json()) as { url: string };
  return body.url.match(/^\/consulta\/([^?]+)\?marcada=1$/)![1]!;
}

describe('POST /api/public/bookings', () => {
  it('books, answers only with the link to the appointment, never cached', async () => {
    const response = await bookingPost(post('/api/public/bookings', booking()));
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(['ok', 'url']);
    expect(body.url).toMatch(/^\/consulta\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\?marcada=1$/);
    expect(await counts()).toMatchObject({ patients: 1, appointments: 1, consents: 1 });
  });

  it.each([
    ['another site', { origin: 'https://evil.example.org', 'sec-fetch-site': 'cross-site' }],
    ['another site, without Sec-Fetch-Site', { origin: 'https://evil.example.org' }],
    [
      'a sibling subdomain',
      { origin: 'http://evil.localhost:3100', 'sec-fetch-site': 'same-site' },
    ],
    ['an opaque origin (sandboxed frame)', { origin: 'null' }],
    ['no Origin header', { origin: '' }],
  ])('refuses a request from %s before touching the database', async (_label, headers) => {
    const request = post('/api/public/bookings', booking(), headers);
    if (headers.origin === '') request.headers.delete('origin');
    const response = await bookingPost(request);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, error: 'forbidden_origin' });
    expect(await counts()).toEqual({ patients: 0, appointments: 0, consents: 0, rateLimits: 0 });
  });

  it('refuses a plain HTML form post (no JSON) and oversized bodies', async () => {
    const form = await bookingPost(
      post(
        '/api/public/bookings',
        null,
        { 'content-type': 'application/x-www-form-urlencoded' },
        'name=x',
      ),
    );
    expect(form.status).toBe(415);
    const big = await bookingPost(
      post('/api/public/bookings', booking({ name: 'x'.repeat(10_000) })),
    );
    expect(big.status).toBe(413);
    const broken = await bookingPost(post('/api/public/bookings', null, {}, '{not json'));
    expect(broken.status).toBe(400);
    expect(await counts()).toMatchObject({ patients: 0, appointments: 0 });
  });

  it('explains the demo rule next to the phone field', async () => {
    const response = await bookingPost(
      post('/api/public/bookings', booking({ phone: '(11) 91234-5678' })),
    );
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(body.fieldErrors.phone).toMatch(/Na demonstração só vale telefone fictício, com DDD 00/);
  });

  it('answers a taken time without any data of the patient who has it', async () => {
    await book();
    const response = await bookingPost(
      post('/api/public/bookings', booking({ name: 'Igor Exemplo', phone: '+55 00 90000-0102' })),
    );
    expect(response.status).toBe(409);
    const text = await response.text();
    expect(text).toContain('slot_unavailable');
    for (const personal of ['Helena', '0101', 'helena@example.com']) {
      expect(text).not.toContain(personal);
    }
  });

  it('limits bookings per IP, with Retry-After, without affecting other IPs', async () => {
    const limit = RATE_LIMITS.publicBooking.limit;
    for (let i = 0; i < limit; i++) {
      const r = await bookingPost(post('/api/public/bookings', booking({ consent: false })));
      expect(r.status).toBe(422);
    }
    const blocked = await bookingPost(post('/api/public/bookings', booking()));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await counts()).toMatchObject({ appointments: 0 });

    const other = await bookingPost(
      post('/api/public/bookings', booking(), { 'x-forwarded-for': '198.51.100.77' }),
    );
    expect(other.status).toBe(201);
  });
});

describe('per-phone limit over HTTP', () => {
  it('answers exactly like the per-IP limit, so it reveals nothing about the number', async () => {
    const { maxBookings } = getConfig().bookingPhoneLimit;
    // Every other offered time: an hour apart, so they never overlap nor break the gap.
    const apart = slots.filter((_, i) => i % 2 === 0);
    for (let i = 0; i < maxBookings; i++) {
      await book({ startsAt: apart[i]!.toISOString(), name: `Pessoa ${i} Exemplo` });
    }
    const byPhone = await bookingPost(
      post('/api/public/bookings', booking({ startsAt: apart[maxBookings]!.toISOString() })),
    );
    expect(byPhone.status).toBe(429);
    expect(Number(byPhone.headers.get('retry-after'))).toBeGreaterThan(0);
    const phoneBody = await byPhone.json();

    ipCounter += 1;
    for (let i = 0; i < RATE_LIMITS.publicBooking.limit; i++) {
      await bookingPost(post('/api/public/bookings', booking({ consent: false })));
    }
    const byIp = await bookingPost(post('/api/public/bookings', booking()));
    expect(byIp.status).toBe(429);
    expect(phoneBody).toEqual(await byIp.json());
  });
});

describe('POST /api/public/appointment-links', () => {
  it('confirms, reschedules (new link) and cancels through the link', async () => {
    const token = await book();

    const confirm = await linkPost(
      post('/api/public/appointment-links', { token, action: 'confirm' }),
    );
    expect(confirm.status).toBe(200);
    expect(await confirm.json()).toEqual({ ok: true, url: `/consulta/${token}?confirmada=1` });

    const reschedule = await linkPost(
      post('/api/public/appointment-links', {
        token,
        action: 'reschedule',
        startsAt: slots.at(-1)!.toISOString(),
      }),
    );
    expect(reschedule.status).toBe(200);
    const { url } = (await reschedule.json()) as { url: string };
    const next = url.match(/^\/consulta\/([^?]+)\?remarcada=1$/)![1]!;
    expect(next).not.toBe(token);

    const cancel = await linkPost(
      post('/api/public/appointment-links', { token: next, action: 'cancel' }),
    );
    expect(cancel.status).toBe(200);
    const [row] = await getDb().select().from(appointments);
    expect(row).toMatchObject({
      status: 'cancelled',
      startsAt: slots.at(-1),
      patientRescheduleCount: 1,
    });
  });

  it('refuses another origin even with a valid link', async () => {
    const token = await book();
    const response = await linkPost(
      post(
        '/api/public/appointment-links',
        { token, action: 'cancel' },
        { origin: 'https://evil.example.org', 'sec-fetch-site': 'cross-site' },
      ),
    );
    expect(response.status).toBe(403);
    const [row] = await getDb().select().from(appointments);
    expect(row!.status).toBe('scheduled');
  });

  it('refuses forged links and unknown actions', async () => {
    const token = await book();
    const forged = await linkPost(
      post('/api/public/appointment-links', { token: `${token.slice(0, -2)}xx`, action: 'cancel' }),
    );
    expect(forged.status).toBe(404);
    expect(await forged.json()).toMatchObject({ error: 'link_invalid' });
    const unknown = await linkPost(
      post('/api/public/appointment-links', { token, action: 'delete' }),
    );
    expect(unknown.status).toBe(422);
    const [row] = await getDb().select().from(appointments);
    expect(row!.status).toBe('scheduled');
  });

  it('refuses a time that is not offered', async () => {
    const token = await book();
    const response = await linkPost(
      post('/api/public/appointment-links', {
        token,
        action: 'reschedule',
        startsAt: new Date(slots[0]!.getTime() + 10 * 60_000).toISOString(),
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'slot_unavailable' });
  });
});

/** A pending waiting-list offer of the first free time, and the token of its link. */
async function makeOffer(): Promise<{ id: string; token: string }> {
  const config = getConfig();
  const now = new Date();
  const actor = { type: 'system' as const };
  const patient = await createPatient(
    {
      name: 'Ofélia Exemplo',
      phone: '+5500900000777',
      email: null,
      cpf: null,
      preferredChannel: 'whatsapp',
    },
    { actor, config },
  );
  const day = toLocalDate(slots[0]!);
  const entry = await addToWaitlist(
    { patientId: patient.id, serviceTypeId: typeId, from: day, to: day },
    { actor, now },
  );
  const [offer] = await getDb()
    .insert(waitlistOffers)
    .values({
      entryId: entry.id,
      professionalId: await getProfessionalId(getDb()),
      startsAt: slots[0]!,
      endsAt: new Date(slots[0]!.getTime() + 50 * 60_000),
      expiresAt: new Date(now.getTime() + 2 * 60 * 60_000),
      createdAt: now,
    })
    .returning();
  await getDb()
    .update(waitlistEntries)
    .set({ status: 'offered' })
    .where(eq(waitlistEntries.id, entry.id));
  const token = offerLinkPath(offer!, config.sessionSecret).replace('/lista-de-espera/', '');
  return { id: offer!.id, token };
}

async function offerStatus(id: string) {
  const [row] = await getDb()
    .select({ status: waitlistOffers.status })
    .from(waitlistOffers)
    .where(eq(waitlistOffers.id, id));
  return row!.status;
}

const OFFER_PATH = '/api/public/waitlist-offers';

describe('POST /api/public/waitlist-offers', () => {
  it('answers an offer from this site, never cached', async () => {
    const offer = await makeOffer();
    const response = await offerPost(post(OFFER_PATH, { token: offer.token, answer: 'decline' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      ok: true,
      url: `/lista-de-espera/${offer.token}?recusada=1`,
    });
    expect(await offerStatus(offer.id)).toBe('declined');
  });

  it.each<[string, Record<string, string>]>([
    ['another origin', { origin: 'https://evil.example.org', 'sec-fetch-site': 'cross-site' }],
    ['no origin', { origin: '' }],
    ['the browser saying it came from another site', { 'sec-fetch-site': 'cross-site' }],
  ])('refuses %s before touching the database', async (_label, headers) => {
    const offer = await makeOffer();
    const before = await counts();
    const request = post(OFFER_PATH, { token: offer.token, answer: 'accept' }, headers);
    if (headers.origin === '') request.headers.delete('origin');
    const response = await offerPost(request);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'forbidden_origin' });
    expect(await counts()).toEqual(before);
    expect(await offerStatus(offer.id)).toBe('pending');
  });

  it.each([
    ['no answer', { token: 'a.b' }],
    ['an unknown answer', { token: 'a.b', answer: 'maybe' }],
    ['a token that is not text', { token: 42, answer: 'accept' }],
    ['a token too long', { token: `${'a'.repeat(300)}.b`, answer: 'accept' }],
  ])('refuses %s (Zod) with the same short answer', async (_label, body) => {
    const response = await offerPost(post(OFFER_PATH, body));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      ok: false,
      error: 'invalid_input',
      message: expect.any(String),
    });
  });

  it('refuses a body that is not small JSON', async () => {
    const form = await offerPost(
      post(OFFER_PATH, null, { 'content-type': 'application/x-www-form-urlencoded' }, 'a=b'),
    );
    expect(form.status).toBe(415);
    const big = await offerPost(post(OFFER_PATH, { token: 'x'.repeat(5000), answer: 'accept' }));
    expect(big.status).toBe(413);
  });

  it('answers every invalid link exactly alike, and changes nothing', async () => {
    const offer = await makeOffer();
    const appointmentToken = await book();
    const config = getConfig();
    const unknownOffer = offerLinkPath(
      { id: randomUUID(), expiresAt: new Date(Date.now() + 60 * 60_000) },
      config.sessionSecret,
    ).replace('/lista-de-espera/', '');
    const invalid = {
      forged: `${offer.token.slice(0, -2)}xx`,
      'made for another use (appointment link)': appointmentToken,
      'signed, but for no offer': unknownOffer,
      garbage: 'not-a-token',
    };
    const answers = [];
    for (const token of Object.values(invalid)) {
      const response = await offerPost(post(OFFER_PATH, { token, answer: 'accept' }));
      answers.push({ status: response.status, body: await response.json() });
    }
    expect(answers[0]).toEqual({
      status: 404,
      body: { ok: false, error: 'link_invalid', message: expect.any(String) },
    });
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    expect(await offerStatus(offer.id)).toBe('pending');
    expect(await counts()).toMatchObject({ appointments: 1 });
  });

  it('limits answers per IP, with Retry-After, without affecting other IPs', async () => {
    const { limit } = RATE_LIMITS.publicLinkAction;
    let last: Response | undefined;
    for (let i = 0; i <= limit; i++) {
      last = await offerPost(post(OFFER_PATH, { token: 'not-a-token', answer: 'accept' }));
    }
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await last!.json()).toMatchObject({ error: 'rate_limited' });
    const other = await offerPost(
      post(
        OFFER_PATH,
        { token: 'not-a-token', answer: 'accept' },
        { 'x-forwarded-for': '198.51.100.77' },
      ),
    );
    expect(other.status).toBe(404);
  });
});

describe('a failure inside a public route', () => {
  it('logs only the class and code of the error, never the data in the query', async () => {
    const NAME = 'Paciente Sigiloso Exemplo';
    const TOKEN = 'eyJpIjoidGVzdGUifQ.dG9rZW4tZGUtdGVzdGUtc2lnaWxvc28';
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    let response: Response;
    try {
      response = await publicPost(post('/api/public/bookings', {}), 'publicBooking', async () => {
        await getDb().execute(sql`select ${NAME}::int as n, ${TOKEN}::text as t`);
        return new Response(null);
      });
    } finally {
      spy.mockRestore();
    }
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      ok: false,
      error: 'internal',
      message: 'Algo deu errado. Tente de novo em instantes.',
    });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      message: 'public request failed',
      error: { code: '22P02' },
    });
    expect(lines[0]).not.toContain(NAME);
    expect(lines[0]).not.toContain(TOKEN);
    expect(lines[0]).not.toMatch(/select|params/i);
  });
});

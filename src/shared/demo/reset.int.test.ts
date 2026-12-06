import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { auditLog } from '@/modules/audit/schema';
import { DEMO_USERS } from '@/modules/auth/demo-users';
import { sessions, users } from '@/modules/auth/schema';
import { createUser } from '@/modules/auth/service';
import { conversations } from '@/modules/chatbot/schema';
import { demoOutbox } from '@/modules/notifications/schema';
import { patients } from '@/modules/patients/schema';
import { settings } from '@/modules/settings/schema';
import { GET as resetGet, POST as resetPost } from '@/app/api/demo/reset/route';
import { getConfig, parseConfig, type AppConfig } from '../config/env';
import { getDb } from '../db/client';
import { logger } from '../logger';
import { rateLimits } from '../rate-limit/schema';
import { changeDemoClock, getDemoClockOffset } from './clock';
import { EXAMPLE_PATIENTS, seedExampleData } from './example-data';
import { DEMO_RESET_MIN_INTERVAL_MS, resetDemo } from './reset';
import { handleDemoReset } from './reset-http';
import { seedDemo } from './seed';

const RESET_SECRET = 'reset-secret-for-tests-'.padEnd(40, 'z');
const CRON_SECRET = 'cron-secret-for-tests-'.padEnd(40, 'z');
const real = new Date();

function configWith(env: Record<string, string>): AppConfig {
  return parseConfig({ ...process.env, ...env });
}
const demo = () =>
  configWith({ DEMO_RESET_SECRET: RESET_SECRET, CRON_SECRET, JOBS_DRIVER: 'http' });

let ip = 0;
function request(headers: Record<string, string> = {}, method = 'GET'): Request {
  ip++;
  return new Request('http://localhost:3100/api/demo/reset', {
    method,
    headers: { 'x-forwarded-for': `203.0.113.${ip}`, ...headers },
  });
}

async function seeded() {
  await seedDemo(getDb(), getConfig());
  await seedExampleData(getDb(), getConfig(), real);
}

describe('resetDemo', () => {
  it('refuses to run outside demo mode and changes nothing', async () => {
    await seeded();
    const config = { ...getConfig(), demoMode: false };
    await expect(resetDemo(config, real)).rejects.toThrow(/DEMO_MODE=true/);
    expect(await getDb().select().from(patients)).toHaveLength(EXAMPLE_PATIENTS.length);
  });

  it("erases the visitors' changes and the simulated clock, and writes the seed again", async () => {
    await seeded();
    const [owner] = await getDb()
      .select()
      .from(users)
      .where(eq(users.email, DEMO_USERS.owner.email));
    await getDb().insert(patients).values({ name: 'Paciente Teste', phone: '+5500900009999' });
    await getDb().insert(conversations).values({ phone: '+5500900009998', lastMessageAt: real });
    await changeDemoClock({ step: '1d' }, getConfig(), real);
    expect(await getDemoClockOffset()).toBeGreaterThan(0);
    // Kept: sessions (whoever pressed the button stays signed in) and request-limit counters.
    await getDb()
      .insert(sessions)
      .values({
        id: 'sessao-teste',
        userId: owner!.id,
        expiresAt: new Date(real.getTime() + 3_600_000),
      });
    await getDb().insert(rateLimits).values({ key: 'ip:teste:abc', windowStart: real, count: 3 });

    expect(await resetDemo(getConfig(), real)).toEqual({ ok: true });

    const names = (await getDb().select().from(patients)).map((p) => p.name).sort();
    expect(names).toEqual(EXAMPLE_PATIENTS.map((p) => p.name).sort());
    expect(await getDemoClockOffset()).toBe(0);
    const phones = (await getDb().select().from(conversations)).map((c) => c.phone);
    expect(phones).not.toContain('+5500900009998');
    const userRows = await getDb().select().from(users);
    expect(userRows.map((u) => u.email).sort()).toEqual(
      Object.values(DEMO_USERS)
        .map((u) => u.email)
        .sort(),
    );
    expect(userRows.find((u) => u.role === 'owner')!.id).toBe(owner!.id);
    expect(
      await getDb().select().from(sessions).where(eq(sessions.id, 'sessao-teste')),
    ).toHaveLength(1);
    expect(
      await getDb().select().from(rateLimits).where(eq(rateLimits.key, 'ip:teste:abc')),
    ).toHaveLength(1);
    expect((await getDb().select().from(auditLog)).map((a) => a.action)).toContain('demo.reset');
  });

  it('refuses a database with a user who is not fictitious: nothing is erased, the error is logged', async () => {
    // No path of the app creates users: such a user means this is not a demo database.
    await seeded();
    const stranger = await createUser({
      email: 'outra@example.com',
      name: 'Pessoa Teste',
      role: 'staff',
      password: 'uma-senha-de-teste-longa',
    });
    await getDb().insert(patients).values({ name: 'Paciente Teste', phone: '+5500900009999' });
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      expect(await resetDemo(getConfig(), real)).toEqual({
        ok: false,
        reason: 'not_demo_database',
      });
      expect(error).toHaveBeenCalledWith('demo reset refused: not a demo database', {
        reason: 'non_demo_users',
      });
    } finally {
      error.mockRestore();
    }
    const userRows = await getDb().select().from(users);
    expect(userRows.find((u) => u.id === stranger.id)).toMatchObject({
      email: 'outra@example.com',
      name: 'Pessoa Teste',
    });
    expect(userRows).toHaveLength(3);
    expect(await getDb().select().from(patients)).toHaveLength(EXAMPLE_PATIENTS.length + 1);
    expect(
      await getDb().select().from(settings).where(eq(settings.key, 'demo_reset')),
    ).toHaveLength(0);
  });

  it('allows one reset a minute for everyone', async () => {
    await seeded();
    expect(await resetDemo(getConfig(), real)).toEqual({ ok: true });
    const soon = new Date(real.getTime() + 20_000);
    expect(await resetDemo(getConfig(), soon)).toEqual({
      ok: false,
      reason: 'too_soon',
      retryAfterSeconds: 40,
    });
    const later = new Date(real.getTime() + DEMO_RESET_MIN_INTERVAL_MS);
    expect(await resetDemo(getConfig(), later)).toEqual({ ok: true });
  });

  it('empties the demo outbox', async () => {
    await seeded();
    await getDb().insert(demoOutbox).values({
      idempotencyKey: 'k',
      channel: 'whatsapp',
      recipient: '+5500900000101',
      body: 'Mensagem de teste',
      templateKey: 'teste',
      createdAt: real,
    });
    await resetDemo(getConfig(), real);
    expect(await getDb().select().from(demoOutbox)).toEqual([]);
    expect(
      await getDb().select().from(settings).where(eq(settings.key, 'demo_reset')),
    ).toHaveLength(1);
  });
});

describe('/api/demo/reset', () => {
  it('resets with DEMO_RESET_SECRET or with CRON_SECRET (the Vercel daily cron), GET or POST', async () => {
    await seeded();
    const first = await handleDemoReset(
      request({ authorization: `Bearer ${RESET_SECRET}` }),
      demo(),
    );
    expect(first.status).toBe(200);
    await getDb().delete(settings).where(eq(settings.key, 'demo_reset'));
    const second = await handleDemoReset(
      request({ authorization: `Bearer ${CRON_SECRET}` }, 'POST'),
      demo(),
    );
    expect(second.status).toBe(200);
    // Too soon after the last one: refused without erasing anything.
    const third = await handleDemoReset(
      request({ authorization: `Bearer ${RESET_SECRET}` }),
      demo(),
    );
    expect(third.status).toBe(429);
    expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('refuses a missing or wrong secret without erasing anything', async () => {
    await seeded();
    await getDb().insert(patients).values({ name: 'Paciente Teste', phone: '+5500900009999' });
    for (const headers of [
      {},
      { authorization: 'Bearer errado' },
      { authorization: RESET_SECRET },
    ] as Record<string, string>[]) {
      expect((await handleDemoReset(request(headers), demo())).status).toBe(401);
    }
    // Without any secret configured, nothing opens it.
    const bare = configWith({ DEMO_RESET_SECRET: '', CRON_SECRET: '', JOBS_DRIVER: 'worker' });
    expect((await handleDemoReset(request({ authorization: 'Bearer ' }), bare)).status).toBe(401);
    expect(await getDb().select().from(patients)).toHaveLength(EXAMPLE_PATIENTS.length + 1);
  });

  it('answers 409 on a database that is not a demo database, erasing nothing', async () => {
    await seeded();
    await createUser({ email: 'real@example.org', name: 'R', role: 'owner', password: 'x' });
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      const response = await handleDemoReset(
        request({ authorization: `Bearer ${RESET_SECRET}` }),
        demo(),
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ ok: false, error: 'not_demo_database' });
    } finally {
      error.mockRestore();
    }
    expect(await getDb().select().from(users)).toHaveLength(3);
  });

  it('does not exist outside the demo', async () => {
    const production = { ...demo(), demoMode: false };
    const response = await handleDemoReset(
      request({ authorization: `Bearer ${RESET_SECRET}` }),
      production,
    );
    expect(response.status).toBe(404);
  });

  it('limits calls per IP', async () => {
    const fixed = { 'x-forwarded-for': '203.0.113.250' };
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const response = await handleDemoReset(
        new Request('http://localhost/api/demo/reset', { headers: fixed }),
        demo(),
      );
      statuses.push(response.status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('is wired to GET and POST', () => {
    expect(typeof resetGet).toBe('function');
    expect(typeof resetPost).toBe('function');
  });
});

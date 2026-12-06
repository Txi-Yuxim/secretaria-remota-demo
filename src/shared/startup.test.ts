import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ConfigError, parseConfig } from './config/env';
import { runStartupChecks, startupProblems } from './startup';

const strong = {
  SESSION_SECRET: randomBytes(32).toString('base64'),
  RATE_LIMIT_SECRET: randomBytes(32).toString('base64'),
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
};
const base = {
  DATABASE_URL: 'postgres://localhost/app',
  APP_BASE_URL: 'https://app.example.com',
  ...strong,
};

const demo = parseConfig({ ...base, DEMO_MODE: 'true', MESSAGING_PROVIDER: 'demo' });
const production = parseConfig({ ...base, DEMO_MODE: 'false', MESSAGING_PROVIDER: 'email' });

describe('startupProblems', () => {
  it('accepts a demo config with strong secrets, even without 2FA', () => {
    expect(startupProblems(demo, { twoFactorAvailable: false })).toEqual([]);
  });

  it('accepts a production config with 2FA and a real provider', () => {
    expect(startupProblems(production, { twoFactorAvailable: true })).toEqual([]);
  });

  it('refuses production without 2FA', () => {
    expect(startupProblems(production, { twoFactorAvailable: false })).toEqual([
      expect.stringContaining('2FA'),
    ]);
  });

  it('refuses production with the demo messaging provider', () => {
    const config = { ...production, messagingProvider: 'demo' as const };
    expect(startupProblems(config, { twoFactorAvailable: true })).toEqual([
      expect.stringContaining('MESSAGING_PROVIDER'),
    ]);
  });

  it.each(['', 'change-me', 'short'])('refuses SESSION_SECRET=%j', (value) => {
    const config = { ...production, sessionSecret: value };
    expect(startupProblems(config, { twoFactorAvailable: true })).toEqual([
      expect.stringContaining('SESSION_SECRET'),
    ]);
  });

  it.each(['', 'change-me', randomBytes(16).toString('base64')])(
    'refuses ENCRYPTION_KEY=%j',
    (value) => {
      const config = { ...production, encryptionKey: value };
      expect(startupProblems(config, { twoFactorAvailable: true })).toEqual([
        expect.stringContaining('ENCRYPTION_KEY'),
      ]);
    },
  );

  it.each(['', 'change-me', 'short'])('refuses RATE_LIMIT_SECRET=%j', (value) => {
    const config = { ...production, rateLimitSecret: value };
    expect(startupProblems(config, { twoFactorAvailable: true })).toEqual([
      expect.stringContaining('RATE_LIMIT_SECRET'),
    ]);
  });

  it('accepts valid previous encryption keys and refuses invalid ones', () => {
    const previous = [randomBytes(32).toString('base64')];
    const ok = { ...production, encryptionPreviousKeys: previous };
    expect(startupProblems(ok, { twoFactorAvailable: true })).toEqual([]);
    const bad = { ...production, encryptionPreviousKeys: [...previous, 'curta'] };
    expect(startupProblems(bad, { twoFactorAvailable: true })).toEqual([
      expect.stringContaining('ENCRYPTION_PREVIOUS_KEYS'),
    ]);
  });

  // The demo is public too: /api/jobs/run and /api/demo/reset are reachable by anyone.
  it.each(['true', 'false'])(
    'with DEMO_MODE=%s, refuses a short or example CRON_SECRET, and accepts a strong one',
    (DEMO_MODE) => {
      const demoMode = DEMO_MODE === 'true';
      const withCron = (CRON_SECRET: string, JOBS_DRIVER = 'http') =>
        parseConfig({
          ...base,
          DEMO_MODE,
          MESSAGING_PROVIDER: demoMode ? 'demo' : 'email',
          JOBS_DRIVER,
          CRON_SECRET,
        });
      const options = { twoFactorAvailable: true };
      for (const weak of ['x', 'change-me', 'a'.repeat(31)]) {
        expect(startupProblems(withCron(weak), options)).toEqual([
          expect.stringContaining('CRON_SECRET'),
        ]);
        // Set but unused (worker driver): still refused, it would open the endpoint if switched.
        expect(startupProblems(withCron(weak, 'worker'), options)).toEqual([
          expect.stringContaining('CRON_SECRET'),
        ]);
      }
      const strongCron = randomBytes(32).toString('base64');
      expect(startupProblems(withCron(strongCron), options)).toEqual([]);
    },
  );

  it.each(['true', 'false'])(
    'with DEMO_MODE=%s, refuses a short or example DEMO_RESET_SECRET, and accepts a strong one',
    (DEMO_MODE) => {
      const withReset = (DEMO_RESET_SECRET: string) =>
        parseConfig({
          ...base,
          DEMO_MODE,
          MESSAGING_PROVIDER: DEMO_MODE === 'true' ? 'demo' : 'email',
          DEMO_RESET_SECRET,
        });
      const options = { twoFactorAvailable: true };
      for (const weak of ['x', 'troque-me', 'b'.repeat(31)]) {
        expect(startupProblems(withReset(weak), options)).toEqual([
          expect.stringContaining('DEMO_RESET_SECRET'),
        ]);
      }
      expect(startupProblems(withReset(randomBytes(32).toString('base64')), options)).toEqual([]);
    },
  );

  it('refuses a RATE_LIMIT_SECRET equal to SESSION_SECRET', () => {
    const config = { ...production, rateLimitSecret: production.sessionSecret };
    expect(startupProblems(config, { twoFactorAvailable: true })).toEqual([
      expect.stringContaining('diferente de SESSION_SECRET'),
    ]);
  });

  it('also refuses empty secrets in demo mode', () => {
    const config = { ...demo, sessionSecret: '', rateLimitSecret: '', encryptionKey: '' };
    expect(startupProblems(config, { twoFactorAvailable: false })).toHaveLength(3);
  });
});

describe('runStartupChecks (instrumentation.ts)', () => {
  const deps = (check: () => Promise<unknown>) => ({
    check,
    exit: vi.fn<(code: number) => void>(),
    log: vi.fn<(line: string) => void>(),
  });

  it('ends the process with an error when a check fails: Next.js alone would keep it up', async () => {
    const d = deps(async () => {
      throw new ConfigError(['Com DEMO_MODE=false o 2FA é obrigatório.']);
    });
    await runStartupChecks(d);
    expect(d.exit).toHaveBeenCalledWith(1);
    expect(d.log.mock.calls.join(' | ')).toContain('Com DEMO_MODE=false o 2FA é obrigatório.');
  });

  it('prints only the class and code of any other error, never its message', async () => {
    const d = deps(async () => {
      throw Object.assign(new Error('connect failed for postgres://user:segredo@db'), {
        code: 'ECONNREFUSED',
      });
    });
    await runStartupChecks(d);
    expect(d.exit).toHaveBeenCalledWith(1);
    const printed = d.log.mock.calls.join(' | ');
    expect(printed).toContain('Error (ECONNREFUSED)');
    expect(printed).not.toContain('segredo');
  });

  it('lets a safe config start', async () => {
    const d = deps(async () => ({}));
    await runStartupChecks(d);
    expect(d.exit).not.toHaveBeenCalled();
    expect(d.log).not.toHaveBeenCalled();
  });
});

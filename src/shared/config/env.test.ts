import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigError, demoModeFromEnv, parseConfig } from './env';

const base = {
  DATABASE_URL: 'postgres://localhost/secretaria_test',
  APP_BASE_URL: 'http://localhost:3000',
  MESSAGING_PROVIDER: 'demo',
  DEMO_MODE: 'true',
};

function problemsOf(env: Record<string, string | undefined>): string[] {
  try {
    parseConfig(env);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
}

describe('parseConfig', () => {
  it('parses a minimal demo config with safe defaults', () => {
    const config = parseConfig(base);
    expect(config.demoMode).toBe(true);
    expect(config.calendarProvider).toBe('internal');
    expect(config.meetingLinkProvider).toBe('none');
    expect(config.jobsDriver).toBe('worker');
    expect(config.devAllowedRecipients).toEqual([]);
  });

  it('defaults DEMO_MODE to false and treats empty values as unset', () => {
    const config = parseConfig({ ...base, DEMO_MODE: '', MESSAGING_PROVIDER: 'email' });
    expect(config.demoMode).toBe(false);
  });

  it('accepts DEMO_MODE=false', () => {
    expect(parseConfig({ ...base, DEMO_MODE: 'false', MESSAGING_PROVIDER: 'email' }).demoMode).toBe(
      false,
    );
  });

  it.each(['yes', 'on', '1', '0', 'TRUE', 'True', ' true', 'false '])(
    'refuses DEMO_MODE=%j instead of guessing',
    (value) => {
      expect(problemsOf({ ...base, DEMO_MODE: value })).toEqual([
        expect.stringContaining('DEMO_MODE precisa ser "true" ou "false"'),
      ]);
    },
  );

  it('requires the demo messaging provider in demo mode', () => {
    expect(problemsOf({ ...base, MESSAGING_PROVIDER: 'whatsapp-cloud' })).toEqual([
      expect.stringContaining('MESSAGING_PROVIDER precisa ser "demo"'),
    ]);
  });

  it('forbids Google in demo mode, whichever variable turns it on', () => {
    expect(problemsOf({ ...base, GOOGLE_CALENDAR_ENABLED: 'true' })).toHaveLength(1);
    expect(problemsOf({ ...base, CALENDAR_PROVIDER: 'google' })).toHaveLength(1);
    expect(problemsOf({ ...base, MEETING_LINK_PROVIDER: 'google-meet' })).toHaveLength(1);
  });

  it('treats CALENDAR_PROVIDER=google and GOOGLE_CALENDAR_ENABLED=true as the same', () => {
    const outside = { ...base, DEMO_MODE: 'false', MESSAGING_PROVIDER: 'email' };
    expect(parseConfig({ ...outside, GOOGLE_CALENDAR_ENABLED: 'true' }).calendarProvider).toBe(
      'google',
    );
    expect(parseConfig({ ...outside, CALENDAR_PROVIDER: 'google' }).calendarProvider).toBe(
      'google',
    );
  });

  it('requires STATIC_MEETING_URL for the static meeting provider', () => {
    expect(problemsOf({ ...base, MEETING_LINK_PROVIDER: 'static' })).toHaveLength(1);
  });

  it('requires CRON_SECRET for the http jobs driver', () => {
    expect(problemsOf({ ...base, JOBS_DRIVER: 'http' })).toEqual([
      expect.stringContaining('CRON_SECRET'),
    ]);
  });

  it('reports missing required variables', () => {
    expect(problemsOf({}).join('\n')).toMatch(
      /DATABASE_URL[\s\S]*APP_BASE_URL[\s\S]*MESSAGING_PROVIDER/,
    );
  });

  it('reports an invalid DEMO_MODE together with the other problems', () => {
    expect(problemsOf({ DEMO_MODE: 'yes' }).join('\n')).toMatch(/DEMO_MODE[\s\S]*DATABASE_URL/);
  });

  it('splits DEV_ALLOWED_RECIPIENTS', () => {
    const config = parseConfig({
      ...base,
      DEV_ALLOWED_RECIPIENTS: ' +5500900000001, a@example.com ,',
    });
    expect(config.devAllowedRecipients).toEqual(['+5500900000001', 'a@example.com']);
  });

  it('keeps the recipient allowlist on unless MESSAGING_ALLOWLIST_ENABLED is "false"', () => {
    expect(parseConfig(base).messagingAllowlistEnabled).toBe(true);
    expect(parseConfig({ ...base, NODE_ENV: 'production' }).messagingAllowlistEnabled).toBe(true);
    expect(
      parseConfig({ ...base, MESSAGING_ALLOWLIST_ENABLED: 'false' }).messagingAllowlistEnabled,
    ).toBe(false);
    expect(problemsOf({ ...base, MESSAGING_ALLOWLIST_ENABLED: 'talvez' }).join()).toMatch(
      /MESSAGING_ALLOWLIST_ENABLED/,
    );
  });

  it.each(['0', 'off', 'no', 'n', '1', 'on', 'yes', 'False', 'TRUE', ' false'])(
    'refuses to start with MESSAGING_ALLOWLIST_ENABLED=%j: only "true" or "false"',
    (value) => {
      expect(problemsOf({ ...base, MESSAGING_ALLOWLIST_ENABLED: value }).join()).toMatch(
        /MESSAGING_ALLOWLIST_ENABLED/,
      );
    },
  );

  it('reads MESSAGING_ALLOWLIST_ENABLED=true as on', () => {
    expect(
      parseConfig({ ...base, MESSAGING_ALLOWLIST_ENABLED: 'true' }).messagingAllowlistEnabled,
    ).toBe(true);
  });
});

describe('demoModeFromEnv (banner, noindex)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('follows the same rule as parseConfig', () => {
    vi.stubEnv('DEMO_MODE', 'true');
    expect(demoModeFromEnv()).toBe(true);
    vi.stubEnv('DEMO_MODE', 'false');
    expect(demoModeFromEnv()).toBe(false);
    vi.stubEnv('DEMO_MODE', 'on');
    expect(() => demoModeFromEnv()).toThrow(ConfigError);
  });
});

describe('booking phone limit config', () => {
  it('defaults to 3 online bookings per phone per day', () => {
    expect(parseConfig(base).bookingPhoneLimit).toEqual({ maxBookings: 3, windowSeconds: 86400 });
  });

  it('reads other values from the environment (e.g. looser for the demo)', () => {
    const config = parseConfig({
      ...base,
      BOOKING_MAX_PER_PHONE: '20',
      BOOKING_PHONE_WINDOW_SECONDS: '3600',
    });
    expect(config.bookingPhoneLimit).toEqual({ maxBookings: 20, windowSeconds: 3600 });
  });

  it.each([
    ['BOOKING_MAX_PER_PHONE', '0'],
    ['BOOKING_MAX_PER_PHONE', 'abc'],
    ['BOOKING_PHONE_WINDOW_SECONDS', '1.5'],
  ])('refuses %s=%j', (name, value) => {
    expect(problemsOf({ ...base, [name]: value })).toEqual([expect.stringContaining(name)]);
  });
});

describe('panel page limit config', () => {
  it('defaults to 300 panel page views per IP every 5 minutes', () => {
    expect(parseConfig(base).panelPageLimit).toEqual({ maxPerIp: 300, windowSeconds: 300 });
  });

  it('reads other values from the environment', () => {
    const config = parseConfig({
      ...base,
      PANEL_PAGE_MAX_PER_IP: '60',
      PANEL_PAGE_WINDOW_SECONDS: '120',
    });
    expect(config.panelPageLimit).toEqual({ maxPerIp: 60, windowSeconds: 120 });
  });

  it.each([
    ['PANEL_PAGE_MAX_PER_IP', '0'],
    ['PANEL_PAGE_WINDOW_SECONDS', 'abc'],
  ])('refuses %s=%j', (name, value) => {
    expect(problemsOf({ ...base, [name]: value })).toEqual([expect.stringContaining(name)]);
  });
});

describe('login limits config', () => {
  it('has safe defaults', () => {
    expect(parseConfig(base).loginLimits).toEqual({
      windowSeconds: 900,
      maxAttemptsPerIp: 30,
      maxFailuresPerEmailIp: 5,
      slowdownAfterFailuresPerEmail: 10,
      maxSlowdownMs: 5000,
    });
  });

  it('reads looser values from the environment (e.g. for the demo)', () => {
    const config = parseConfig({
      ...base,
      LOGIN_MAX_ATTEMPTS_PER_IP: '120',
      LOGIN_MAX_FAILURES_PER_EMAIL_IP: '20',
    });
    expect(config.loginLimits).toMatchObject({ maxAttemptsPerIp: 120, maxFailuresPerEmailIp: 20 });
  });

  it.each([
    ['LOGIN_MAX_ATTEMPTS_PER_IP', '0'],
    ['LOGIN_MAX_FAILURES_PER_EMAIL_IP', 'abc'],
    ['LOGIN_WINDOW_SECONDS', '1.5'],
    ['LOGIN_MAX_SLOWDOWN_MS', '60000'],
  ])('refuses %s=%j', (name, value) => {
    expect(problemsOf({ ...base, [name]: value })).toEqual([expect.stringContaining(name)]);
  });
});

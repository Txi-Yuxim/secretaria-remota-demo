import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from './env';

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

  it('splits DEV_ALLOWED_RECIPIENTS', () => {
    const config = parseConfig({
      ...base,
      DEV_ALLOWED_RECIPIENTS: ' +5500900000001, a@example.com ,',
    });
    expect(config.devAllowedRecipients).toEqual(['+5500900000001', 'a@example.com']);
  });
});

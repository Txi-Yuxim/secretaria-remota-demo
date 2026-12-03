import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseConfig } from './config/env';
import { startupProblems } from './startup';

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

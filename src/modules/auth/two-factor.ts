import type { AppConfig } from '@/shared/config/env';

/**
 * TOTP enrollment and verification are part of M0 (production).
 * While this returns false, the app refuses to start with DEMO_MODE=false (see shared/startup.ts).
 */
export function isTwoFactorAvailable(): boolean {
  return false;
}

/** 2FA is mandatory for panel users; it is switched off only in demo mode. */
export function isTwoFactorRequired(config: Pick<AppConfig, 'demoMode'>): boolean {
  return !config.demoMode;
}

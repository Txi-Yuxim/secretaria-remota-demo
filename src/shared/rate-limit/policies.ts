import type { AppConfig } from '../config/env';
import { getDb } from '../db/client';
import type { DbOrTx } from '../db/types';
import {
  consumeRateLimit,
  rateLimitKey,
  type RateLimitResult,
  type RateLimitRule,
} from './rate-limit';

/**
 * Per-IP limits for everything reachable without an account (and for the panel, which the demo
 * opens to anyone through the quick login). Same values in every mode. Counters live in the
 * `rate_limits` table, keyed by an HMAC of the IP (never the IP itself).
 */
export const RATE_LIMITS = {
  /** Public pages (booking page, appointment link pages). */
  publicPage: { limit: 300, windowSeconds: 5 * 60 },
  /** New online bookings. */
  publicBooking: { limit: 20, windowSeconds: 60 * 60 },
  /** Confirm, reschedule or cancel through an appointment link. */
  publicLinkAction: { limit: 60, windowSeconds: 15 * 60 },
  /** Any panel server action. Per IP, not per user: in the demo everyone shares two users. */
  panelAction: { limit: 120, windowSeconds: 60 },
  /** The demo's "Avançar o tempo" and "Voltar ao horário real" buttons. */
  demoClock: { limit: 10, windowSeconds: 10 * 60 },
  /** "Restaurar demonstração" and /api/demo/reset (also one reset a minute for everyone). */
  demoReset: { limit: 5, windowSeconds: 60 * 60 },
  /** Messages typed in the demo's WhatsApp simulator. */
  demoChatSend: { limit: 40, windowSeconds: 5 * 60 },
  /** The simulator asking for new messages (it polls every few seconds). */
  demoChatRead: { limit: 150, windowSeconds: 5 * 60 },
  /** Calls to /api/jobs/run (also protected by CRON_SECRET). */
  jobsRun: { limit: 30, windowSeconds: 60 },
} as const satisfies Record<string, RateLimitRule>;

/**
 * The longest window any limit uses, in seconds: a counter whose window started longer ago than
 * this is closed and can be deleted (maintenance job).
 */
export function longestRateLimitWindowSeconds(
  config: Pick<AppConfig, 'loginLimits' | 'bookingPhoneLimit' | 'panelPageLimit'>,
): number {
  return Math.max(
    ...Object.values(RATE_LIMITS).map((rule) => rule.windowSeconds),
    config.loginLimits.windowSeconds,
    config.bookingPhoneLimit.windowSeconds,
    config.panelPageLimit.windowSeconds,
  );
}

export type RateLimitScope = keyof typeof RATE_LIMITS;

/**
 * Panel page views (GET), per IP. Configurable (`PANEL_PAGE_*`), unlike the fixed limits above,
 * because how many views a busy practice needs is only known in use. Its own key scope.
 */
export async function hitPanelPageLimit(
  ip: string,
  now: Date,
  config: Pick<AppConfig, 'rateLimitSecret' | 'panelPageLimit'>,
  db: DbOrTx = getDb(),
): Promise<RateLimitResult> {
  const key = rateLimitKey('ip:panelPage', ip, config.rateLimitSecret);
  const { maxPerIp, windowSeconds } = config.panelPageLimit;
  return consumeRateLimit(key, { limit: maxPerIp, windowSeconds }, now, db);
}

/** Counts one request of `scope` from `ip` and says whether it is allowed. */
export async function hitRateLimit(
  scope: RateLimitScope,
  ip: string,
  now: Date,
  config: Pick<AppConfig, 'rateLimitSecret'>,
  db: DbOrTx = getDb(),
): Promise<RateLimitResult> {
  const key = rateLimitKey(`ip:${scope}`, ip, config.rateLimitSecret);
  return consumeRateLimit(key, RATE_LIMITS[scope], now, db);
}

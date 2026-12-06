import { z } from 'zod';

export const MESSAGING_PROVIDERS = [
  'demo',
  'email',
  'whatsapp-cloud',
  'whatsapp-manual-link',
] as const;
export const CALENDAR_PROVIDERS = ['internal', 'google'] as const;
export const MEETING_LINK_PROVIDERS = ['static', 'google-meet', 'none'] as const;
export const JOBS_DRIVERS = ['worker', 'http'] as const;

export type MessagingProviderName = (typeof MESSAGING_PROVIDERS)[number];

/** Providers that take patients' WhatsApp messages: the emergency answer must exist first. */
const WHATSAPP_PROVIDERS: ReadonlySet<MessagingProviderName> = new Set([
  'whatsapp-cloud',
  'whatsapp-manual-link',
]);

/** Whether the provider takes patients' WhatsApp messages (CLAUDE.md, rule 4 and section 15). */
export function takesWhatsAppMessages(provider: MessagingProviderName): boolean {
  return WHATSAPP_PROVIDERS.has(provider);
}
export type CalendarProviderName = (typeof CALENDAR_PROVIDERS)[number];
export type MeetingLinkProviderName = (typeof MEETING_LINK_PROVIDERS)[number];

const flag = z.stringbool().default(false);
const count = (fallback: number) => z.coerce.number().int().min(1).default(fallback);

/** Login protection. Same code in every mode; the demo may use looser values. */
export interface LoginLimits {
  windowSeconds: number;
  /** Every attempt from one IP, any e-mail. Over it: blocked until the window ends. */
  maxAttemptsPerIp: number;
  /** Failed attempts for one e-mail from one IP. Over it: blocked until the window ends. */
  maxFailuresPerEmailIp: number;
  /** Failed attempts for one e-mail from any IP. Over it: each attempt waits longer; never blocked. */
  slowdownAfterFailuresPerEmail: number;
  /** Ceiling for that wait. Keep it well below the platform's request timeout. */
  maxSlowdownMs: number;
}

/** Panel page views per IP (the demo opens the panel to anyone through the quick login). */
export interface PanelPageLimit {
  maxPerIp: number;
  windowSeconds: number;
}

/** Online bookings per phone number, on top of the per-IP limit. */
export interface BookingPhoneLimit {
  /** Successful online bookings one phone may make inside the window. */
  maxBookings: number;
  windowSeconds: number;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),
  APP_BASE_URL: z.url(),
  SESSION_SECRET: z.string().default(''),
  ENCRYPTION_KEY: z.string().default(''),
  ENCRYPTION_PREVIOUS_KEYS: z.string().optional(),
  RATE_LIMIT_SECRET: z.string().default(''),
  MESSAGING_PROVIDER: z.enum(MESSAGING_PROVIDERS),
  CALENDAR_PROVIDER: z.enum(CALENDAR_PROVIDERS).default('internal'),
  GOOGLE_CALENDAR_ENABLED: flag,
  MEETING_LINK_PROVIDER: z.enum(MEETING_LINK_PROVIDERS).default('none'),
  STATIC_MEETING_URL: z.url().optional(),
  JOBS_DRIVER: z.enum(JOBS_DRIVERS).default('worker'),
  CRON_SECRET: z.string().optional(),
  DEMO_RESET_SECRET: z.string().optional(),
  DEV_ALLOWED_RECIPIENTS: z.string().optional(),
  // On unless explicitly "false": only "true" or "false", so a missing value keeps it on and
  // any other value ("0", "off", "no") refuses to start instead of opening the gate.
  MESSAGING_ALLOWLIST_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  LOGIN_WINDOW_SECONDS: count(15 * 60),
  LOGIN_MAX_ATTEMPTS_PER_IP: count(30),
  LOGIN_MAX_FAILURES_PER_EMAIL_IP: count(5),
  LOGIN_SLOWDOWN_AFTER_FAILURES_PER_EMAIL: count(10),
  LOGIN_MAX_SLOWDOWN_MS: z.coerce.number().int().min(0).max(8000).default(5000),
  BOOKING_MAX_PER_PHONE: count(3),
  BOOKING_PHONE_WINDOW_SECONDS: count(24 * 60 * 60),
  PANEL_PAGE_MAX_PER_IP: count(300),
  PANEL_PAGE_WINDOW_SECONDS: count(5 * 60),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  databaseUrl: string;
  appBaseUrl: string;
  sessionSecret: string;
  encryptionKey: string;
  /** Old keys, only to read values encrypted before a key change. */
  encryptionPreviousKeys: string[];
  /** HMAC key for rate-limit counters. Separate from SESSION_SECRET on purpose. */
  rateLimitSecret: string;
  demoMode: boolean;
  messagingProvider: MessagingProviderName;
  calendarProvider: CalendarProviderName;
  meetingLinkProvider: MeetingLinkProviderName;
  staticMeetingUrl: string | undefined;
  jobsDriver: (typeof JOBS_DRIVERS)[number];
  cronSecret: string | undefined;
  demoResetSecret: string | undefined;
  devAllowedRecipients: string[];
  /**
   * Real providers may only reach DEV_ALLOWED_RECIPIENTS (CLAUDE.md rule 7). Explicit setting,
   * on by default; production turns it off with MESSAGING_ALLOWLIST_ENABLED=false.
   */
  messagingAllowlistEnabled: boolean;
  loginLimits: LoginLimits;
  bookingPhoneLimit: BookingPhoneLimit;
  panelPageLimit: PanelPageLimit;
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Configuração inválida:\n- ${problems.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

/** Empty strings in env files mean "not set". */
function withoutEmptyValues(env: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
}

/**
 * Parses and cross-checks the environment. Throws ConfigError listing every problem.
 * Rules that only apply to production live in `startup.ts`.
 */
export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const problems: string[] = [];
  let demoMode = false;
  try {
    demoMode = parseDemoMode(env.DEMO_MODE);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    problems.push(...error.problems);
  }

  const parsed = envSchema.safeParse(withoutEmptyValues(env));
  if (!parsed.success) {
    problems.push(
      ...parsed.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`),
    );
  }
  if (!parsed.success || problems.length > 0) throw new ConfigError(problems);
  const e = parsed.data;
  const calendarProvider: CalendarProviderName =
    e.GOOGLE_CALENDAR_ENABLED || e.CALENDAR_PROVIDER === 'google' ? 'google' : 'internal';

  if (demoMode) {
    if (e.MESSAGING_PROVIDER !== 'demo') {
      problems.push('Com DEMO_MODE=true, MESSAGING_PROVIDER precisa ser "demo".');
    }
    if (calendarProvider !== 'internal') {
      problems.push('Com DEMO_MODE=true, o Google Agenda precisa ficar desligado.');
    }
    if (e.MEETING_LINK_PROVIDER === 'google-meet') {
      problems.push('Com DEMO_MODE=true, MEETING_LINK_PROVIDER não pode ser "google-meet".');
    }
  }
  if (e.MEETING_LINK_PROVIDER === 'static' && !e.STATIC_MEETING_URL) {
    problems.push('MEETING_LINK_PROVIDER=static exige STATIC_MEETING_URL.');
  }
  if (e.JOBS_DRIVER === 'http' && !e.CRON_SECRET) {
    problems.push('JOBS_DRIVER=http exige CRON_SECRET.');
  }
  if (problems.length > 0) throw new ConfigError(problems);

  return {
    nodeEnv: e.NODE_ENV,
    databaseUrl: e.DATABASE_URL,
    appBaseUrl: e.APP_BASE_URL,
    sessionSecret: e.SESSION_SECRET,
    encryptionKey: e.ENCRYPTION_KEY,
    encryptionPreviousKeys: (e.ENCRYPTION_PREVIOUS_KEYS ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    rateLimitSecret: e.RATE_LIMIT_SECRET,
    demoMode,
    messagingProvider: e.MESSAGING_PROVIDER,
    calendarProvider,
    meetingLinkProvider: e.MEETING_LINK_PROVIDER,
    staticMeetingUrl: e.STATIC_MEETING_URL,
    jobsDriver: e.JOBS_DRIVER,
    cronSecret: e.CRON_SECRET,
    demoResetSecret: e.DEMO_RESET_SECRET,
    devAllowedRecipients: (e.DEV_ALLOWED_RECIPIENTS ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    messagingAllowlistEnabled: e.MESSAGING_ALLOWLIST_ENABLED,
    loginLimits: {
      windowSeconds: e.LOGIN_WINDOW_SECONDS,
      maxAttemptsPerIp: e.LOGIN_MAX_ATTEMPTS_PER_IP,
      maxFailuresPerEmailIp: e.LOGIN_MAX_FAILURES_PER_EMAIL_IP,
      slowdownAfterFailuresPerEmail: e.LOGIN_SLOWDOWN_AFTER_FAILURES_PER_EMAIL,
      maxSlowdownMs: e.LOGIN_MAX_SLOWDOWN_MS,
    },
    bookingPhoneLimit: {
      maxBookings: e.BOOKING_MAX_PER_PHONE,
      windowSeconds: e.BOOKING_PHONE_WINDOW_SECONDS,
    },
    panelPageLimit: {
      maxPerIp: e.PANEL_PAGE_MAX_PER_IP,
      windowSeconds: e.PANEL_PAGE_WINDOW_SECONDS,
    },
  };
}

let cached: AppConfig | undefined;

/** Lazily parsed config: never read at import time, so `next build` works without env vars. */
export function getConfig(): AppConfig {
  cached ??= parseConfig(process.env);
  return cached;
}

/** Test helper: forget the cached config after changing process.env. */
export function resetConfigCache(): void {
  cached = undefined;
}

/**
 * The only reader of DEMO_MODE. Unset or empty means "false"; any value other than
 * exactly "true" or "false" is refused, so a typo can never half-enable the demo.
 */
export function parseDemoMode(value: string | undefined): boolean {
  if (value === undefined || value === '') return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new ConfigError([
    `DEMO_MODE precisa ser "true" ou "false" (recebido ${JSON.stringify(value)}).`,
  ]);
}

/**
 * DEMO_MODE from the process environment, for code that may render at build time
 * (layout, robots) where the rest of the config is not available. Same rule as parseConfig.
 */
export function demoModeFromEnv(): boolean {
  return parseDemoMode(process.env.DEMO_MODE);
}

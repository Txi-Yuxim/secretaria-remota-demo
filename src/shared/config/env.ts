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
export type CalendarProviderName = (typeof CALENDAR_PROVIDERS)[number];
export type MeetingLinkProviderName = (typeof MEETING_LINK_PROVIDERS)[number];

const flag = z.stringbool().default(false);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),
  APP_BASE_URL: z.url(),
  SESSION_SECRET: z.string().default(''),
  ENCRYPTION_KEY: z.string().default(''),
  DEMO_MODE: flag,
  MESSAGING_PROVIDER: z.enum(MESSAGING_PROVIDERS),
  CALENDAR_PROVIDER: z.enum(CALENDAR_PROVIDERS).default('internal'),
  GOOGLE_CALENDAR_ENABLED: flag,
  MEETING_LINK_PROVIDER: z.enum(MEETING_LINK_PROVIDERS).default('none'),
  STATIC_MEETING_URL: z.url().optional(),
  JOBS_DRIVER: z.enum(JOBS_DRIVERS).default('worker'),
  CRON_SECRET: z.string().optional(),
  DEMO_RESET_SECRET: z.string().optional(),
  DEV_ALLOWED_RECIPIENTS: z.string().optional(),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  databaseUrl: string;
  appBaseUrl: string;
  sessionSecret: string;
  encryptionKey: string;
  demoMode: boolean;
  messagingProvider: MessagingProviderName;
  calendarProvider: CalendarProviderName;
  meetingLinkProvider: MeetingLinkProviderName;
  staticMeetingUrl: string | undefined;
  jobsDriver: (typeof JOBS_DRIVERS)[number];
  cronSecret: string | undefined;
  demoResetSecret: string | undefined;
  devAllowedRecipients: string[];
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
  const parsed = envSchema.safeParse(withoutEmptyValues(env));
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`),
    );
  }
  const e = parsed.data;
  const calendarProvider: CalendarProviderName =
    e.GOOGLE_CALENDAR_ENABLED || e.CALENDAR_PROVIDER === 'google' ? 'google' : 'internal';

  const problems: string[] = [];
  if (e.DEMO_MODE) {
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
    demoMode: e.DEMO_MODE,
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
 * Non-throwing read of DEMO_MODE, for places that may render at build time
 * (layout, robots) where the full config is not available.
 */
export function isDemoModeFromEnv(): boolean {
  const value = process.env.DEMO_MODE?.trim().toLowerCase();
  return value === 'true' || value === '1';
}

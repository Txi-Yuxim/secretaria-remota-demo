import { inArray } from 'drizzle-orm';
import { DEMO_USER_EMAILS } from '@/modules/auth/demo-users';
import { users } from '@/modules/auth/schema';
import { isTwoFactorAvailable } from '@/modules/auth/two-factor';
import { getEmergencySetupStatus } from '@/modules/chatbot/settings';
import { ConfigError, getConfig, takesWhatsAppMessages, type AppConfig } from './config/env';
import { decodeEncryptionKey, parseKeyRing } from './crypto';
import { getDb } from './db/client';
import { markProductionIfUnmarked, readDatabaseMode } from './db/mode';
import type { DbOrTx } from './db/types';
import { describeErrorSafely } from './logger';

/** Placeholder values that must never reach production. `.env.example` ships with empty values. */
const EXAMPLE_VALUES = new Set([
  'change-me',
  'changeme',
  'troque-me',
  'secret',
  'example',
  'exemplo',
]);

function looksLikeExample(value: string): boolean {
  return value.trim() === '' || EXAMPLE_VALUES.has(value.trim().toLowerCase());
}

export function startupProblems(
  config: AppConfig,
  options: { twoFactorAvailable: boolean },
): string[] {
  const problems: string[] = [];

  if (looksLikeExample(config.sessionSecret) || config.sessionSecret.length < 32) {
    problems.push('SESSION_SECRET precisa ser um valor aleatório com pelo menos 32 caracteres.');
  }
  if (looksLikeExample(config.rateLimitSecret) || config.rateLimitSecret.length < 32) {
    problems.push('RATE_LIMIT_SECRET precisa ser um valor aleatório com pelo menos 32 caracteres.');
  } else if (config.rateLimitSecret === config.sessionSecret) {
    problems.push('RATE_LIMIT_SECRET precisa ser diferente de SESSION_SECRET.');
  }
  if (looksLikeExample(config.encryptionKey) || !decodeEncryptionKey(config.encryptionKey)) {
    problems.push('ENCRYPTION_KEY precisa ser 32 bytes aleatórios em base64.');
  } else if (!parseKeyRing(config.encryptionKey, config.encryptionPreviousKeys)) {
    problems.push(
      'ENCRYPTION_PREVIOUS_KEYS só aceita chaves de 32 bytes em base64, separadas por vírgula.',
    );
  }

  if (!config.demoMode) {
    if (!options.twoFactorAvailable) {
      problems.push('Com DEMO_MODE=false o 2FA é obrigatório, e ele ainda não está disponível.');
    }
    if (config.messagingProvider === 'demo') {
      problems.push('Com DEMO_MODE=false, MESSAGING_PROVIDER não pode ser "demo".');
    }
  }

  // Bearer secrets of endpoints anyone can reach (the demo is public too): /api/jobs/run
  // (JOBS_DRIVER=http) and /api/demo/reset. Checked whenever set, in every mode: a weak value
  // would open the endpoint, also the day the jobs driver is switched.
  const bearerSecrets = [
    ['CRON_SECRET', config.cronSecret],
    ['DEMO_RESET_SECRET', config.demoResetSecret],
  ] as const;
  for (const [name, value] of bearerSecrets) {
    if (value !== undefined && (looksLikeExample(value) || value.length < 32)) {
      problems.push(`${name} precisa ser um valor aleatório com pelo menos 32 caracteres.`);
    }
  }
  return problems;
}

/**
 * Checks that need the database, read again at every start (app and worker). The database's
 * mark (`database_mode`): the demo refuses a database marked "production"; outside DEMO_MODE an
 * unmarked database is marked "production" (the only write here) and one marked "demo" is
 * refused (demo data never goes to production). Outside DEMO_MODE,
 * the fictitious users must not exist. With a WhatsApp provider, the emergency keywords and text
 * must be saved and valid (rule 4): a missing, empty or invalid saved value refuses to start,
 * never falls back to a default. Without WhatsApp the app starts, and the panel shows a notice.
 */
export async function databaseStartupProblems(
  config: Pick<AppConfig, 'demoMode' | 'messagingProvider'>,
  db: DbOrTx,
): Promise<string[]> {
  const problems: string[] = [];
  const mode = config.demoMode ? await readDatabaseMode(db) : await markProductionIfUnmarked(db);
  if (config.demoMode && mode === 'production') {
    problems.push(
      'Com DEMO_MODE=true, o banco não pode estar marcado como produção (tabela database_mode): a demonstração nunca roda no banco da produção.',
    );
  }
  if (!config.demoMode && mode === 'demo') {
    problems.push(
      'Com DEMO_MODE=false, o banco não pode estar marcado como demonstração (tabela database_mode): use um banco novo, sem dados da demonstração.',
    );
  }
  if (!config.demoMode) {
    const found = await db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.email, [...DEMO_USER_EMAILS]))
      .limit(1);
    if (found.length > 0) {
      problems.push(
        'Com DEMO_MODE=false não pode existir nenhum usuário fictício da demonstração no banco.',
      );
    }
  }
  if (takesWhatsAppMessages(config.messagingProvider)) {
    const status = await getEmergencySetupStatus(db);
    if (status !== 'ok') {
      problems.push(
        `Com MESSAGING_PROVIDER=${config.messagingProvider}, as palavras e o texto de urgência precisam estar salvos antes ` +
          `(Configurações → Atendimento automático). A configuração salva está ${status === 'invalid' ? 'inválida' : 'vazia ou incompleta'}. ` +
          'Configure e confira com outro provedor de mensagens, e só depois ligue o WhatsApp.',
      );
    }
  }
  return problems;
}

/** Called once when the server starts (instrumentation.ts). Throws if anything is unsafe. */
export async function assertSafeStartup(): Promise<AppConfig> {
  const config = getConfig();
  const problems = startupProblems(config, { twoFactorAvailable: isTwoFactorAvailable() });
  problems.push(...(await databaseStartupProblems(config, getDb())));
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

export interface StartupCheckDeps {
  check: () => Promise<unknown>;
  exit: (code: number) => void;
  log: (line: string) => void;
}

/**
 * The app's start (instrumentation.ts): any failed check ends the process with code 1. Next.js
 * alone only logs an error thrown by `register()` and keeps running (answering 500), which a
 * server or container would take for a running app. Prints the problems of a ConfigError (they
 * never carry a value) and only the class and code of any other error (section 9).
 */
export async function runStartupChecks(
  deps: StartupCheckDeps = {
    check: assertSafeStartup,
    exit: (code) => process.exit(code),
    log: (line) => console.error(line),
  },
): Promise<void> {
  try {
    await deps.check();
  } catch (error) {
    deps.log(
      error instanceof ConfigError
        ? `O app recusou subir. ${error.message}`
        : `O app recusou subir: a checagem de início falhou (${describeErrorSafely(error)}).`,
    );
    deps.exit(1);
  }
}

import { inArray } from 'drizzle-orm';
import { DEMO_USER_EMAILS } from '@/modules/auth/demo-users';
import { users } from '@/modules/auth/schema';
import { isTwoFactorAvailable } from '@/modules/auth/two-factor';
import { getEmergencySetupStatus } from '@/modules/chatbot/settings';
import { ConfigError, getConfig, type AppConfig, type MessagingProviderName } from './config/env';
import { decodeEncryptionKey, parseKeyRing } from './crypto';
import { getDb } from './db/client';
import type { DbOrTx } from './db/types';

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
    // It guards /api/jobs/run (JOBS_DRIVER=http). Checked whenever it is set: a weak value would
    // open the endpoint the day the driver is switched.
    const cron = config.cronSecret;
    if (cron !== undefined && (looksLikeExample(cron) || cron.length < 32)) {
      problems.push(
        'Com DEMO_MODE=false, CRON_SECRET precisa ser um valor aleatório com pelo menos 32 caracteres.',
      );
    }
  }
  return problems;
}

/** Providers that take patients' WhatsApp messages: the emergency answer must exist first. */
const WHATSAPP_PROVIDERS: ReadonlySet<MessagingProviderName> = new Set([
  'whatsapp-cloud',
  'whatsapp-manual-link',
]);

/**
 * Checks that need the database, read again at every start (app and worker). Outside DEMO_MODE,
 * the fictitious users must not exist. With a WhatsApp provider, the emergency keywords and text
 * must be saved and valid (rule 4): a missing, empty or invalid saved value refuses to start,
 * never falls back to a default. Without WhatsApp the app starts, and the panel shows a notice.
 */
export async function databaseStartupProblems(
  config: Pick<AppConfig, 'demoMode' | 'messagingProvider'>,
  db: DbOrTx,
): Promise<string[]> {
  const problems: string[] = [];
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
  if (WHATSAPP_PROVIDERS.has(config.messagingProvider)) {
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

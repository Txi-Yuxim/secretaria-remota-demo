import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import { settings } from '@/modules/settings/schema';
import { takesWhatsAppMessages, type MessagingProviderName } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { containsRealContactData, DEMO_TEXT_ERROR } from '@/shared/demo/guards';
import { logger } from '@/shared/logger';
import { parseKeywordList } from './text';

export const CHATBOT_SETTINGS_KEY = 'chatbot';

export const KEYWORD_MAX = 60;
export const KEYWORDS_MAX = 60;
export const EMERGENCY_TEXT_MAX = 600;

const keywords = z.array(z.string().trim().min(1).max(KEYWORD_MAX)).max(KEYWORDS_MAX).default([]);

/**
 * The chatbot's switches and texts, edited only by the doctor (CLAUDE.md, rules 3 and 4, and
 * section 9). The emergency text lives here, never in the code: with nothing saved the bot is
 * off, and every message goes to a person. The demo seed saves fictitious example texts.
 */
export const chatbotSettingsSchema = z
  .object({
    /** Off: no automatic answer at all; each conversation waits for a person. */
    enabled: z.boolean().default(false),
    /** Words that signal risk. Matched in every state, even while a person has the chat. */
    emergencyKeywords: keywords,
    /** The fixed answer to them (SAMU 192, CVV 188), approved by the doctor. */
    emergencyText: z.string().trim().max(EMERGENCY_TEXT_MAX).default(''),
    /**
     * Words of questions only a person may answer (medicines, symptoms, exams): the bot does not
     * try the FAQ and hands over at once, so it never gives clinical guidance (rule 3).
     */
    humanKeywords: keywords,
  })
  .refine((s) => !s.enabled || (s.emergencyText !== '' && s.emergencyKeywords.length > 0), {
    message: 'enabled requires the emergency text and keywords',
  })
  .refine((s) => s.emergencyKeywords.length === 0 || s.emergencyText !== '', {
    message: 'emergency keywords require the emergency text, even switched off',
    path: ['emergencyText'],
  })
  .refine((s) => !s.enabled || s.humanKeywords.length > 0, {
    message: 'enabled requires words that go straight to a person',
  });

export type ChatbotSettings = z.infer<typeof chatbotSettingsSchema>;

export const DEFAULT_CHATBOT_SETTINGS: ChatbotSettings = chatbotSettingsSchema.parse({});

export type ChatbotSettingsRead =
  { status: 'ok'; settings: ChatbotSettings } | { status: 'missing' } | { status: 'invalid' };

/**
 * The stored settings as they are: saved and valid, never saved, or saved but no longer valid
 * (a hand edit, a rule added later). An invalid value is logged (only the fields that failed,
 * never their content): it is never replaced by the default in silence.
 */
export async function readChatbotSettings(db: DbOrTx = getDb()): Promise<ChatbotSettingsRead> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, CHATBOT_SETTINGS_KEY));
  if (!row) return { status: 'missing' };
  const parsed = chatbotSettingsSchema.safeParse(row.value);
  if (parsed.success) return { status: 'ok', settings: parsed.data };
  const issues = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))];
  logger.warn('chatbot settings discarded: invalid', { issues });
  return { status: 'invalid' };
}

/**
 * The settings the bot follows. Missing or invalid: the safe default, bot off, so every message
 * goes straight to a person (the panel shows a notice, and WhatsApp refuses to start).
 */
export async function getChatbotSettings(db: DbOrTx = getDb()): Promise<ChatbotSettings> {
  const read = await readChatbotSettings(db);
  return read.status === 'ok' ? read.settings : DEFAULT_CHATBOT_SETTINGS;
}

/**
 * Whether the emergency keywords and text are saved and valid (rule 4): `missing` when nothing
 * or an empty list is saved. Needed before switching WhatsApp on (startup.ts).
 */
export async function getEmergencySetupStatus(db: DbOrTx = getDb()): Promise<EmergencySetup> {
  return emergencySetupOf(await readChatbotSettings(db));
}

export type EmergencySetup = 'ok' | 'missing' | 'invalid';

/** The emergency setup of settings already read (see getEmergencySetupStatus). */
export function emergencySetupOf(read: ChatbotSettingsRead): EmergencySetup {
  if (read.status !== 'ok') return read.status;
  const { emergencyKeywords, emergencyText } = read.settings;
  return emergencyKeywords.length > 0 && emergencyText !== '' ? 'ok' : 'missing';
}

export async function saveChatbotSettings(
  value: ChatbotSettings,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<ChatbotSettings> {
  const parsed = chatbotSettingsSchema.parse(value);
  const updatedBy = actor.type === 'user' ? actor.userId : null;
  return db.transaction(async (tx) => {
    await tx
      .insert(settings)
      .values({ key: CHATBOT_SETTINGS_KEY, value: parsed, updatedBy })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: parsed, updatedBy, updatedAt: new Date() },
      });
    await recordAudit(
      { actor, action: 'settings.updated', entityType: 'settings', entityId: CHATBOT_SETTINGS_KEY },
      tx,
    );
    return parsed;
  });
}

/** Keywords as the form shows them: one per line. */
export function keywordsToText(list: readonly string[]): string {
  return list.join('\n');
}

/**
 * The settings form, with pt-BR messages. Pure. In the demo, nothing that looks like real contact
 * data in the text or in either keyword list (CLAUDE.md rule 9). With WhatsApp on, the emergency
 * keywords and text can never be emptied, even with the bot off (rule 4): the app checks them
 * only when it starts, so emptying them here would switch the emergency answer off until then.
 */
export function parseChatbotSettingsForm(
  fields: Record<string, string | undefined>,
  options: { demoMode: boolean; messagingProvider: MessagingProviderName },
): { ok: true; value: ChatbotSettings } | { ok: false; error: string } {
  const emergencyKeywords = parseKeywordList(fields.emergencyKeywords ?? '');
  const humanKeywords = parseKeywordList(fields.humanKeywords ?? '');
  const emergencyText = (fields.emergencyText ?? '').trim();
  const enabled = fields.enabled === 'on' || fields.enabled === 'true';

  for (const [label, list] of [
    ['Palavras de urgência', emergencyKeywords],
    ['Palavras que vão direto para uma pessoa', humanKeywords],
  ] as const) {
    if (list.length > KEYWORDS_MAX) {
      return { ok: false, error: `${label}: no máximo ${KEYWORDS_MAX} palavras ou expressões.` };
    }
    if (list.some((k) => k.length > KEYWORD_MAX)) {
      return { ok: false, error: `${label}: cada uma com no máximo ${KEYWORD_MAX} caracteres.` };
    }
  }
  if (emergencyText.length > EMERGENCY_TEXT_MAX) {
    return {
      ok: false,
      error: `Texto de urgência com no máximo ${EMERGENCY_TEXT_MAX} caracteres.`,
    };
  }
  if (
    options.demoMode &&
    [emergencyText, ...emergencyKeywords, ...humanKeywords].some(containsRealContactData)
  ) {
    return { ok: false, error: DEMO_TEXT_ERROR };
  }
  if (
    takesWhatsAppMessages(options.messagingProvider) &&
    (emergencyKeywords.length === 0 || emergencyText === '')
  ) {
    return {
      ok: false,
      error:
        'Com o WhatsApp ligado, as palavras de urgência e o texto de urgência são obrigatórios, mesmo com o atendimento automático desligado.',
    };
  }
  if (emergencyKeywords.length > 0 && emergencyText === '') {
    return {
      ok: false,
      error:
        'Preencha o texto de urgência: ele é obrigatório sempre que houver palavras de urgência, mesmo com o atendimento automático desligado.',
    };
  }
  if (enabled && (emergencyText === '' || emergencyKeywords.length === 0)) {
    return {
      ok: false,
      error:
        'Para ligar o atendimento automático, preencha o texto de urgência e ao menos uma palavra de urgência.',
    };
  }
  if (enabled && humanKeywords.length === 0) {
    return {
      ok: false,
      error:
        'Para ligar o atendimento automático, preencha ao menos uma das palavras que vão direto para uma pessoa (remédio*, dor, exame*...).',
    };
  }
  return {
    ok: true,
    value: chatbotSettingsSchema.parse({
      enabled,
      emergencyKeywords,
      emergencyText,
      humanKeywords,
    }),
  };
}

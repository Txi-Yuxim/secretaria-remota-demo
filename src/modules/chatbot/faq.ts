import { asc, eq, sql } from 'drizzle-orm';
import { recordAudit, type AuditActor } from '@/modules/audit/audit';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { containsRealContactData, DEMO_TEXT_ERROR } from '@/shared/demo/guards';
import { faqEntries, type FaqEntry } from './schema';
import { normalizeText, parseKeywordList, containsKeyword } from './text';

/**
 * Frequently asked questions (CLAUDE.md, rule 3): the only answers the chatbot gives besides its
 * own menu and the emergency text. Edited only by the doctor.
 */

export const FAQ_QUESTION_MAX = 200;
export const FAQ_ANSWER_MAX = 1000;
export const FAQ_KEYWORDS_MAX = 20;
export const FAQ_KEYWORD_MAX = 40;
/** How many entries may exist: the menu lists them by number. */
export const FAQ_ENTRIES_MAX = 30;

export interface FaqInput {
  question: string;
  keywords: string[];
  answer: string;
  active: boolean;
  position: number;
}

export class FaqNotFoundError extends Error {
  constructor() {
    super('FAQ entry not found');
    this.name = 'FaqNotFoundError';
  }
}

export class FaqLimitError extends Error {
  constructor() {
    super('Too many FAQ entries');
    this.name = 'FaqLimitError';
  }
}

/** The FAQ form, with pt-BR messages. In the demo, no real contact data in the texts. Pure. */
export function parseFaqForm(
  fields: Record<string, string | undefined>,
  options: { demoMode: boolean },
): { ok: true; value: FaqInput } | { ok: false; error: string } {
  const question = (fields.question ?? '').trim().replace(/\s+/g, ' ');
  const answer = (fields.answer ?? '').trim();
  const keywords = parseKeywordList(fields.keywords ?? '');
  const positionText = (fields.position ?? '0').trim() || '0';

  if (question.length < 3 || question.length > FAQ_QUESTION_MAX) {
    return { ok: false, error: `Pergunta: de 3 a ${FAQ_QUESTION_MAX} caracteres.` };
  }
  if (answer.length < 2 || answer.length > FAQ_ANSWER_MAX) {
    return { ok: false, error: `Resposta: de 2 a ${FAQ_ANSWER_MAX} caracteres.` };
  }
  if (keywords.length === 0) {
    return { ok: false, error: 'Informe ao menos uma palavra-chave.' };
  }
  if (keywords.length > FAQ_KEYWORDS_MAX || keywords.some((k) => k.length > FAQ_KEYWORD_MAX)) {
    return {
      ok: false,
      error: `Palavras-chave: no máximo ${FAQ_KEYWORDS_MAX}, cada uma com até ${FAQ_KEYWORD_MAX} caracteres.`,
    };
  }
  if (!/^\d{1,3}$/.test(positionText)) {
    return { ok: false, error: 'Ordem: use um número inteiro de 0 a 999.' };
  }
  if (
    options.demoMode &&
    containsRealContactData(`${question}\n${answer}\n${keywords.join(' ')}`)
  ) {
    return { ok: false, error: DEMO_TEXT_ERROR };
  }
  return {
    ok: true,
    value: {
      question,
      answer,
      keywords,
      active: fields.active === 'on' || fields.active === 'true',
      position: Number(positionText),
    },
  };
}

export async function listFaqEntries(
  options: { activeOnly?: boolean } = {},
  db: DbOrTx = getDb(),
): Promise<FaqEntry[]> {
  return db
    .select()
    .from(faqEntries)
    .where(options.activeOnly ? eq(faqEntries.active, true) : undefined)
    .orderBy(asc(faqEntries.position), asc(faqEntries.createdAt));
}

export async function createFaqEntry(
  input: FaqInput,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<FaqEntry> {
  return db.transaction(async (tx) => {
    // One at a time, so two simultaneous additions cannot pass the limit together.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('faq_entries', 0))`);
    const existing = await tx.select({ id: faqEntries.id }).from(faqEntries);
    if (existing.length >= FAQ_ENTRIES_MAX) throw new FaqLimitError();
    const [row] = await tx.insert(faqEntries).values(input).returning();
    await recordAudit(
      { actor, action: 'faq.created', entityType: 'faq_entry', entityId: row!.id },
      tx,
    );
    return row!;
  });
}

export async function updateFaqEntry(
  id: string,
  input: FaqInput,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<FaqEntry> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(faqEntries)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(faqEntries.id, id))
      .returning();
    if (!row) throw new FaqNotFoundError();
    await recordAudit({ actor, action: 'faq.updated', entityType: 'faq_entry', entityId: id }, tx);
    return row;
  });
}

export async function deleteFaqEntry(
  id: string,
  actor: AuditActor,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(faqEntries)
      .where(eq(faqEntries.id, id))
      .returning({ id: faqEntries.id });
    if (deleted.length === 0) throw new FaqNotFoundError();
    await recordAudit({ actor, action: 'faq.deleted', entityType: 'faq_entry', entityId: id }, tx);
  });
}

/**
 * The entry whose keywords best match the message: the most keywords found, then the first in
 * the list. Null when none matches. Pure.
 */
export function matchFaq<T extends Pick<FaqEntry, 'keywords'>>(
  text: string,
  entries: readonly T[],
): T | null {
  const normalized = normalizeText(text);
  let best: T | null = null;
  let bestHits = 0;
  for (const entry of entries) {
    const hits = entry.keywords.filter((k) => containsKeyword(normalized, k)).length;
    if (hits > bestHits) {
      best = entry;
      bestHits = hits;
    }
  }
  return best;
}

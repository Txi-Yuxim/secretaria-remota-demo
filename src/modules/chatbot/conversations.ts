import { and, asc, count, desc, eq, inArray, isNotNull, lt, ne, sql } from 'drizzle-orm';
import { recordAudit, recordViewAudit, type AuditActor } from '@/modules/audit/audit';
import { users } from '@/modules/auth/schema';
import { patients } from '@/modules/patients/schema';
import { normalizePhone } from '@/modules/patients/validation';
import { serviceWindowOpen } from '@/modules/messaging/whatsapp-cloud/adapter';
import { takesWhatsAppMessages, type AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import {
  containsRealContactData,
  isDemoSafePhone,
  maskRealContactData,
} from '@/shared/demo/guards';
import { createDeferredBus, eventBus, type EventBus } from '@/shared/events/bus';
import { describeErrorSafely, logger } from '@/shared/logger';
import {
  emergencyOutcome,
  emergencySetupUnavailableOutcome,
  failureOutcome,
  FLOW_IDLE_MS,
  isEmergency,
  runBot,
  TEXTS,
  type BotContext,
  type BotOutcome,
  type ChatConfig,
} from './bot';
import { findEmergency, type EmergencySpan } from './text';
import {
  conversationMessages,
  conversations,
  handoffs,
  type Conversation,
  type ConversationMessage,
  type ConversationState,
  type HandoffReason,
} from './schema';
import { DEFAULT_CHATBOT_SETTINGS, emergencySetupOf, readChatbotSettings } from './settings';

/**
 * WhatsApp conversations: what comes in goes through the chatbot, and the team can take any
 * conversation, answer it and give it back to the bot (CLAUDE.md, rule 5). The same code serves
 * the demo's simulator (/demo/whatsapp) and, from M4, the WhatsApp Cloud webhook.
 *
 * Answers are stored here, in the conversation's transaction. In the demo nothing more happens:
 * the simulator shows them. Sending them through the WhatsApp Cloud adapter comes with M4.
 */

export const MESSAGE_MAX = 1000;
/** Messages a conversation screen shows (the latest). */
export const MESSAGES_SHOWN = 100;

export type ChatErrorCode =
  'invalid_phone' | 'invalid_text' | 'real_data' | 'not_found' | 'window_closed';

export const CHAT_ERROR_MESSAGES: Record<ChatErrorCode, string> = {
  invalid_phone: 'Número de WhatsApp inválido.',
  invalid_text: `Escreva uma mensagem de até ${MESSAGE_MAX} caracteres.`,
  real_data:
    'Na demonstração, não escreva telefone, e-mail ou CPF reais. Use só dados fictícios (telefone com DDD 00, e-mail @example.com).',
  not_found: 'Conversa não encontrada.',
  window_closed:
    'Passaram mais de 24 horas desde a última mensagem do paciente: o WhatsApp só permite modelos aprovados. Ligue para ele ou aguarde uma nova mensagem.',
};

export class ChatError extends Error {
  constructor(readonly code: ChatErrorCode) {
    super(`Chat error: ${code}`);
    this.name = 'ChatError';
  }
}

export interface ChatContext {
  now: Date;
  config: ChatConfig & Pick<AppConfig, 'messagingProvider'>;
  events?: EventBus;
}

/** The sender's number as E.164. In the demo, only the fictitious area code 00. */
export function chatPhone(raw: string, options: { demoMode: boolean }): string {
  const phone = raw.length <= 30 ? normalizePhone(raw) : null;
  if (!phone || (options.demoMode && !isDemoSafePhone(phone))) throw new ChatError('invalid_phone');
  return phone;
}

/** Where a message was cut and why the team was alerted (an emergency past MESSAGE_MAX). */
export const CUT_MARK = '[mensagem cortada]';
/** Letters kept on each side of the emergency words, and at most in all, after CUT_MARK. */
const EXCERPT_AROUND = 120;
const EXCERPT_MAX = 400;

/**
 * Cut to MESSAGE_MAX. When the emergency words are past the cut, the end makes room for
 * CUT_MARK and the words around them, so the team sees why the alert went off.
 */
function cutKeepingEmergency(text: string, found: EmergencySpan | null): string {
  if (text.length <= MESSAGE_MAX) return text;
  if (!found || found.end <= MESSAGE_MAX) return text.slice(0, MESSAGE_MAX);
  const from = Math.max(0, found.start - EXCERPT_AROUND);
  const to = Math.min(text.length, found.end + EXCERPT_AROUND, from + EXCERPT_MAX);
  const tail = `
${CUT_MARK} …${text.slice(from, to)}`;
  return text.slice(0, MESSAGE_MAX - tail.length) + tail;
}

/**
 * A patient's message as stored: trimmed and cut to MESSAGE_MAX (never refused for its length,
 * so an emergency at the end of a long message is not lost; past the cut, a mark and the words
 * around it are kept). In the demo, text that looks like real contact data is refused, except in
 * an emergency: that one is answered and kept masked. Call it after looking for an emergency in
 * the whole text, with the emergency keywords when one was found.
 */
export function incomingText(
  raw: string,
  options: { demoMode: boolean; emergency: boolean; emergencyKeywords?: readonly string[] },
): string {
  let text = raw.trim();
  if (text.length === 0) throw new ChatError('invalid_text');
  if (options.demoMode && containsRealContactData(text)) {
    if (!options.emergency) throw new ChatError('real_data');
    text = maskRealContactData(text);
  }
  const found =
    options.emergency && text.length > MESSAGE_MAX
      ? findEmergency(text, options.emergencyKeywords ?? [])
      : null;
  return cutKeepingEmergency(text, found);
}

/** A team answer, trimmed: refused when too long or, in the demo, with real contact data. */
export function teamText(raw: string, options: { demoMode: boolean }): string {
  const text = raw.trim();
  if (text.length === 0 || text.length > MESSAGE_MAX) throw new ChatError('invalid_text');
  if (options.demoMode && containsRealContactData(text)) throw new ChatError('real_data');
  return text;
}

async function lockConversation(phone: string, now: Date, tx: DbOrTx): Promise<Conversation> {
  await tx
    .insert(conversations)
    .values({ phone, lastMessageAt: now })
    .onConflictDoNothing({ target: conversations.phone });
  const [row] = await tx
    .select()
    .from(conversations)
    .where(eq(conversations.phone, phone))
    .for('update');
  return row!;
}

/**
 * Opens a hand-off. Every emergency, whatever the hand-off in progress (its reason, whether
 * someone took it), puts it back to "open" with the reason `emergency`, so the alert shows again
 * even when a person already has the chat, and is audited and logged each time (rule 4).
 * Call it with the conversation locked.
 */
async function openHandoff(
  conversation: Conversation,
  reason: HandoffReason,
  now: Date,
  tx: DbOrTx,
): Promise<ConversationState> {
  const [active] = await tx
    .select()
    .from(handoffs)
    .where(and(eq(handoffs.conversationId, conversation.id), ne(handoffs.status, 'closed')));
  if (active) {
    if (reason === 'emergency') {
      // Back to "open": an emergency waits for someone to take it, even in a taken chat.
      await tx.update(handoffs).set({ reason, status: 'open' }).where(eq(handoffs.id, active.id));
      await auditHandoff(conversation.id, reason, now, tx);
      return 'waiting_human';
    }
    return conversation.state === 'bot' ? 'waiting_human' : conversation.state;
  }
  await tx.insert(handoffs).values({ conversationId: conversation.id, reason, createdAt: now });
  await auditHandoff(conversation.id, reason, now, tx);
  return 'waiting_human';
}

async function auditHandoff(id: string, reason: HandoffReason, now: Date, tx: DbOrTx) {
  await recordAudit(
    {
      actor: { type: 'system' },
      action: 'conversation.handoff',
      entityType: 'conversation',
      entityId: id,
      metadata: { reason },
      at: now,
    },
    tx,
  );
  if (reason === 'emergency') {
    // No number or text in the log: only that an emergency came in and where to look.
    logger.warn('chat emergency: the team was alerted', { conversationId: id });
  }
}

export interface ReceiveResult {
  conversationId: string;
  /** The same message id was already received: nothing was done again. */
  duplicate: boolean;
  replies: string[];
}

/**
 * Erases the bot flows left idle for more than FLOW_IDLE_MS (business time): the next message
 * would drop them anyway, and a flow may hold a patient's name. Run by the daily cleanup.
 * Returns how many were erased.
 */
export async function clearIdleFlows(now: Date, db: DbOrTx = getDb()): Promise<number> {
  const cleared = await db
    .update(conversations)
    .set({ flow: null, updatedAt: new Date() })
    .where(
      and(
        isNotNull(conversations.flow),
        lt(conversations.lastInboundAt, new Date(now.getTime() - FLOW_IDLE_MS)),
      ),
    )
    .returning({ id: conversations.id });
  return cleared.length;
}

/**
 * The bot's answers, with the "not an emergency channel" notice (SAMU 192, CVV 188) after the
 * first answer the bot ever gives in the conversation. Not after the emergency text, which says
 * it already, and not twice when the answer is the menu, which carries it.
 */
async function withFirstAnswerNotice(
  conversationId: string,
  outcome: BotOutcome,
  tx: DbOrTx,
): Promise<string[]> {
  const { replies } = outcome;
  if (replies.length === 0 || outcome.handoff === 'emergency') return replies;
  if (replies.some((r) => r.includes(TEXTS.notEmergencyChannel))) return replies;
  const [earlier] = await tx
    .select({ id: conversationMessages.id })
    .from(conversationMessages)
    .where(
      and(
        eq(conversationMessages.conversationId, conversationId),
        eq(conversationMessages.author, 'bot'),
      ),
    )
    .limit(1);
  return earlier ? replies : [...replies, TEXTS.notEmergencyChannel];
}

/**
 * The bot in a savepoint: if it fails, what it did is undone (its events too), the patient's
 * message stays stored, and a person takes over (reason `error`). The log keeps only the error's
 * class and code (section 9).
 */
async function runBotSafely(
  text: string,
  conversation: Conversation,
  ctx: BotContext,
): Promise<BotOutcome> {
  const events = createDeferredBus(ctx.events);
  try {
    const outcome = await ctx.tx.transaction((sp) =>
      runBot(text, conversation, { ...ctx, tx: sp, events }),
    );
    await events.flush();
    return outcome;
  } catch (error) {
    logger.error('chat bot failed: handed to a person', {
      conversationId: conversation.id,
      error: describeErrorSafely(error),
    });
    return failureOutcome(conversation.state);
  }
}

/**
 * One message from a patient: stored, answered by the bot (or left for the team), all in one
 * transaction with the conversation locked, so two messages of the same number are handled one
 * after the other. The same `externalId` twice (a repeated webhook event, a double click) is
 * stored and answered once.
 */
export async function receiveMessage(
  input: { phone: string; text: string; externalId: string },
  ctx: ChatContext,
  db: DbOrTx = getDb(),
): Promise<ReceiveResult> {
  const phone = chatPhone(input.phone, ctx.config);
  const externalId = input.externalId.trim().slice(0, 200);
  if (!externalId) throw new ChatError('invalid_text');

  // Events of bookings made in the chat go out only after the commit.
  const deferred = createDeferredBus(ctx.events ?? eventBus);
  const result = await db.transaction(async (tx) => {
    const read = await readChatbotSettings(tx);
    const settings = read.status === 'ok' ? read.settings : DEFAULT_CHATBOT_SETTINGS;
    // WhatsApp on and no usable emergency setup (changed or broken after the app started): fail
    // closed, every message a possible emergency (rule 4), never a silent "bot off".
    const setup = emergencySetupOf(read);
    const setupUnavailable = takesWhatsAppMessages(ctx.config.messagingProvider) && setup !== 'ok';
    // The whole text, before it is cut or refused: an emergency is never lost (rule 4).
    const emergency = isEmergency(input.text, settings);
    const text = incomingText(input.text, {
      demoMode: ctx.config.demoMode,
      emergency,
      emergencyKeywords: settings.emergencyKeywords,
    });
    const conversation = await lockConversation(phone, ctx.now, tx);
    const [stored] = await tx
      .insert(conversationMessages)
      .values({
        conversationId: conversation.id,
        author: 'patient',
        body: text,
        externalId,
        createdAt: ctx.now,
      })
      .onConflictDoNothing({ target: conversationMessages.externalId })
      .returning({ id: conversationMessages.id });
    if (!stored) return { conversationId: conversation.id, duplicate: true, replies: [] };

    if (setupUnavailable) {
      logger.error('chat emergency setup unavailable: handed to a person as a possible emergency', {
        conversationId: conversation.id,
        status: setup,
      });
    }
    const outcome = emergency
      ? emergencyOutcome(settings)
      : setupUnavailable
        ? emergencySetupUnavailableOutcome(conversation.state)
        : await runBotSafely(text, conversation, {
            tx,
            phone,
            now: ctx.now,
            config: ctx.config,
            settings,
            events: deferred,
          });
    let state = conversation.state;
    if (outcome.handoff) state = await openHandoff(conversation, outcome.handoff, ctx.now, tx);
    const replies = await withFirstAnswerNotice(conversation.id, outcome, tx);
    for (const body of replies) {
      await tx
        .insert(conversationMessages)
        .values({ conversationId: conversation.id, author: 'bot', body, createdAt: ctx.now });
    }
    await tx
      .update(conversations)
      .set({
        state,
        // Waiting for a person means nobody has it: an emergency in a taken chat clears who had
        // it, so the inbox never shows it as looked after until someone takes it again.
        ...(state === 'waiting_human' ? { takenBy: null } : {}),
        flow: outcome.flow,
        missCount: outcome.missCount,
        lastInboundAt: ctx.now,
        lastMessageAt: ctx.now,
        ...(outcome.handoff === 'emergency' && !setupUnavailable
          ? { lastEmergencyAt: ctx.now }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversation.id));
    return { conversationId: conversation.id, duplicate: false, replies };
  });
  await deferred.flush().catch((error) => {
    logger.error('domain event handler failed', { event: 'chat', error });
  });
  return result;
}

// --- The team ------------------------------------------------------------------------------

export interface TeamContext {
  actor: Extract<AuditActor, { type: 'user' }>;
  now: Date;
}

async function lockById(id: string, tx: DbOrTx): Promise<Conversation> {
  const [row] = await tx.select().from(conversations).where(eq(conversations.id, id)).for('update');
  if (!row) throw new ChatError('not_found');
  return row;
}

/** Takes the conversation in the caller's transaction (already locked). */
async function take(conversation: Conversation, ctx: TeamContext, tx: DbOrTx): Promise<void> {
  const userId = ctx.actor.userId;
  const [active] = await tx
    .select()
    .from(handoffs)
    .where(and(eq(handoffs.conversationId, conversation.id), ne(handoffs.status, 'closed')));
  if (active) {
    await tx
      .update(handoffs)
      .set({ status: 'taken', takenBy: userId, takenAt: ctx.now })
      .where(eq(handoffs.id, active.id));
  } else {
    await tx.insert(handoffs).values({
      conversationId: conversation.id,
      reason: 'team',
      status: 'taken',
      createdAt: ctx.now,
      takenBy: userId,
      takenAt: ctx.now,
    });
  }
  await tx
    .update(conversations)
    .set({ state: 'human', takenBy: userId, flow: null, missCount: 0, updatedAt: new Date() })
    .where(eq(conversations.id, conversation.id));
  await recordAudit(
    {
      actor: ctx.actor,
      action: 'conversation.taken',
      entityType: 'conversation',
      entityId: conversation.id,
      at: ctx.now,
    },
    tx,
  );
}

/** Someone of the team takes the conversation: the bot stops answering it (rule 5). */
export async function takeConversation(
  id: string,
  ctx: TeamContext,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db.transaction(async (tx) => take(await lockById(id, tx), ctx, tx));
}

/** Gives the conversation back to the bot and closes the hand-off. */
export async function releaseConversation(
  id: string,
  ctx: TeamContext,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const conversation = await lockById(id, tx);
    await tx
      .update(handoffs)
      .set({ status: 'closed', closedBy: ctx.actor.userId, closedAt: ctx.now })
      .where(and(eq(handoffs.conversationId, conversation.id), ne(handoffs.status, 'closed')));
    await tx
      .update(conversations)
      .set({ state: 'bot', takenBy: null, flow: null, missCount: 0, updatedAt: new Date() })
      .where(eq(conversations.id, conversation.id));
    await recordAudit(
      {
        actor: ctx.actor,
        action: 'conversation.released',
        entityType: 'conversation',
        entityId: id,
        at: ctx.now,
      },
      tx,
    );
  });
}

/**
 * The team answers. Whoever answers takes the conversation, if it was not theirs yet. Only
 * within 24 h of the patient's last message: after that WhatsApp only takes approved templates.
 */
export async function replyAsTeam(
  id: string,
  rawText: string,
  ctx: TeamContext & { demoMode: boolean },
  db: DbOrTx = getDb(),
): Promise<void> {
  const text = teamText(rawText, ctx);
  await db.transaction(async (tx) => {
    const conversation = await lockById(id, tx);
    if (!serviceWindowOpen(conversation.lastInboundAt, ctx.now))
      throw new ChatError('window_closed');
    if (conversation.state !== 'human' || conversation.takenBy !== ctx.actor.userId) {
      await take(conversation, ctx, tx);
    }
    await tx.insert(conversationMessages).values({
      conversationId: id,
      author: 'staff',
      staffUserId: ctx.actor.userId,
      body: text,
      createdAt: ctx.now,
    });
    await tx
      .update(conversations)
      .set({ lastMessageAt: ctx.now, updatedAt: new Date() })
      .where(eq(conversations.id, id));
    await recordAudit(
      {
        actor: ctx.actor,
        action: 'conversation.replied',
        entityType: 'conversation',
        entityId: id,
        at: ctx.now,
      },
      tx,
    );
  });
}

// --- Reading -------------------------------------------------------------------------------

export interface ConversationSummary {
  id: string;
  phone: string;
  state: ConversationState;
  lastMessageAt: Date;
  /** Reason of the hand-off in progress, if any. */
  handoffReason: HandoffReason | null;
  /** Registered patients with this number (a family may share one). */
  patientNames: string[];
  takenByName: string | null;
}

async function patientNamesByPhone(phones: string[], db: DbOrTx) {
  const byPhone = new Map<string, string[]>();
  if (phones.length === 0) return byPhone;
  const rows = await db
    .select({ phone: patients.phone, name: patients.name })
    .from(patients)
    .where(inArray(patients.phone, phones))
    .orderBy(asc(patients.name));
  for (const row of rows) byPhone.set(row.phone, [...(byPhone.get(row.phone) ?? []), row.name]);
  return byPhone;
}

const STATE_ORDER = sql`case ${conversations.state} when 'waiting_human' then 0 when 'human' then 1 else 2 end`;

/**
 * The inbox: conversations waiting for a person first (emergencies on top), then the ones a person
 * has, then the rest, newest first. Audited as a read of patient data.
 */
export async function listConversations(
  ctx: { actor: AuditActor },
  db: DbOrTx = getDb(),
  limit = 50,
): Promise<ConversationSummary[]> {
  const rows = await db
    .select({
      conversation: conversations,
      handoffReason: handoffs.reason,
      takenByName: users.name,
    })
    .from(conversations)
    .leftJoin(
      handoffs,
      and(eq(handoffs.conversationId, conversations.id), ne(handoffs.status, 'closed')),
    )
    .leftJoin(users, eq(users.id, conversations.takenBy))
    .orderBy(
      sql`case when ${handoffs.reason} = 'emergency' and ${handoffs.status} = 'open' then 0 else 1 end`,
      STATE_ORDER,
      desc(conversations.lastMessageAt),
    )
    .limit(limit);
  const names = await patientNamesByPhone(
    rows.map((r) => r.conversation.phone),
    db,
  );
  await recordAudit(
    {
      actor: ctx.actor,
      action: 'conversation.list',
      entityType: 'conversation',
      metadata: { results: rows.length },
    },
    db,
  );
  return rows.map((r) => ({
    id: r.conversation.id,
    phone: r.conversation.phone,
    state: r.conversation.state,
    lastMessageAt: r.conversation.lastMessageAt,
    handoffReason: r.handoffReason,
    patientNames: names.get(r.conversation.phone) ?? [],
    takenByName: r.takenByName,
  }));
}

export interface ConversationView extends ConversationSummary {
  messages: (ConversationMessage & { staffName: string | null })[];
  lastInboundAt: Date | null;
  takenBy: string | null;
}

async function latestMessages(conversationId: string, db: DbOrTx) {
  const rows = await db
    .select({ message: conversationMessages, staffName: users.name })
    .from(conversationMessages)
    .leftJoin(users, eq(users.id, conversationMessages.staffUserId))
    .where(eq(conversationMessages.conversationId, conversationId))
    .orderBy(desc(conversationMessages.id))
    .limit(MESSAGES_SHOWN);
  return rows.reverse().map((r) => ({ ...r.message, staffName: r.staffName }));
}

/** One conversation for the team. Audited (in the demo, repeated views are skipped). */
export async function getConversation(
  id: string,
  ctx: { actor: AuditActor; demoMode: boolean },
  db: DbOrTx = getDb(),
): Promise<ConversationView | null> {
  const [row] = await db
    .select({
      conversation: conversations,
      handoffReason: handoffs.reason,
      takenByName: users.name,
    })
    .from(conversations)
    .leftJoin(
      handoffs,
      and(eq(handoffs.conversationId, conversations.id), ne(handoffs.status, 'closed')),
    )
    .leftJoin(users, eq(users.id, conversations.takenBy))
    .where(eq(conversations.id, id));
  if (!row) return null;
  const c = row.conversation;
  await recordViewAudit(
    { actor: ctx.actor, action: 'conversation.read', entityType: 'conversation', entityId: id },
    { demoMode: ctx.demoMode },
    db,
  );
  return {
    id: c.id,
    phone: c.phone,
    state: c.state,
    lastMessageAt: c.lastMessageAt,
    lastInboundAt: c.lastInboundAt,
    takenBy: c.takenBy,
    handoffReason: row.handoffReason,
    patientNames: (await patientNamesByPhone([c.phone], db)).get(c.phone) ?? [],
    takenByName: row.takenByName,
    messages: await latestMessages(id, db),
  };
}

/** What the patient sees on their phone: the simulator's view. No team member's name. */
export interface PatientSideMessage {
  id: number;
  from: 'patient' | 'practice';
  /** Only to label the demo: the bot or a person of the team. */
  byBot: boolean;
  body: string;
  createdAt: Date;
}

/** The demo simulator's view of one number's conversation (fictitious data only). */
export async function getPatientSideMessages(
  rawPhone: string,
  options: { demoMode: boolean },
  db: DbOrTx = getDb(),
): Promise<PatientSideMessage[]> {
  const phone = chatPhone(rawPhone, options);
  const [conversation] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.phone, phone));
  if (!conversation) return [];
  return (await latestMessages(conversation.id, db)).map((m) => ({
    id: m.id,
    from: m.author === 'patient' ? 'patient' : 'practice',
    byBot: m.author === 'bot',
    body: m.body,
    createdAt: m.createdAt,
  }));
}

export interface InboxAlerts {
  /** Hand-offs nobody has taken yet. */
  waiting: number;
  /** Of those, emergencies: shown in red on every panel page. */
  emergencies: number;
}

/** Counts for the panel's alert banner. No patient data. */
export async function getInboxAlerts(db: DbOrTx = getDb()): Promise<InboxAlerts> {
  const rows = await db
    .select({ reason: handoffs.reason, n: count() })
    .from(handoffs)
    .where(eq(handoffs.status, 'open'))
    .groupBy(handoffs.reason);
  const waiting = rows.reduce((sum, r) => sum + r.n, 0);
  const emergencies = rows.find((r) => r.reason === 'emergency')?.n ?? 0;
  return { waiting, emergencies };
}

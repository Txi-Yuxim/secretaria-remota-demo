import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/schema';

/**
 * WhatsApp conversations and the hand-off to a person (CLAUDE.md, sections 3 and 8).
 *
 * `bot`: the chatbot answers. `waiting_human`: it handed over and stays quiet (only the
 * emergency text still goes out) until someone of the team takes the conversation.
 * `human`: a person took it. Giving it back to the bot closes the hand-off.
 */
export const conversationState = pgEnum('conversation_state', ['bot', 'waiting_human', 'human']);
export type ConversationState = (typeof conversationState.enumValues)[number];

/** One conversation per WhatsApp number (E.164). No patient id: a family may share a number. */
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    phone: text('phone').notNull(),
    state: conversationState('state').notNull().default('bot'),
    /** Where the patient is in a bot flow (agendar, remarcar, cancelar), or null. */
    flow: jsonb('flow').$type<Record<string, unknown>>(),
    /** Messages in a row the bot did not understand. Two hand the conversation over. */
    missCount: integer('miss_count').notNull().default(0),
    /** Who of the team took it (state `human`). */
    takenBy: uuid('taken_by').references(() => users.id, { onDelete: 'set null' }),
    /** Last message from the patient: free text is only allowed for 24 h after it (Meta). */
    lastInboundAt: timestamp('last_inbound_at', { withTimezone: true }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull(),
    /** The latest message with an emergency keyword (business time), or null. */
    lastEmergencyAt: timestamp('last_emergency_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('conversations_phone_idx').on(t.phone),
    index('conversations_state_idx').on(t.state, t.lastMessageAt),
  ],
);

export const conversationAuthor = pgEnum('conversation_author', ['patient', 'bot', 'staff']);
export type ConversationAuthor = (typeof conversationAuthor.enumValues)[number];

/**
 * What was said, so the team can read the conversation and answer it. The text is kept only
 * here (never in `message_log` or in logs); how long it is kept is an open decision (section 14).
 */
export const conversationMessages = pgTable(
  'conversation_messages',
  {
    /** Sequential: messages of the same instant keep their order. */
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    author: conversationAuthor('author').notNull(),
    /** Who of the team wrote it (author `staff`). */
    staffUserId: uuid('staff_user_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    /**
     * The incoming message's id (WhatsApp `wamid`, or the simulator's own id). The same id twice
     * is the same message: it is stored and answered once (repeated webhook events).
     */
    externalId: text('external_id'),
    /** Business time: in the demo, the simulated clock. */
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('conversation_messages_external_id_idx').on(t.externalId),
    index('conversation_messages_conversation_idx').on(t.conversationId, t.id),
  ],
);

export const handoffReason = pgEnum('handoff_reason', [
  /** The patient asked for a person. */
  'requested',
  /** The bot did not understand twice in a row. */
  'not_understood',
  /** An emergency keyword: the fixed text went out and the doctor is alerted. */
  'emergency',
  /** A question that only a person may answer (e.g. about medicines or symptoms). */
  'clinical',
  /** The bot is switched off: every conversation goes to a person. */
  'bot_off',
  /** Someone of the team took the conversation on their own. */
  'team',
  /** The bot failed on a message: a person answers it instead. */
  'error',
]);
export type HandoffReason = (typeof handoffReason.enumValues)[number];

export const handoffStatus = pgEnum('handoff_status', ['open', 'taken', 'closed']);
export type HandoffStatus = (typeof handoffStatus.enumValues)[number];

/** Each time a conversation went to a person, who took it and when it went back to the bot. */
export const handoffs = pgTable(
  'handoffs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    reason: handoffReason('reason').notNull(),
    status: handoffStatus('status').notNull().default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    takenBy: uuid('taken_by').references(() => users.id, { onDelete: 'set null' }),
    takenAt: timestamp('taken_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    // At most one hand-off in progress per conversation, even with two messages at once.
    uniqueIndex('handoffs_active_idx')
      .on(t.conversationId)
      .where(sql`${t.status} <> 'closed'`),
    index('handoffs_status_idx').on(t.status, t.reason),
  ],
);

/**
 * Frequently asked questions and the answers the doctor approved (CLAUDE.md, rule 3): the
 * chatbot only ever answers with these texts. Keywords are matched as whole words, without
 * accents or case.
 */
export const faqEntries = pgTable(
  'faq_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    question: text('question').notNull(),
    keywords: text('keywords').array().notNull(),
    answer: text('answer').notNull(),
    active: boolean('active').notNull().default(true),
    /** Order in the menu of questions. */
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('faq_entries_position_idx').on(t.position),
    check('faq_entries_keywords_check', sql`cardinality(${t.keywords}) > 0`),
  ],
);

export type Conversation = typeof conversations.$inferSelect;
export type ConversationMessage = typeof conversationMessages.$inferSelect;
export type Handoff = typeof handoffs.$inferSelect;
export type FaqEntry = typeof faqEntries.$inferSelect;

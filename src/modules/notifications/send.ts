import { desc, eq } from 'drizzle-orm';
import { createMessagingProvider, type MessageChannel } from '@/modules/messaging';
import type { DemoOutbox } from '@/modules/messaging/providers/demo';
import type { ContactChannel } from '@/modules/patients/schema';
import type { AppConfig } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import type { DbOrTx } from '@/shared/db/types';
import { demoOutbox, messageLog, type DemoOutboxRow } from './schema';

export type MessagingConfig = Pick<
  AppConfig,
  'demoMode' | 'messagingProvider' | 'devAllowedRecipients' | 'messagingAllowlistEnabled'
>;

/** The simulated outbox in the database, written in the caller's transaction. */
export function createDbOutbox(db: DbOrTx): DemoOutbox {
  return {
    async append(entry) {
      const [row] = await db
        .insert(demoOutbox)
        .values({
          channel: entry.channel,
          recipient: entry.to,
          templateKey: entry.templateKey,
          body: entry.body,
          idempotencyKey: entry.idempotencyKey,
          createdAt: entry.createdAt,
        })
        .onConflictDoNothing({ target: demoOutbox.idempotencyKey })
        .returning({ id: demoOutbox.id });
      if (row) return { id: String(row.id), duplicate: false };
      const [existing] = await db
        .select({ id: demoOutbox.id })
        .from(demoOutbox)
        .where(eq(demoOutbox.idempotencyKey, entry.idempotencyKey));
      return { id: String(existing?.id ?? 'unknown'), duplicate: true };
    },
  };
}

/**
 * The patient's preferred channel when it can be used, else WhatsApp (every patient has a phone).
 * Falling back to the next channel after a failed send comes with the real providers (M3).
 */
export function pickChannel(patient: {
  preferredChannel: ContactChannel;
  phone: string;
  email: string | null;
}): { channel: MessageChannel; to: string } {
  if (patient.preferredChannel === 'email' && patient.email) {
    return { channel: 'email', to: patient.email };
  }
  return { channel: 'whatsapp', to: patient.phone };
}

export class MessageDeliveryError extends Error {
  constructor(reason: string) {
    super(`Message delivery failed: ${reason}`);
    this.name = 'MessageDeliveryError';
  }
}

export interface Delivery {
  patientId: string;
  channel: MessageChannel;
  to: string;
  templateKey: string;
  body: string;
  idempotencyKey: string;
}

/**
 * Sends one message through the configured provider and logs it in `message_log` (without its
 * text), in the caller's transaction. Same idempotency key twice: nothing is sent or logged
 * again. A failure throws, so the job is retried; a recipient blocked by the allowlist is logged
 * and not retried.
 */
export async function deliverMessage(
  delivery: Delivery,
  deps: { config: MessagingConfig; now: Date; tx: DbOrTx },
): Promise<void> {
  const [logged] = await deps.tx
    .select({ id: messageLog.id })
    .from(messageLog)
    .where(eq(messageLog.idempotencyKey, delivery.idempotencyKey));
  if (logged) return;

  const provider = createMessagingProvider(deps.config, {
    demoOutbox: createDbOutbox(deps.tx),
    now: () => deps.now,
  });
  const result = await provider.send({
    channel: delivery.channel,
    to: delivery.to,
    templateKey: delivery.templateKey,
    body: delivery.body,
    idempotencyKey: delivery.idempotencyKey,
  });
  if (result.status === 'failed') throw new MessageDeliveryError(result.error);

  await deps.tx.insert(messageLog).values({
    patientId: delivery.patientId,
    channel: delivery.channel,
    direction: 'outbound',
    templateKey: delivery.templateKey,
    status: result.status,
    externalId: 'externalId' in result ? result.externalId : null,
    error: 'error' in result ? result.error.slice(0, 200) : null,
    idempotencyKey: delivery.idempotencyKey,
    createdAt: deps.now,
  });
}

/** The latest messages of the simulated outbox, newest first. */
export async function listDemoOutbox(limit = 50, db: DbOrTx = getDb()): Promise<DemoOutboxRow[]> {
  return db
    .select()
    .from(demoOutbox)
    .orderBy(desc(demoOutbox.createdAt), desc(demoOutbox.id))
    .limit(limit);
}

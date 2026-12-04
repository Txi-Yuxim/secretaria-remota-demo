import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { SendResult } from '../provider';
import {
  serviceWindowOpen,
  type InboundEvent,
  type WhatsAppCloudAdapter,
  type WhatsAppCloudConfig,
} from './adapter';

/**
 * In-memory stand-in for the WhatsApp Cloud API, for tests only: it never opens a connection.
 * It passes the adapter contract (`contract.testkit.ts`), which the real adapter (M4) must pass
 * as well.
 */

export interface FakeApiCall {
  kind: 'template' | 'text';
  to: string;
  idempotencyKey: string;
}

export interface FakeWhatsAppCloud extends WhatsAppCloudAdapter {
  /** What reached the (fake) API, in order. */
  readonly calls: FakeApiCall[];
  /** The next API call fails as Meta would (e.g. an expired token). */
  failNextCall(): void;
}

const E164 = /^\+[1-9]\d{7,14}$/;

const textMessage = z.object({
  from: z.string().regex(/^\d{8,15}$/),
  id: z.string().min(1).max(200),
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
});
const statusEvent = z.object({
  id: z.string().min(1).max(200),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  timestamp: z.string().regex(/^\d{1,12}$/),
});
const change = z.object({
  field: z.literal('messages'),
  value: z.object({
    metadata: z.object({ phone_number_id: z.string() }),
    messages: z.array(z.unknown()).optional(),
    statuses: z.array(z.unknown()).optional(),
  }),
});
const webhookBody = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(z.object({ changes: z.array(z.unknown()) })),
});

const fromSeconds = (timestamp: string) => new Date(Number(timestamp) * 1000);

export function createFakeWhatsAppCloud(config: WhatsAppCloudConfig): FakeWhatsAppCloud {
  const calls: FakeApiCall[] = [];
  const sent = new Map<string, string>();
  let failNext = false;

  async function callApi(kind: FakeApiCall['kind'], to: string, key: string): Promise<SendResult> {
    if (!E164.test(to)) return { status: 'failed', error: 'invalid_recipient' };
    const already = sent.get(key);
    if (already) return { status: 'sent', externalId: already };
    if (failNext) {
      failNext = false;
      return { status: 'failed', error: 'api_error' };
    }
    calls.push({ kind, to, idempotencyKey: key });
    const externalId = `wamid.fake-${calls.length}`;
    sent.set(key, externalId);
    return { status: 'sent', externalId };
  }

  return {
    calls,
    failNextCall() {
      failNext = true;
    },
    async sendTemplate(message) {
      if (!message.templateName || !message.languageCode) {
        return { status: 'failed', error: 'invalid_message' };
      }
      return callApi('template', message.to, message.idempotencyKey);
    },
    async sendText(message) {
      if (!serviceWindowOpen(message.lastInboundAt, message.now)) {
        return { status: 'failed', error: 'window_closed' };
      }
      if (message.body.trim() === '' || message.body.length > 4096) {
        return { status: 'failed', error: 'invalid_message' };
      }
      return callApi('text', message.to, message.idempotencyKey);
    },
    verifySignature(rawBody, signatureHeader) {
      const match = /^sha256=([0-9a-f]{64})$/.exec(signatureHeader ?? '');
      if (!match) return false;
      const expected = createHmac('sha256', config.appSecret).update(rawBody, 'utf8').digest();
      return timingSafeEqual(expected, Buffer.from(match[1]!, 'hex'));
    },
    verifySubscription({ mode, token, challenge }) {
      if (mode !== 'subscribe' || !token || !challenge) return null;
      const a = Buffer.from(token);
      const b = Buffer.from(config.webhookVerifyToken);
      return a.length === b.length && timingSafeEqual(a, b) ? challenge : null;
    },
    parseWebhook(body) {
      const parsed = webhookBody.safeParse(body);
      if (!parsed.success) return [];
      const events: InboundEvent[] = [];
      for (const entry of parsed.data.entry) {
        for (const raw of entry.changes) {
          const c = change.safeParse(raw);
          if (!c.success || c.data.value.metadata.phone_number_id !== config.phoneNumberId)
            continue;
          for (const m of c.data.value.messages ?? []) {
            const message = textMessage.safeParse(m);
            if (!message.success) continue;
            const base = {
              externalId: message.data.id,
              from: `+${message.data.from}`,
              receivedAt: fromSeconds(message.data.timestamp),
            };
            if (message.data.type === 'text' && message.data.text) {
              events.push({ kind: 'message', ...base, text: message.data.text.body });
            } else {
              events.push({ kind: 'unsupported', ...base });
            }
          }
          for (const s of c.data.value.statuses ?? []) {
            const status = statusEvent.safeParse(s);
            if (!status.success) continue;
            events.push({
              kind: 'status',
              externalId: status.data.id,
              status: status.data.status,
              at: fromSeconds(status.data.timestamp),
            });
          }
        }
      }
      return events;
    },
  };
}

import type { MessagingProviderName } from '@/shared/config/env';

export type MessageChannel = 'whatsapp' | 'email';

export interface OutgoingMessage {
  channel: MessageChannel;
  /** E.164 for WhatsApp, address for e-mail. */
  to: string;
  /** Key of the approved template (message_templates.key). */
  templateKey: string;
  /** Final text. Discreet by rule: date, time, professional, place or link only. */
  body: string;
  /** Same key twice = same message; providers must not send it again. */
  idempotencyKey: string;
}

export type SendResult =
  | { status: 'sent' | 'simulated'; externalId: string | null }
  | { status: 'blocked' | 'failed'; error: string };

export interface MessagingProvider {
  readonly name: MessagingProviderName;
  send(message: OutgoingMessage): Promise<SendResult>;
}

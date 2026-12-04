import type { SendResult } from '../provider';

/**
 * The WhatsApp Cloud API adapter (CLAUDE.md, sections 5 and 8): only the interface for now.
 * The real adapter, which talks to Meta, comes with M4 and must pass the contract in
 * `contract.testkit.ts` (today it runs against the in-memory fake in `fake.ts`). Nothing here
 * opens a connection.
 *
 * Every id and token comes from configuration (WHATSAPP_*), never from the code: moving from
 * Meta's test number to the doctor's is a change of variables, plus recreating the templates in
 * her account.
 */

export interface WhatsAppCloudConfig {
  /** WHATSAPP_PHONE_NUMBER_ID: the number messages are sent from. */
  phoneNumberId: string;
  /** WHATSAPP_BUSINESS_ACCOUNT_ID */
  businessAccountId: string;
  /** WHATSAPP_ACCESS_TOKEN: never logged, never returned in an error. */
  accessToken: string;
  /** WHATSAPP_APP_SECRET: signs every webhook request (X-Hub-Signature-256). */
  appSecret: string;
  /** WHATSAPP_WEBHOOK_VERIFY_TOKEN: answers Meta's subscription check. */
  webhookVerifyToken: string;
}

/** Meta only allows free text up to 24 h after the patient's last message (section 8). */
export const SERVICE_WINDOW_MS = 24 * 60 * 60_000;

/** Whether free text may still be sent: the patient wrote less than 24 h ago. */
export function serviceWindowOpen(lastInboundAt: Date | null, now: Date): boolean {
  return !!lastInboundAt && now.getTime() - lastInboundAt.getTime() <= SERVICE_WINDOW_MS;
}

/** A message the practice starts: only with a template approved by Meta. */
export interface TemplateMessage {
  /** E.164, e.g. `+5500900000001`. */
  to: string;
  /** Name of the approved template in the doctor's account (`message_templates`). */
  templateName: string;
  /** e.g. `pt_BR`. */
  languageCode: string;
  /** Body parameters, in order: date, time, professional, link. Never clinical (rule 2). */
  parameters: string[];
  /** Same key twice: sent once. */
  idempotencyKey: string;
}

/** Free text: only inside the 24 h window after the patient's last message. */
export interface TextMessage {
  to: string;
  body: string;
  idempotencyKey: string;
  /** The patient's last message, to check the window. Null: never wrote. */
  lastInboundAt: Date | null;
  now: Date;
}

export type InboundEvent =
  /** A text message from a patient. `from` in E.164. */
  | { kind: 'message'; externalId: string; from: string; text: string; receivedAt: Date }
  /** A message the chatbot cannot read (audio, image, location...): the team is told. */
  | { kind: 'unsupported'; externalId: string; from: string; receivedAt: Date }
  /** Delivery news about a message the practice sent. */
  | {
      kind: 'status';
      externalId: string;
      status: 'sent' | 'delivered' | 'read' | 'failed';
      at: Date;
    };

/** Failure codes an adapter returns in `SendResult.error`. Short, never with the token. */
export type WhatsAppSendError =
  'window_closed' | 'invalid_recipient' | 'invalid_message' | 'api_error' | 'network_error';

export interface WhatsAppCloudAdapter {
  /** Never throws for an API or network failure: returns `failed` with a short code. */
  sendTemplate(message: TemplateMessage): Promise<SendResult>;
  /** Refuses, without calling the API, outside the 24 h window. Never throws for API errors. */
  sendText(message: TextMessage): Promise<SendResult>;
  /** `X-Hub-Signature-256` (`sha256=<hex HMAC of the raw body>`), compared in constant time. */
  verifySignature(rawBody: string, signatureHeader: string | null): boolean;
  /** Meta's GET check: the challenge when mode and token are right, otherwise null. */
  verifySubscription(params: {
    mode: string | null;
    token: string | null;
    challenge: string | null;
  }): string | null;
  /**
   * The events of one webhook body. Only for this account's number; anything malformed or
   * unknown is left out, never thrown (the webhook must answer Meta quickly either way).
   */
  parseWebhook(body: unknown): InboundEvent[];
}

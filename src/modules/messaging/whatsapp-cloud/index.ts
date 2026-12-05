import type { AppConfig } from '@/shared/config/env';
import { NOT_ALLOWED, recipientAllowed } from '../allowlist';
import type { WhatsAppCloudAdapter } from './adapter';

/**
 * The WhatsApp Cloud adapter with the recipient allowlist (CLAUDE.md rule 7): `sendTemplate` and
 * `sendText` to anyone outside DEV_ALLOWED_RECIPIENTS are blocked before the adapter, so the API
 * is never called. Webhook reading and checks pass through.
 */
export function withWhatsAppAllowlist(
  adapter: WhatsAppCloudAdapter,
  allowed: readonly string[],
): WhatsAppCloudAdapter {
  const isAllowed = recipientAllowed(allowed);
  return {
    sendTemplate: async (message) =>
      isAllowed(message.to) ? adapter.sendTemplate(message) : NOT_ALLOWED,
    sendText: async (message) => (isAllowed(message.to) ? adapter.sendText(message) : NOT_ALLOWED),
    verifySignature: (rawBody, header) => adapter.verifySignature(rawBody, header),
    verifySubscription: (params) => adapter.verifySubscription(params),
    parseWebhook: (body) => adapter.parseWebhook(body),
  };
}

export interface WhatsAppCloudDeps {
  /** Builds the bare adapter; tests inject the fake. The real one comes with M4. */
  build?: () => WhatsAppCloudAdapter;
}

function buildRealAdapter(): WhatsAppCloudAdapter {
  throw new Error('The WhatsApp Cloud adapter is not implemented yet (M4)');
}

/**
 * The only way the app builds a WhatsApp Cloud adapter: with MESSAGING_ALLOWLIST_ENABLED on (the
 * default; only production switches it off), it always comes wrapped by the allowlist. The
 * setting is explicit, never read from NODE_ENV.
 */
export function createWhatsAppCloudAdapter(
  config: Pick<AppConfig, 'messagingAllowlistEnabled' | 'devAllowedRecipients'>,
  deps: WhatsAppCloudDeps = {},
): WhatsAppCloudAdapter {
  const adapter = (deps.build ?? buildRealAdapter)();
  return config.messagingAllowlistEnabled
    ? withWhatsAppAllowlist(adapter, config.devAllowedRecipients)
    : adapter;
}

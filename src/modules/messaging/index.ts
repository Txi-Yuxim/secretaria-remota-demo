import type { AppConfig, MessagingProviderName } from '@/shared/config/env';
import { withRecipientAllowlist } from './allowlist';
import type { MessagingProvider } from './provider';
import { createDemoMessagingProvider, type DemoOutbox } from './providers/demo';

export interface MessagingDeps {
  demoOutbox: DemoOutbox;
  now: () => Date;
  /** Builds a real provider; tests inject a fake one. */
  realProvider?: (name: Exclude<MessagingProviderName, 'demo'>) => MessagingProvider;
}

/** Real providers arrive in M3 (e-mail, manual link) and M4 (WhatsApp Cloud API). */
function createRealProvider(name: Exclude<MessagingProviderName, 'demo'>): MessagingProvider {
  throw new Error(`Messaging provider "${name}" is not implemented yet`);
}

/**
 * Picks the provider from configuration. The recipient allowlist depends only on
 * MESSAGING_ALLOWLIST_ENABLED, never on NODE_ENV (which is "production" in every build).
 */
export function createMessagingProvider(
  config: Pick<
    AppConfig,
    'demoMode' | 'messagingProvider' | 'devAllowedRecipients' | 'messagingAllowlistEnabled'
  >,
  deps: MessagingDeps,
): MessagingProvider {
  if (config.demoMode && config.messagingProvider !== 'demo') {
    throw new Error('DEMO_MODE=true only allows the demo messaging provider');
  }
  if (config.messagingProvider === 'demo') {
    return createDemoMessagingProvider(deps.demoOutbox, deps.now);
  }
  const provider = (deps.realProvider ?? createRealProvider)(config.messagingProvider);
  return config.messagingAllowlistEnabled
    ? withRecipientAllowlist(provider, config.devAllowedRecipients)
    : provider;
}

export type { MessageChannel, MessagingProvider, OutgoingMessage, SendResult } from './provider';

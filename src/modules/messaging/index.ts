import type { AppConfig, MessagingProviderName } from '@/shared/config/env';
import { withRecipientAllowlist } from './allowlist';
import type { MessagingProvider } from './provider';
import { createDemoMessagingProvider, type DemoOutbox } from './providers/demo';

export interface MessagingDeps {
  demoOutbox: DemoOutbox;
  now: () => Date;
}

/** Real providers arrive in M3 (e-mail, manual link) and M4 (WhatsApp Cloud API). */
function createRealProvider(name: Exclude<MessagingProviderName, 'demo'>): MessagingProvider {
  throw new Error(`Messaging provider "${name}" is not implemented yet`);
}

/** Picks the provider from configuration. */
export function createMessagingProvider(
  config: Pick<AppConfig, 'demoMode' | 'nodeEnv' | 'messagingProvider' | 'devAllowedRecipients'>,
  deps: MessagingDeps,
): MessagingProvider {
  if (config.demoMode && config.messagingProvider !== 'demo') {
    throw new Error('DEMO_MODE=true only allows the demo messaging provider');
  }
  if (config.messagingProvider === 'demo') {
    return createDemoMessagingProvider(deps.demoOutbox, deps.now);
  }
  const provider = createRealProvider(config.messagingProvider);
  return config.nodeEnv === 'production'
    ? provider
    : withRecipientAllowlist(provider, config.devAllowedRecipients);
}

export type { MessagingProvider, OutgoingMessage, SendResult } from './provider';

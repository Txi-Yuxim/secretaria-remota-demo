import type { MessagingProvider } from './provider';

/**
 * While MESSAGING_ALLOWLIST_ENABLED is on (the default), real providers may only reach recipients
 * in DEV_ALLOWED_RECIPIENTS (CLAUDE.md rule 7). Anything else is blocked before the provider.
 */
export function withRecipientAllowlist(
  provider: MessagingProvider,
  allowed: readonly string[],
): MessagingProvider {
  const allowedSet = new Set(allowed.map((recipient) => recipient.trim().toLowerCase()));
  return {
    name: provider.name,
    async send(message) {
      if (!allowedSet.has(message.to.trim().toLowerCase())) {
        return { status: 'blocked', error: 'Recipient not in DEV_ALLOWED_RECIPIENTS' };
      }
      return provider.send(message);
    },
  };
}

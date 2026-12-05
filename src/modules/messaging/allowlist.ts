import type { MessagingProvider, SendResult } from './provider';

/** What a blocked send returns: the same for every provider and adapter. */
export const NOT_ALLOWED: SendResult = {
  status: 'blocked',
  error: 'Recipient not in DEV_ALLOWED_RECIPIENTS',
};

/** Whether a recipient is in DEV_ALLOWED_RECIPIENTS (compared trimmed, without case). */
export function recipientAllowed(allowed: readonly string[]): (to: string) => boolean {
  const allowedSet = new Set(allowed.map((recipient) => recipient.trim().toLowerCase()));
  return (to) => allowedSet.has(to.trim().toLowerCase());
}

/**
 * While MESSAGING_ALLOWLIST_ENABLED is on (the default), real providers may only reach recipients
 * in DEV_ALLOWED_RECIPIENTS (CLAUDE.md rule 7). Anything else is blocked before the provider.
 */
export function withRecipientAllowlist(
  provider: MessagingProvider,
  allowed: readonly string[],
): MessagingProvider {
  const isAllowed = recipientAllowed(allowed);
  return {
    name: provider.name,
    async send(message) {
      if (!isAllowed(message.to)) return NOT_ALLOWED;
      return provider.send(message);
    },
  };
}

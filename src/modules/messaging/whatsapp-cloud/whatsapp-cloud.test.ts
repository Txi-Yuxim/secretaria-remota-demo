import { describe, expect, it } from 'vitest';
import { createMessagingProvider } from '../index';
import { createInMemoryOutbox } from '../providers/demo';
import { serviceWindowOpen, SERVICE_WINDOW_MS } from './adapter';
import { CONTRACT_CONFIG, describeWhatsAppCloudContract } from './contract.testkit';
import { createFakeWhatsAppCloud } from './fake';

describeWhatsAppCloudContract('in-memory fake', () => {
  const fake = createFakeWhatsAppCloud(CONTRACT_CONFIG);
  return {
    adapter: fake,
    apiCallCount: () => fake.calls.length,
    failNextCall: () => fake.failNextCall(),
  };
});

describe('24 h service window', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  it('is open up to exactly 24 h after the last message, and closed without one', () => {
    expect(serviceWindowOpen(new Date(now.getTime() - SERVICE_WINDOW_MS), now)).toBe(true);
    expect(serviceWindowOpen(new Date(now.getTime() - SERVICE_WINDOW_MS - 1), now)).toBe(false);
    expect(serviceWindowOpen(null, now)).toBe(false);
  });
});

describe('the real WhatsApp Cloud adapter', () => {
  it('does not exist yet (M4): choosing it fails loudly instead of sending', () => {
    expect(() =>
      createMessagingProvider(
        {
          demoMode: false,
          messagingProvider: 'whatsapp-cloud',
          devAllowedRecipients: [],
          messagingAllowlistEnabled: true,
        },
        { demoOutbox: createInMemoryOutbox(), now: () => new Date() },
      ),
    ).toThrow(/not implemented/);
  });
});

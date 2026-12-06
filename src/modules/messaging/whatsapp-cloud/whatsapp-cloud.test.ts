import { describe, expect, it } from 'vitest';
import { createMessagingProvider } from '../index';
import { createInMemoryOutbox } from '../providers/demo';
import { serviceWindowOpen, SERVICE_WINDOW_MS } from './adapter';
import { CONTRACT_CONFIG, describeWhatsAppCloudContract } from './contract.testkit';
import { createFakeWhatsAppCloud } from './fake';
import { createWhatsAppCloudAdapter } from './index';

describeWhatsAppCloudContract('in-memory fake', () => {
  const fake = createFakeWhatsAppCloud(CONTRACT_CONFIG);
  return {
    adapter: fake,
    apiCallCount: () => fake.calls.length,
    failNextCall: () => fake.failNextCall(),
    withAllowlist: (allowed) =>
      createWhatsAppCloudAdapter(
        { demoMode: false, messagingAllowlistEnabled: true, devAllowedRecipients: allowed },
        { build: () => fake },
      ),
  };
});

describe('createWhatsAppCloudAdapter, the only way to build the adapter', () => {
  const template = {
    to: '+5500900000002',
    templateName: 'lembrete_consulta',
    languageCode: 'pt_BR',
    parameters: ['08/12'],
    idempotencyKey: 'k-1',
  };

  it('filters by DEV_ALLOWED_RECIPIENTS while MESSAGING_ALLOWLIST_ENABLED is on', async () => {
    const fake = createFakeWhatsAppCloud(CONTRACT_CONFIG);
    const adapter = createWhatsAppCloudAdapter(
      { demoMode: false, messagingAllowlistEnabled: true, devAllowedRecipients: [] },
      { build: () => fake },
    );
    expect(await adapter.sendTemplate(template)).toMatchObject({ status: 'blocked' });
    expect(fake.calls).toHaveLength(0);
  });

  it('sends to anyone only when the allowlist is switched off (production)', async () => {
    const fake = createFakeWhatsAppCloud(CONTRACT_CONFIG);
    const adapter = createWhatsAppCloudAdapter(
      { demoMode: false, messagingAllowlistEnabled: false, devAllowedRecipients: [] },
      { build: () => fake },
    );
    expect(await adapter.sendTemplate(template)).toMatchObject({ status: 'sent' });
  });

  it.each([true, false])(
    'refuses DEMO_MODE=true (allowlist on: %s): the demo never sends anything (rule 9)',
    (messagingAllowlistEnabled) => {
      const fake = createFakeWhatsAppCloud(CONTRACT_CONFIG);
      expect(() =>
        createWhatsAppCloudAdapter(
          { demoMode: true, messagingAllowlistEnabled, devAllowedRecipients: [template.to] },
          { build: () => fake },
        ),
      ).toThrow(/DEMO_MODE/);
    },
  );

  it('has no real adapter yet (M4): building one fails loudly', () => {
    expect(() =>
      createWhatsAppCloudAdapter({
        demoMode: false,
        messagingAllowlistEnabled: true,
        devAllowedRecipients: [],
      }),
    ).toThrow(/not implemented/);
  });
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

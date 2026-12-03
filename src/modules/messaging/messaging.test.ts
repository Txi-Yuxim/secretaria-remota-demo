import { describe, expect, it, vi } from 'vitest';
import { withRecipientAllowlist } from './allowlist';
import { createMessagingProvider } from './index';
import type { MessagingProvider, OutgoingMessage } from './provider';
import { createInMemoryOutbox } from './providers/demo';

const message: OutgoingMessage = {
  channel: 'whatsapp',
  to: '+5500900000001',
  templateKey: 'reminder_day_before',
  body: 'Lembrete: consulta amanhã às 14:00.',
  idempotencyKey: 'appt-1:reminder_day_before',
};
const now = () => new Date('2026-12-03T12:00:00Z');

describe('demo messaging provider', () => {
  it('never sends: it records the message in the simulated outbox', async () => {
    const outbox = createInMemoryOutbox();
    const provider = createMessagingProvider(
      {
        demoMode: true,
        nodeEnv: 'production',
        messagingProvider: 'demo',
        devAllowedRecipients: [],
      },
      { demoOutbox: outbox, now },
    );
    const result = await provider.send(message);
    expect(result.status).toBe('simulated');
    expect(outbox.entries).toEqual([{ ...message, createdAt: now() }]);
  });

  it('does not record the same idempotency key twice', async () => {
    const outbox = createInMemoryOutbox();
    const provider = createMessagingProvider(
      { demoMode: true, nodeEnv: 'test', messagingProvider: 'demo', devAllowedRecipients: [] },
      { demoOutbox: outbox, now },
    );
    await provider.send(message);
    await provider.send(message);
    expect(outbox.entries).toHaveLength(1);
  });

  it('refuses any other provider in demo mode', () => {
    expect(() =>
      createMessagingProvider(
        {
          demoMode: true,
          nodeEnv: 'production',
          messagingProvider: 'whatsapp-cloud',
          devAllowedRecipients: [],
        },
        { demoOutbox: createInMemoryOutbox(), now },
      ),
    ).toThrow(/only allows the demo/);
  });
});

describe('recipient allowlist', () => {
  function fakeProvider(): MessagingProvider & { send: ReturnType<typeof vi.fn> } {
    return {
      name: 'email',
      send: vi.fn(async () => ({ status: 'sent' as const, externalId: 'x' })),
    };
  }

  it('blocks recipients outside DEV_ALLOWED_RECIPIENTS without calling the provider', async () => {
    const inner = fakeProvider();
    const guarded = withRecipientAllowlist(inner, ['+5500900000002']);
    await expect(guarded.send(message)).resolves.toEqual({
      status: 'blocked',
      error: expect.any(String),
    });
    expect(inner.send).not.toHaveBeenCalled();
  });

  it('lets allowed recipients through', async () => {
    const inner = fakeProvider();
    const guarded = withRecipientAllowlist(inner, [' +5500900000001 ']);
    await expect(guarded.send(message)).resolves.toMatchObject({ status: 'sent' });
  });

  it('blocks everyone when the list is empty', async () => {
    const inner = fakeProvider();
    await expect(withRecipientAllowlist(inner, []).send(message)).resolves.toMatchObject({
      status: 'blocked',
    });
  });
});

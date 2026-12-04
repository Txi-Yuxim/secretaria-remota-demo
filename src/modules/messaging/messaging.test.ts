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
        messagingProvider: 'demo',
        devAllowedRecipients: [],
        messagingAllowlistEnabled: true,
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
      {
        demoMode: true,
        messagingProvider: 'demo',
        devAllowedRecipients: [],
        messagingAllowlistEnabled: true,
      },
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
          messagingProvider: 'whatsapp-cloud',
          devAllowedRecipients: [],
          messagingAllowlistEnabled: false,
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

describe('allowlist switch (explicit setting, never NODE_ENV)', () => {
  function realProvider() {
    const send = vi.fn(async () => ({ status: 'sent' as const, externalId: 'x' }));
    return { send, build: () => ({ name: 'email' as const, send }) };
  }
  const base = { demoMode: false, messagingProvider: 'email' as const };

  it('guards a real provider while the switch is on, even with NODE_ENV=production', async () => {
    const previous = process.env.NODE_ENV;
    (process.env as Record<string, string>).NODE_ENV = 'production';
    try {
      const fake = realProvider();
      const provider = createMessagingProvider(
        { ...base, devAllowedRecipients: ['+5500900000002'], messagingAllowlistEnabled: true },
        { demoOutbox: createInMemoryOutbox(), now, realProvider: fake.build },
      );
      await expect(provider.send(message)).resolves.toMatchObject({ status: 'blocked' });
      expect(fake.send).not.toHaveBeenCalled();
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = previous;
    }
  });

  it('lets a real provider reach anyone only when the switch is explicitly off', async () => {
    const fake = realProvider();
    const provider = createMessagingProvider(
      { ...base, devAllowedRecipients: [], messagingAllowlistEnabled: false },
      { demoOutbox: createInMemoryOutbox(), now, realProvider: fake.build },
    );
    await expect(provider.send(message)).resolves.toMatchObject({ status: 'sent' });
    expect(fake.send).toHaveBeenCalledOnce();
  });
});

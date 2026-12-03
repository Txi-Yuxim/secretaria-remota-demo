import type { MessagingProvider, OutgoingMessage } from '../provider';

export interface DemoOutboxEntry extends OutgoingMessage {
  createdAt: Date;
}

/** Where the demo provider writes. In-memory for tests; the database-backed store comes with /demo/outbox (D3). */
export interface DemoOutbox {
  append(entry: DemoOutboxEntry): Promise<{ id: string; duplicate: boolean }>;
}

export function createInMemoryOutbox(): DemoOutbox & { entries: DemoOutboxEntry[] } {
  const entries: DemoOutboxEntry[] = [];
  return {
    entries,
    async append(entry) {
      const index = entries.findIndex((e) => e.idempotencyKey === entry.idempotencyKey);
      if (index >= 0) return { id: String(index), duplicate: true };
      entries.push(entry);
      return { id: String(entries.length - 1), duplicate: false };
    },
  };
}

/** Never sends anything: records the message in the simulated outbox. */
export function createDemoMessagingProvider(
  outbox: DemoOutbox,
  now: () => Date,
): MessagingProvider {
  return {
    name: 'demo',
    async send(message) {
      const { id } = await outbox.append({ ...message, createdAt: now() });
      return { status: 'simulated', externalId: `demo-${id}` };
    },
  };
}

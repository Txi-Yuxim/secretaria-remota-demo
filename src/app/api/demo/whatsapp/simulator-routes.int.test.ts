import { randomUUID } from 'node:crypto';
import { count } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_CHATBOT_SETTINGS } from '@/modules/chatbot/demo-content';
import { conversationMessages } from '@/modules/chatbot/schema';
import { getConfig, resetConfigCache } from '@/shared/config/env';
import { getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';
import { RATE_LIMITS } from '@/shared/rate-limit/policies';
import { POST as readPost } from './conversation/route';
import { POST as sendPost } from './messages/route';

/** The simulator's routes, called the way a browser (or an attacker) would. */

const APP = () => getConfig().appBaseUrl;
const PHONE = '+55 00 90000-0001';
let ipCounter = 0;

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(new URL(path, APP()), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: new URL(APP()).origin,
      'sec-fetch-site': 'same-origin',
      'x-forwarded-for': `198.51.100.${ipCounter}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const send = (text: string, headers: Record<string, string> = {}) =>
  sendPost(
    post('/api/demo/whatsapp/messages', { phone: PHONE, text, messageId: randomUUID() }, headers),
  );

async function stored() {
  const [row] = await getDb().select({ n: count() }).from(conversationMessages);
  return row!.n;
}

beforeEach(async () => {
  ipCounter += 1;
  await seedDemo(getDb(), { demoMode: true });
});

describe('WhatsApp simulator routes', () => {
  it('sends a message to the real chatbot and returns the chat as the phone shows it', async () => {
    const response = await send('oi');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0]).toMatchObject({ from: 'patient', body: 'oi' });
    expect(body.messages[1]).toMatchObject({ from: 'practice', byBot: true });
    expect(body.messages[1].body).toContain('1. Marcar consulta');

    const read = await readPost(post('/api/demo/whatsapp/conversation', { phone: PHONE }));
    expect((await read.json()).messages).toHaveLength(2);
  });

  it('refuses another origin before touching the database', async () => {
    const response = await send('oi', {
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
    });
    expect(response.status).toBe(403);
    expect(await stored()).toBe(0);
  });

  it.each([
    ['a real number', { phone: '+55 11 91234-5678', text: 'oi' }, 'invalid_phone'],
    ['a real phone in the text', { phone: PHONE, text: 'liga no (11) 91234-5678' }, 'real_data'],
  ])('refuses %s, with a message for the page, and stores nothing', async (_l, input, code) => {
    const response = await sendPost(
      post('/api/demo/whatsapp/messages', { ...input, messageId: randomUUID() }),
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      ok: false,
      error: code,
      message: expect.any(String),
    });
    expect(await stored()).toBe(0);
  });

  it('refuses a body that does not fit (no message id)', async () => {
    const response = await sendPost(
      post('/api/demo/whatsapp/messages', { phone: PHONE, text: 'oi' }),
    );
    expect(response.status).toBe(422);
  });

  it.each([
    ['plain letters', 'conta '.repeat(900)],
    ['letters of 2 bytes', 'ação '.repeat(1100)],
  ])(
    'never refuses a long message (%s) for its size before looking for an emergency',
    async (_l, filler) => {
      const text = `${filler}estou com dor no peito`;
      expect(new TextEncoder().encode(text).length).toBeGreaterThan(4 * 1024);
      const response = await send(text);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.messages.at(-1)).toMatchObject({
        from: 'practice',
        body: DEMO_CHATBOT_SETTINGS.emergencyText,
      });
    },
  );

  it('still refuses a body far beyond what WhatsApp sends (4096 letters)', async () => {
    const response = await send('a'.repeat(40 * 1024));
    expect(response.status).toBe(413);
    expect(await stored()).toBe(0);
  });

  it('limits messages per IP', async () => {
    const { limit } = RATE_LIMITS.demoChatSend;
    for (let i = 0; i < limit; i++) expect((await send('oi')).status).toBe(200);
    const over = await send('oi');
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).toMatch(/^\d+$/);
  });

  it('does not exist outside the demo', async () => {
    const previous = process.env.DEMO_MODE;
    const provider = process.env.MESSAGING_PROVIDER;
    process.env.DEMO_MODE = 'false';
    process.env.MESSAGING_PROVIDER = 'email';
    resetConfigCache();
    try {
      expect((await send('oi')).status).toBe(404);
      expect(
        (await readPost(post('/api/demo/whatsapp/conversation', { phone: PHONE }))).status,
      ).toBe(404);
      expect(await stored()).toBe(0);
    } finally {
      process.env.DEMO_MODE = previous;
      process.env.MESSAGING_PROVIDER = provider;
      resetConfigCache();
    }
  });
});

import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { WhatsAppCloudAdapter, WhatsAppCloudConfig } from './adapter';

/**
 * The contract every WhatsApp Cloud adapter must pass (CLAUDE.md, section 8). Today it runs
 * against the in-memory fake; the real adapter (M4) runs it too, against a mocked Meta API.
 * Values are short, obviously fake strings: nothing here is a real token.
 */

export const CONTRACT_CONFIG: WhatsAppCloudConfig = {
  phoneNumberId: 'numero-falso-1',
  businessAccountId: 'conta-falsa-1',
  accessToken: 'token-falso',
  appSecret: 'segredo-falso',
  webhookVerifyToken: 'verificacao-falsa',
};

export interface ContractHarness {
  adapter: WhatsAppCloudAdapter;
  /** How many requests reached the API (mocked). */
  apiCallCount(): number;
  /** The next API request fails as Meta would. */
  failNextCall(): void;
  /**
   * The same adapter (same API, same call count) as the app builds it with
   * MESSAGING_ALLOWLIST_ENABLED on: through `createWhatsAppCloudAdapter`, the only factory.
   */
  withAllowlist(allowed: string[]): WhatsAppCloudAdapter;
}

const NOW = new Date('2026-12-07T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 60 * 60_000);

const sign = (body: string, secret = CONTRACT_CONFIG.appSecret) =>
  `sha256=${createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`;

/** A webhook body as Meta sends it, for `phoneNumberId`. */
export function webhookBody(value: Record<string, unknown>, phoneNumberId = 'numero-falso-1') {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'conta-falsa-1',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5500900000099', phone_number_id: phoneNumberId },
              ...value,
            },
          },
        ],
      },
    ],
  };
}

const textFrom = (id: string, body: string) => ({
  contacts: [{ profile: { name: 'Paciente Teste' }, wa_id: '5500900000001' }],
  messages: [{ from: '5500900000001', id, timestamp: '1796644800', type: 'text', text: { body } }],
});

export function describeWhatsAppCloudContract(name: string, make: () => ContractHarness): void {
  describe(`WhatsApp Cloud adapter contract: ${name}`, () => {
    const template = {
      to: '+5500900000001',
      templateName: 'lembrete_consulta',
      languageCode: 'pt_BR',
      parameters: ['08/12', '14:00', 'Dra. Exemplo', 'https://app.example.com/consulta/x'],
      idempotencyKey: 'consulta-1:lembrete',
    };

    it('sends an approved template and returns its message id', async () => {
      const h = make();
      const result = await h.adapter.sendTemplate(template);
      expect(result).toEqual({ status: 'sent', externalId: expect.any(String) });
      expect(h.apiCallCount()).toBe(1);
    });

    it('sends the same idempotency key only once (each message costs money)', async () => {
      const h = make();
      const first = await h.adapter.sendTemplate(template);
      const second = await h.adapter.sendTemplate(template);
      expect(second).toEqual(first);
      expect(h.apiCallCount()).toBe(1);
    });

    it('refuses a recipient that is not E.164, without calling the API', async () => {
      const h = make();
      const result = await h.adapter.sendTemplate({ ...template, to: '00 90000-0001' });
      expect(result).toEqual({ status: 'failed', error: 'invalid_recipient' });
      expect(h.apiCallCount()).toBe(0);
    });

    it('sends free text inside the 24 h window', async () => {
      const h = make();
      const result = await h.adapter.sendText({
        to: '+5500900000001',
        body: 'Olá! Aqui é do consultório.',
        idempotencyKey: 'conversa-1:1',
        lastInboundAt: hoursAgo(23),
        now: NOW,
      });
      expect(result).toMatchObject({ status: 'sent' });
    });

    it.each([
      ['more than 24 h ago', hoursAgo(25)],
      ['never', null],
    ])(
      'refuses free text when the patient last wrote %s, without calling the API',
      async (_l, last) => {
        const h = make();
        const result = await h.adapter.sendText({
          to: '+5500900000001',
          body: 'Olá!',
          idempotencyKey: 'conversa-1:2',
          lastInboundAt: last,
          now: NOW,
        });
        expect(result).toEqual({ status: 'failed', error: 'window_closed' });
        expect(h.apiCallCount()).toBe(0);
      },
    );

    it('turns an API failure into a short code, without throwing or showing the token', async () => {
      const h = make();
      h.failNextCall();
      const result = await h.adapter.sendTemplate(template);
      expect(result.status).toBe('failed');
      expect(JSON.stringify(result)).not.toContain(CONTRACT_CONFIG.accessToken);
      // A later attempt with the same key goes through (the failure was not recorded as sent).
      await expect(h.adapter.sendTemplate(template)).resolves.toMatchObject({ status: 'sent' });
    });

    it('accepts a webhook body signed with the app secret', () => {
      const body = JSON.stringify(webhookBody(textFrom('wamid.teste-1', 'oi')));
      expect(make().adapter.verifySignature(body, sign(body))).toBe(true);
    });

    type Tamper = (body: string) => readonly [string, string | null];
    it.each<readonly [string, Tamper]>([
      ['a changed body', (body: string) => [`${body} `, sign(body)]],
      ['another secret', (body: string) => [body, sign(body, 'outro-segredo')]],
      ['no header', (body: string) => [body, null]],
      ['a malformed header', (body: string) => [body, 'sha256=xyz']],
      ['the hash without its prefix', (body: string) => [body, sign(body).slice(7)]],
    ])('refuses a webhook body with %s', (_l, tamper) => {
      const [body, header] = tamper(JSON.stringify(webhookBody(textFrom('wamid.teste-1', 'oi'))));
      expect(make().adapter.verifySignature(body, header)).toBe(false);
    });

    it("answers Meta's subscription check only with the right token", () => {
      const { adapter } = make();
      const ok = { mode: 'subscribe', token: CONTRACT_CONFIG.webhookVerifyToken, challenge: '42' };
      expect(adapter.verifySubscription(ok)).toBe('42');
      expect(adapter.verifySubscription({ ...ok, token: 'verificacao-errada' })).toBeNull();
      expect(adapter.verifySubscription({ ...ok, mode: 'unsubscribe' })).toBeNull();
      expect(adapter.verifySubscription({ ...ok, token: null })).toBeNull();
    });

    it('reads a text message: id, sender in E.164, text and time', () => {
      const events = make().adapter.parseWebhook(webhookBody(textFrom('wamid.teste-1', 'oi')));
      expect(events).toEqual([
        {
          kind: 'message',
          externalId: 'wamid.teste-1',
          from: '+5500900000001',
          text: 'oi',
          receivedAt: new Date(1796644800 * 1000),
        },
      ]);
    });

    it('marks messages it cannot read (audio, image) as unsupported', () => {
      const events = make().adapter.parseWebhook(
        webhookBody({
          messages: [
            { from: '5500900000001', id: 'wamid.teste-2', timestamp: '1796644800', type: 'audio' },
          ],
        }),
      );
      expect(events).toEqual([
        expect.objectContaining({ kind: 'unsupported', externalId: 'wamid.teste-2' }),
      ]);
    });

    it('reads delivery statuses', () => {
      const events = make().adapter.parseWebhook(
        webhookBody({
          statuses: [{ id: 'wamid.teste-3', status: 'delivered', timestamp: '1796644800' }],
        }),
      );
      expect(events).toEqual([
        expect.objectContaining({
          kind: 'status',
          externalId: 'wamid.teste-3',
          status: 'delivered',
        }),
      ]);
    });

    it("ignores events for another account's number", () => {
      const body = webhookBody(textFrom('wamid.teste-4', 'oi'), 'outro-numero-falso');
      expect(make().adapter.parseWebhook(body)).toEqual([]);
    });

    it.each([null, 'texto', {}, { object: 'page', entry: [] }, webhookBody({ messages: [{}] })])(
      'returns no events for a malformed body (%#), without throwing',
      (body) => {
        expect(make().adapter.parseWebhook(body)).toEqual([]);
      },
    );

    it('with the allowlist on, blocks a recipient outside it without calling the API (rule 7)', async () => {
      const h = make();
      const adapter = h.withAllowlist(['+5500900000001']);
      const outside = '+5500900000002';
      expect(await adapter.sendTemplate({ ...template, to: outside })).toEqual({
        status: 'blocked',
        error: 'Recipient not in DEV_ALLOWED_RECIPIENTS',
      });
      expect(
        await adapter.sendText({
          to: outside,
          body: 'Olá!',
          idempotencyKey: 'conversa-2:1',
          lastInboundAt: hoursAgo(1),
          now: NOW,
        }),
      ).toEqual({ status: 'blocked', error: 'Recipient not in DEV_ALLOWED_RECIPIENTS' });
      expect(h.apiCallCount()).toBe(0);
      expect(await adapter.sendTemplate(template)).toMatchObject({ status: 'sent' });
      expect(h.apiCallCount()).toBe(1);
    });
  });
}

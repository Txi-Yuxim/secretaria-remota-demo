import { describe, expect, it } from 'vitest';
import { clientIpFrom, isAuthorizedBearer, isSameOriginRequest, readJsonBody } from './request';

const APP = 'https://demo.example.com';

describe('isSameOriginRequest', () => {
  const check = (headers: Record<string, string>) => isSameOriginRequest(new Headers(headers), APP);

  it('accepts the app origin', () => {
    expect(check({ origin: APP })).toBe(true);
    expect(check({ origin: APP, 'sec-fetch-site': 'same-origin' })).toBe(true);
  });

  it('accepts the host the request was sent to (e.g. a preview address)', () => {
    expect(check({ origin: 'https://preview.example.net', host: 'preview.example.net' })).toBe(
      true,
    );
    expect(
      check({
        origin: 'https://preview.example.net',
        host: 'internal:3000',
        'x-forwarded-host': 'preview.example.net',
      }),
    ).toBe(true);
  });

  it.each([
    ['another site', { origin: 'https://evil.example.org', host: 'demo.example.com' }],
    ['a look-alike host', { origin: 'https://demo.example.com.evil.example' }],
    ['another port', { origin: 'https://demo.example.com:8443', host: 'demo.example.com' }],
    ['http instead of https', { origin: 'http://demo.example.com' }],
    ['no Origin header', { host: 'demo.example.com' }],
    ['an opaque origin', { origin: 'null', host: 'demo.example.com' }],
    ['a malformed origin', { origin: 'not a url', host: 'demo.example.com' }],
    ['the browser saying cross-site', { origin: APP, 'sec-fetch-site': 'cross-site' }],
    ['the browser saying same-site', { origin: APP, 'sec-fetch-site': 'same-site' }],
  ])('refuses %s', (_label, headers) => {
    expect(check(headers)).toBe(false);
  });
});

describe('clientIpFrom', () => {
  it('takes the first hop of X-Forwarded-For', () => {
    expect(clientIpFrom(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }))).toBe(
      '203.0.113.9',
    );
    expect(clientIpFrom(new Headers({ 'x-real-ip': '198.51.100.2' }))).toBe('198.51.100.2');
    expect(clientIpFrom(new Headers())).toBe('unknown');
  });
});

describe('readJsonBody', () => {
  const post = (body: string, headers: Record<string, string> = {}) =>
    new Request('https://demo.example.com/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });

  it('parses a small JSON body', async () => {
    await expect(readJsonBody(post('{"a":1}'), 100)).resolves.toEqual({
      ok: true,
      value: { a: 1 },
    });
  });

  it('refuses other content types (a plain HTML form cannot send JSON)', async () => {
    const request = post('a=1', { 'content-type': 'application/x-www-form-urlencoded' });
    await expect(readJsonBody(request, 100)).resolves.toEqual({ ok: false, status: 415 });
  });

  it('refuses bodies over the limit, declared or not', async () => {
    const big = JSON.stringify({ a: 'x'.repeat(200) });
    await expect(readJsonBody(post(big), 100)).resolves.toEqual({ ok: false, status: 413 });
    const lying = post(big, { 'content-length': '10' });
    await expect(readJsonBody(lying, 100)).resolves.toEqual({ ok: false, status: 413 });
  });

  it('refuses malformed JSON', async () => {
    await expect(readJsonBody(post('{oops'), 100)).resolves.toEqual({ ok: false, status: 400 });
  });
});

describe('isAuthorizedBearer', () => {
  const strong = 'a'.repeat(20) + 'b'.repeat(12); // 32 characters

  it('accepts the exact secret of 32 or more characters', () => {
    expect(isAuthorizedBearer(`Bearer ${strong}`, strong)).toBe(true);
    expect(isAuthorizedBearer(`Bearer ${strong}x`, strong)).toBe(false);
    expect(isAuthorizedBearer(strong, strong)).toBe(false);
  });

  it('never accepts a secret shorter than 32 characters, even when it matches', () => {
    // The start checks refuse such a secret too; this holds even if they did not run.
    const short = strong.slice(1);
    expect(isAuthorizedBearer(`Bearer ${short}`, short)).toBe(false);
  });

  it('never accepts an unset or empty secret', () => {
    expect(isAuthorizedBearer('Bearer ', '')).toBe(false);
    expect(isAuthorizedBearer('Bearer x', undefined)).toBe(false);
    expect(isAuthorizedBearer(null, strong)).toBe(false);
  });
});

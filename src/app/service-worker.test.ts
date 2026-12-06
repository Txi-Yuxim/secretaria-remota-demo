import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/**
 * public/sw.js, run in a sandbox with fake browser APIs: what it caches and what it never does.
 */
const SOURCE = readFileSync('public/sw.js', 'utf8');
const ORIGIN = 'https://demo.example.com';

function loadWorker() {
  const listeners = new Map<string, (event: unknown) => void>();
  const stored = new Map<string, Response>();
  const fetched: string[] = [];
  const cache = {
    match: async (request: Request) => stored.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => void stored.set(request.url, response),
    keys: async () => [...stored.keys()].map((url) => new Request(url)),
    delete: async (request: Request) => stored.delete(request.url),
  };
  const context = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        listeners.set(type, listener),
      skipWaiting: () => undefined,
      clients: { claim: async () => undefined },
    },
    caches: { open: async () => cache, keys: async () => ['static-v1'], delete: async () => true },
    fetch: async (request: Request) => {
      fetched.push(request.url);
      if (request.url.includes('/offline')) throw new TypeError('Failed to fetch');
      return Object.defineProperty(new Response('ok', { status: 200 }), 'type', {
        value: 'basic',
      });
    },
    URL,
    Request,
    Response,
  };
  runInNewContext(SOURCE, context);

  /** Dispatches a fetch; returns the response the worker chose, or null for "not handled". */
  async function dispatch(path: string, init: { method?: string; mode?: string } = {}) {
    const answer: { response?: Promise<Response> } = {};
    const request = Object.assign(new Request(`${ORIGIN}${path}`, { method: init.method }), {});
    Object.defineProperty(request, 'mode', { value: init.mode ?? 'cors' });
    listeners.get('fetch')!({
      request,
      respondWith: (p: Promise<Response>) => (answer.response = p),
    });
    return answer.response ? await answer.response : null;
  }
  return { dispatch, stored, fetched };
}

describe('service worker', () => {
  it('caches immutable static files and serves them again from the cache', async () => {
    const worker = loadWorker();
    expect((await worker.dispatch('/_next/static/chunks/app.js'))?.status).toBe(200);
    expect((await worker.dispatch('/_next/static/chunks/app.js'))?.status).toBe(200);
    expect(worker.fetched).toHaveLength(1);
    await worker.dispatch('/icons/icon-192.png');
    expect([...worker.stored.keys()]).toEqual([
      `${ORIGIN}/_next/static/chunks/app.js`,
      `${ORIGIN}/icons/icon-192.png`,
    ]);
  });

  it.each([
    '/painel',
    '/painel/pacientes',
    '/consulta/token-falso-123',
    '/lista-de-espera/token-falso-123',
    '/agendar',
    '/demo/outbox',
    '/api/public/bookings',
    '/manifest.webmanifest',
  ])('never stores %s', async (path) => {
    const worker = loadWorker();
    await worker.dispatch(path, { mode: 'navigate' });
    await worker.dispatch(path);
    await worker.dispatch(path, { method: 'POST' });
    expect(worker.stored.size).toBe(0);
  });

  it('leaves API calls and actions to the browser, and only answers navigations', async () => {
    const worker = loadWorker();
    expect(await worker.dispatch('/api/demo/whatsapp/messages', { method: 'POST' })).toBeNull();
    expect(await worker.dispatch('/painel', { method: 'POST' })).toBeNull();
    expect((await worker.dispatch('/painel', { mode: 'navigate' }))?.status).toBe(200);
  });

  it('shows the offline notice when a page cannot load, without caching it', async () => {
    const worker = loadWorker();
    const response = await worker.dispatch('/offline', { mode: 'navigate' });
    expect(response?.status).toBe(503);
    expect(await response?.text()).toContain('Sem conexão');
    expect(worker.stored.size).toBe(0);
  });
});

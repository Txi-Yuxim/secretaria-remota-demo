// Service worker da Secretária Remota (DEMO): só o necessário para o app ser instalável.
// Guarda em cache apenas arquivos estáticos e imutáveis (/_next/static/ e /icons/).
// Nunca guarda páginas, respostas de API, o painel ou os links de consulta: tudo isso vai
// sempre à rede. Sem conexão, uma página só avisa que é preciso estar on-line.
const CACHE = 'static-v1';
const MAX_ENTRIES = 300;
const CACHEABLE = [/^\/_next\/static\//, /^\/icons\//];

const OFFLINE_HTML =
  '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>Sem conexão</title></head><body style="font-family:sans-serif;padding:2rem">' +
  '<h1>Sem conexão</h1><p>A Secretária Remota precisa de internet. Confira a conexão e tente de novo.</p>' +
  '</body></html>';

function isCacheable(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.search) return false;
  return CACHEABLE.some((pattern) => pattern.test(url.pathname));
}

async function trim(cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await cache.delete(key);
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === 'basic') {
    await cache.put(request, response.clone());
    await trim(cache);
  }
  return response;
}

function offline() {
  return new Response(OFFLINE_HTML, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (isCacheable(request)) {
    event.respondWith(cacheFirst(request));
  } else if (request.mode === 'navigate') {
    // Straight to the network, never stored: only the offline notice when it fails.
    event.respondWith(fetch(request).catch(offline));
  }
  // Anything else (API, actions, RSC payloads): the browser's normal path, no cache here.
});

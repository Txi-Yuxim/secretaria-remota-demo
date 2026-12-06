import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Plain Web `Request`/`Headers` helpers for route handlers. Nothing here depends on Next.js
 * request context, so the public API routes can be tested by calling them with a `Request`.
 */

/**
 * Client IP: first hop of X-Forwarded-For, as set by Vercel or by Caddy in production (the app
 * port is never exposed, so only the proxy can set it; see docs/MIGRATION.md).
 */
export function clientIpFrom(headers: Headers): string {
  return (
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

/**
 * CSRF check for public POST routes that are not server actions (CLAUDE.md, section 9).
 * The browser always sends `Origin` on a cross-site POST and the page cannot forge it. Accepted:
 * the app's own origin (APP_BASE_URL) or the host the request was sent to, like Next.js does
 * for server actions. A missing Origin is refused (every current browser sends it on fetch
 * POST), and so is a request the browser itself labels as coming from another site.
 */
export function isSameOriginRequest(headers: Headers, appBaseUrl: string): boolean {
  const fetchSite = headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') return false;

  const origin = headers.get('origin');
  if (!origin || origin === 'null') return false;
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  if (originUrl.origin === new URL(appBaseUrl).origin) return true;
  const host = headers.get('x-forwarded-host')?.split(',')[0]?.trim() || headers.get('host');
  return !!host && originUrl.host === host;
}

export type BodyResult = { ok: true; value: unknown } | { ok: false; status: 413 | 415 | 400 };

/** Reads a JSON body of at most `maxBytes`, without buffering more than that. */
export async function readJsonBody(request: Request, maxBytes: number): Promise<BodyResult> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\s*(;|$)/i.test(type)) return { ok: false, status: 415 };
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > maxBytes) return { ok: false, status: 413 };
  if (!request.body) return { ok: false, status: 400 };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return { ok: false, status: 413 };
    }
    chunks.push(value);
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { ok: false, status: 400 };
  }
}

/** JSON response that is never cached (answers carry links and booking state). */
export function jsonResponse(status: number, body: unknown, headers: HeadersInit = {}): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

/** Shortest bearer secret ever accepted; the start checks refuse shorter ones too (startup.ts). */
export const MIN_BEARER_SECRET_LENGTH = 32;

/**
 * `Authorization: Bearer <secret>`, compared in constant time (hashes of equal length). An unset,
 * empty or short secret (under 32 characters) never matches, even if the start checks did not run.
 */
export function isAuthorizedBearer(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < MIN_BEARER_SECRET_LENGTH || !header) return false;
  const match = /^Bearer (.+)$/.exec(header.trim());
  if (!match) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(match[1]!), digest(secret));
}

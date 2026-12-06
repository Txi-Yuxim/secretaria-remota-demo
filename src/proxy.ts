import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy, newNonce } from '@/shared/http/security-headers';

/**
 * Runs before every page: a fresh CSP nonce per request (Next.js puts it on its scripts), and
 * `X-Robots-Tag: noindex` in the demo, on top of the robots meta tag and robots.txt.
 */
export function proxy(request: NextRequest) {
  const csp = contentSecurityPolicy({
    nonce: newNonce(),
    development: process.env.NODE_ENV === 'development',
    https: (process.env.APP_BASE_URL ?? '').startsWith('https://'),
  });
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  // Same reading as DEMO_MODE elsewhere; only the exact "true" turns it on.
  if (process.env.DEMO_MODE === 'true') response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not API routes (JSON, own policy), static files, the icons or the worker.
      source: '/((?!api/|_next/static|_next/image|favicon.ico|icons/|sw.js).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};

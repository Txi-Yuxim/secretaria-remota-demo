import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, newNonce, STATIC_SECURITY_HEADERS } from './security-headers';

function directives(csp: string): Map<string, string> {
  return new Map(
    csp.split(';').map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name!, values.join(' ')];
    }),
  );
}

describe('contentSecurityPolicy', () => {
  it('only lets scripts with the nonce run, and nothing frame the app', () => {
    const csp = directives(
      contentSecurityPolicy({ nonce: 'abc', development: false, https: true }),
    );
    expect(csp.get('script-src')).toBe("'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp.get('style-src')).toBe("'self' 'nonce-abc'");
    expect(csp.get('object-src')).toBe("'none'");
    expect(csp.get('frame-ancestors')).toBe("'none'");
    expect(csp.get('form-action')).toBe("'self'");
    expect(csp.get('base-uri')).toBe("'self'");
    expect(csp.has('upgrade-insecure-requests')).toBe(true);
    for (const value of csp.values()) {
      expect(value).not.toContain("'unsafe-inline'");
      expect(value).not.toContain("'unsafe-eval'");
      expect(value).not.toContain('*');
    }
  });

  it('allows eval and inline styles only in development, and no upgrade over plain http', () => {
    const csp = directives(
      contentSecurityPolicy({ nonce: 'abc', development: true, https: false }),
    );
    expect(csp.get('script-src')).toContain("'unsafe-eval'");
    expect(csp.get('style-src')).toBe("'self' 'unsafe-inline'");
    expect(csp.has('upgrade-insecure-requests')).toBe(false);
  });

  it('makes a different, unguessable nonce each time', () => {
    const nonces = new Set(Array.from({ length: 50 }, newNonce));
    expect(nonces.size).toBe(50);
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });
});

describe('static security headers', () => {
  it('forbid framing, sniffing and powerful browser features', () => {
    const headers = Object.fromEntries(STATIC_SECURITY_HEADERS.map((h) => [h.key, h.value]));
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Permissions-Policy']).toContain('camera=()');
    expect(headers['Strict-Transport-Security']).toMatch(/max-age=\d{8}/);
    expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
  });
});

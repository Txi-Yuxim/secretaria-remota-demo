import type { NextConfig } from 'next';
import {
  API_CONTENT_SECURITY_POLICY,
  STATIC_SECURITY_HEADERS,
} from './src/shared/http/security-headers';

const nextConfig: NextConfig = {
  // Self-contained server for the Docker image (production on a VPS).
  output: 'standalone',
  poweredByHeader: false,
  async headers() {
    return [
      // Pages get their Content-Security-Policy, with a nonce, from src/proxy.ts.
      { source: '/:path*', headers: [...STATIC_SECURITY_HEADERS] },
      {
        source: '/api/:path*',
        headers: [{ key: 'Content-Security-Policy', value: API_CONTENT_SECURITY_POLICY }],
      },
      // The service worker must never be cached, or an update would never arrive.
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;

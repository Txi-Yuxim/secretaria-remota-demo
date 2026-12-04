import type { MetadataRoute } from 'next';
import { demoModeFromEnv } from '@/shared/config/env';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return demoModeFromEnv()
    ? { rules: { userAgent: '*', disallow: '/' } }
    : { rules: { userAgent: '*', allow: '/', disallow: ['/painel', '/api', '/consulta'] } };
}

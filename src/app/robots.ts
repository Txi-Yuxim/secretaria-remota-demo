import type { MetadataRoute } from 'next';
import { isDemoModeFromEnv } from '@/shared/config/env';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return isDemoModeFromEnv()
    ? { rules: { userAgent: '*', disallow: '/' } }
    : { rules: { userAgent: '*', allow: '/', disallow: ['/painel', '/api'] } };
}

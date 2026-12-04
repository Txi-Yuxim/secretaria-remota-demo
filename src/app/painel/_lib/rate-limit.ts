import { getClientIp } from '@/modules/auth/next';
import { getConfig } from '@/shared/config/env';
import { systemClock } from '@/shared/clock';
import { hitRateLimit } from '@/shared/rate-limit/policies';

/**
 * Shared limit for every panel server action. In the demo the panel is open to anyone through
 * the quick login, so the limit is per IP (one visitor cannot slow down the others, who share
 * the same two fictitious users). Each action calls it right after `requireUser` (so only
 * signed-in requests are counted); a test checks.
 */
export async function panelActionLimited(): Promise<boolean> {
  const result = await hitRateLimit(
    'panelAction',
    await getClientIp(),
    systemClock.now(),
    getConfig(),
  );
  return !result.allowed;
}

export const RATE_LIMITED = {
  error: 'Muitas ações seguidas. Aguarde um minuto e tente de novo.',
} as const;

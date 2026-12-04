import { requireUser } from '@/modules/auth/next';
import { getInboxAlerts } from '@/modules/chatbot/conversations';
import { jsonResponse } from '@/shared/http/request';
import { PANEL_ROLES } from '../_lib/context';
import { panelPageLimited } from '../_lib/rate-limit';

/**
 * GET /painel/alertas: how many conversations wait for a person, and how many of them are
 * emergencies. Polled by the panel's alert banner, so the team sees an emergency without
 * reloading (CLAUDE.md, rule 4). Counts only, no patient data.
 */
export async function GET(): Promise<Response> {
  await requireUser(PANEL_ROLES);
  if (await panelPageLimited()) return jsonResponse(429, { error: 'rate_limited' });
  return jsonResponse(200, await getInboxAlerts());
}

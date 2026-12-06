'use server';

import { refresh } from 'next/cache';
import { requireUser } from '@/modules/auth/next';
import { parseChatbotSettingsForm, saveChatbotSettings } from '@/modules/chatbot/settings';
import { getConfig } from '@/shared/config/env';
import { actorOf, formFields, OWNER_ROLES, type FormState } from '../../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../../_lib/rate-limit';

/** The chatbot switch and the emergency texts: only the doctor (CLAUDE.md, section 9). */
export async function saveChatbotSettingsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(OWNER_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const fields = formFields(formData);
  const { demoMode, messagingProvider } = getConfig();
  const parsed = parseChatbotSettingsForm(fields, { demoMode, messagingProvider });
  if (!parsed.ok) return { error: parsed.error };
  await saveChatbotSettings(parsed.value, actorOf(user));
  refresh();
  return { ok: true, message: 'Atendimento automático salvo. Vale a partir da próxima mensagem.' };
}

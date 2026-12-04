'use server';

import { refresh } from 'next/cache';
import { requireUser } from '@/modules/auth/next';
import {
  parseSchedulingSettingsForm,
  saveSchedulingSettings,
} from '@/modules/settings/scheduling-settings';
import { actorOf, formFields, OWNER_ROLES, type FormState } from '../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../_lib/rate-limit';

/** Scheduling rules: only the doctor changes them (CLAUDE.md, section 9). */
export async function saveSchedulingSettingsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(OWNER_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const parsed = parseSchedulingSettingsForm(formFields(formData));
  if (!parsed.ok) return { error: parsed.error };
  await saveSchedulingSettings(parsed.value, actorOf(user));
  refresh();
  return { ok: true, message: 'Regras salvas. Valem a partir de agora.' };
}

'use server';

import { refresh } from 'next/cache';
import { requireUser } from '@/modules/auth/next';
import {
  addToWaitlist,
  removeFromWaitlist,
  WAITLIST_ERROR_MESSAGES,
  WaitlistError,
} from '@/modules/waitlist/service';
import {
  actorOf,
  formFields,
  PANEL_ROLES,
  panelNow,
  uuidOrNull,
  type FormState,
} from '../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../_lib/rate-limit';

function failure(error: unknown): FormState {
  if (error instanceof WaitlistError) return { error: WAITLIST_ERROR_MESSAGES[error.code] };
  throw error;
}

export async function addToWaitlistAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const fields = formFields(formData);
  const patientId = uuidOrNull(fields.patientId);
  if (!patientId) return { error: 'Escolha o paciente na lista.' };
  const serviceTypeId = uuidOrNull(fields.serviceTypeId);
  if (!serviceTypeId) return { error: 'Escolha o tipo de consulta.' };
  try {
    await addToWaitlist(
      { patientId, serviceTypeId, from: fields.from ?? '', to: fields.to ?? '' },
      { actor: actorOf(user), now: await panelNow() },
    );
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Paciente colocado na lista de espera.' };
}

export async function removeFromWaitlistAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: WAITLIST_ERROR_MESSAGES.not_found };
  try {
    await removeFromWaitlist(id, { actor: actorOf(user), now: await panelNow() });
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Retirado da lista de espera.' };
}

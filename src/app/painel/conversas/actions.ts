'use server';

import { refresh } from 'next/cache';
import { requireUser } from '@/modules/auth/next';
import {
  CHAT_ERROR_MESSAGES,
  ChatError,
  releaseConversation,
  replyAsTeam,
  takeConversation,
} from '@/modules/chatbot/conversations';
import { getConfig } from '@/shared/config/env';
import { PANEL_ROLES, panelNow, uuidOrNull, type FormState } from '../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../_lib/rate-limit';

function failure(error: unknown): FormState {
  if (error instanceof ChatError) return { error: CHAT_ERROR_MESSAGES[error.code] };
  throw error;
}

/** The doctor or the secretary takes the conversation: the bot stops answering it (rule 5). */
export async function takeConversationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: CHAT_ERROR_MESSAGES.not_found };
  try {
    await takeConversation(id, { actor: { type: 'user', userId: user.id }, now: await panelNow() });
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Conversa assumida. O atendimento automático parou de responder.' };
}

export async function releaseConversationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: CHAT_ERROR_MESSAGES.not_found };
  try {
    await releaseConversation(id, {
      actor: { type: 'user', userId: user.id },
      now: await panelNow(),
    });
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Conversa devolvida ao atendimento automático.' };
}

export async function replyConversationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: CHAT_ERROR_MESSAGES.not_found };
  const text = formData.get('text');
  try {
    await replyAsTeam(id, typeof text === 'string' ? text : '', {
      actor: { type: 'user', userId: user.id },
      now: await panelNow(),
      demoMode: getConfig().demoMode,
    });
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Resposta enviada.' };
}

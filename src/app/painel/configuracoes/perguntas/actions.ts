'use server';

import { refresh } from 'next/cache';
import { requireUser } from '@/modules/auth/next';
import {
  createFaqEntry,
  deleteFaqEntry,
  FAQ_ENTRIES_MAX,
  FaqLimitError,
  FaqNotFoundError,
  parseFaqForm,
  updateFaqEntry,
} from '@/modules/chatbot/faq';
import { getConfig } from '@/shared/config/env';
import { actorOf, formFields, OWNER_ROLES, uuidOrNull, type FormState } from '../../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../../_lib/rate-limit';

const NOT_FOUND = 'Pergunta não encontrada. Recarregue a página.';

function failure(error: unknown): FormState {
  if (error instanceof FaqNotFoundError) return { error: NOT_FOUND };
  if (error instanceof FaqLimitError) {
    return { error: `No máximo ${FAQ_ENTRIES_MAX} perguntas. Apague ou edite uma existente.` };
  }
  throw error;
}

/** FAQ texts are the chatbot's answers: only the doctor edits them (CLAUDE.md, section 9). */
export async function createFaqAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(OWNER_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const parsed = parseFaqForm(formFields(formData), getConfig());
  if (!parsed.ok) return { error: parsed.error };
  try {
    await createFaqEntry(parsed.value, actorOf(user));
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Pergunta criada.' };
}

export async function updateFaqAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(OWNER_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const fields = formFields(formData);
  const id = uuidOrNull(fields.id);
  if (!id) return { error: NOT_FOUND };
  const parsed = parseFaqForm(fields, getConfig());
  if (!parsed.ok) return { error: parsed.error };
  try {
    await updateFaqEntry(id, parsed.value, actorOf(user));
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Pergunta salva.' };
}

export async function deleteFaqAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(OWNER_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: NOT_FOUND };
  try {
    await deleteFaqEntry(id, actorOf(user));
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Pergunta apagada.' };
}

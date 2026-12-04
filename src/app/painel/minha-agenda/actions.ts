'use server';

import { refresh } from 'next/cache';
import { requireUser } from '@/modules/auth/next';
import {
  parseExceptionInput,
  parseRuleInput,
  parseServiceTypeInput,
} from '@/modules/scheduling/availability-input';
import {
  createException,
  createRule,
  createServiceType,
  deleteException,
  deleteRule,
  getProfessionalId,
  NotFoundError,
  updateException,
  updateRule,
  updateServiceType,
} from '@/modules/scheduling/availability';
import { pgErrorCode, PG_FOREIGN_KEY_VIOLATION } from '@/shared/db/errors';
import { actorOf, formFields, PANEL_ROLES, uuidOrNull, type FormState } from '../_lib/context';

const NOT_FOUND = 'Item não encontrado. Recarregue a página.';

async function run(work: () => Promise<unknown>, message: string): Promise<FormState> {
  try {
    await work();
  } catch (error) {
    if (error instanceof NotFoundError) return { error: NOT_FOUND };
    if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
      return { error: 'Tipo de consulta inexistente. Recarregue a página.' };
    }
    throw error;
  }
  refresh();
  return { ok: true, message };
}

export async function saveServiceTypeAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  const fields = formFields(formData);
  const parsed = parseServiceTypeInput({
    ...fields,
    // Unchecked boxes are absent from the form: on edit that means "off".
    active: fields.id ? (fields.active ?? 'off') : 'on',
  });
  if (!parsed.ok) return { error: parsed.error };
  if (!fields.id)
    return run(() => createServiceType(parsed.value, actorOf(user)), 'Tipo cadastrado.');
  const id = uuidOrNull(fields.id);
  if (!id) return { error: NOT_FOUND };
  return run(() => updateServiceType(id, parsed.value, actorOf(user)), 'Tipo atualizado.');
}

export async function saveRuleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  const fields = formFields(formData);
  const parsed = parseRuleInput(fields);
  if (!parsed.ok) return { error: parsed.error };
  const value = { ...parsed.value, serviceTypeId: uuidOrNull(parsed.value.serviceTypeId) };
  if (!fields.id) {
    return run(
      async () =>
        createRule(value, { actor: actorOf(user), professionalId: await getProfessionalId() }),
      'Horário cadastrado.',
    );
  }
  const id = uuidOrNull(fields.id);
  if (!id) return { error: NOT_FOUND };
  return run(() => updateRule(id, value, actorOf(user)), 'Horário atualizado.');
}

export async function deleteRuleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: NOT_FOUND };
  return run(() => deleteRule(id, actorOf(user)), 'Horário removido.');
}

export async function saveExceptionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  const fields = formFields(formData);
  const parsed = parseExceptionInput(fields);
  if (!parsed.ok) return { error: parsed.error };
  const value = { ...parsed.value, serviceTypeId: uuidOrNull(parsed.value.serviceTypeId) };
  if (!fields.id) {
    return run(
      async () =>
        createException(value, { actor: actorOf(user), professionalId: await getProfessionalId() }),
      value.kind === 'block' ? 'Bloqueio cadastrado.' : 'Horário extra cadastrado.',
    );
  }
  const id = uuidOrNull(fields.id);
  if (!id) return { error: NOT_FOUND };
  return run(() => updateException(id, value, actorOf(user)), 'Atualizado.');
}

export async function deleteExceptionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: NOT_FOUND };
  return run(() => deleteException(id, actorOf(user)), 'Removido.');
}

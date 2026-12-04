'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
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
import {
  BLOCK_CONFLICT_MESSAGES,
  BlockConflictError,
  countBlockConflicts,
  getBlock,
  resolveBlockConflicts,
  type BlockDecision,
} from '@/modules/scheduling/block-conflicts';
import { pgErrorCode, PG_FOREIGN_KEY_VIOLATION } from '@/shared/db/errors';
import {
  actorOf,
  appointmentContext,
  formFields,
  PANEL_ROLES,
  uuidOrNull,
  type FormState,
} from '../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../_lib/rate-limit';

const NOT_FOUND = 'Item não encontrado. Recarregue a página.';

function knownError(error: unknown): FormState {
  if (error instanceof NotFoundError) return { error: NOT_FOUND };
  if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) {
    return { error: 'Tipo de consulta inexistente. Recarregue a página.' };
  }
  throw error;
}

async function run(work: () => Promise<unknown>, message: string): Promise<FormState> {
  try {
    await work();
  } catch (error) {
    return knownError(error);
  }
  refresh();
  return { ok: true, message };
}

export async function saveServiceTypeAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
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
  if (await panelActionLimited()) return RATE_LIMITED;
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
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: NOT_FOUND };
  return run(() => deleteRule(id, actorOf(user)), 'Horário removido.');
}

/**
 * Saves a block or an extra opening. A block that covers booked appointments cancels nothing
 * by itself: the team is taken to the list to decide, one by one, keep or cancel.
 */
export async function saveExceptionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const fields = formFields(formData);
  const parsed = parseExceptionInput(fields);
  if (!parsed.ok) return { error: parsed.error };
  const value = { ...parsed.value, serviceTypeId: uuidOrNull(parsed.value.serviceTypeId) };
  const existingId = fields.id ? uuidOrNull(fields.id) : null;
  if (fields.id && !existingId) return { error: NOT_FOUND };

  let id: string;
  try {
    if (existingId) {
      await updateException(existingId, value, actorOf(user));
      id = existingId;
    } else {
      const professionalId = await getProfessionalId();
      id = (await createException(value, { actor: actorOf(user), professionalId })).id;
    }
  } catch (error) {
    return knownError(error);
  }

  const block = value.kind === 'block' ? await getBlock(id) : null;
  if (block && (await countBlockConflicts([block])).has(id)) {
    redirect(`/painel/minha-agenda/bloqueios/${id}`);
  }
  refresh();
  if (existingId) return { ok: true, message: 'Atualizado.' };
  return {
    ok: true,
    message: value.kind === 'block' ? 'Bloqueio cadastrado.' : 'Horário extra cadastrado.',
  };
}

/** The team's keep-or-cancel decision for each appointment inside a block. */
export async function resolveBlockConflictsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const blockId = uuidOrNull(formData.get('blockId'));
  if (!blockId) return { error: BLOCK_CONFLICT_MESSAGES.block_not_found };
  const decisions = new Map<string, BlockDecision>();
  for (const [key, value] of formData) {
    const appointmentId = key.startsWith('decision:') ? uuidOrNull(key.slice(9)) : null;
    if (appointmentId && (value === 'keep' || value === 'cancel')) {
      decisions.set(appointmentId, value);
    }
  }
  let result: { kept: number; cancelled: number };
  try {
    result = await resolveBlockConflicts(blockId, decisions, await appointmentContext(user));
  } catch (error) {
    if (error instanceof BlockConflictError) return { error: BLOCK_CONFLICT_MESSAGES[error.code] };
    throw error;
  }
  redirect(`/painel/minha-agenda?mantidas=${result.kept}&canceladas=${result.cancelled}`);
}

export async function deleteExceptionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: NOT_FOUND };
  return run(() => deleteException(id, actorOf(user)), 'Removido.');
}

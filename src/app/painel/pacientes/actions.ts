'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireUser } from '@/modules/auth/next';
import { createPatient, PatientNotFoundError, updatePatient } from '@/modules/patients/service';
import { validatePatientInput } from '@/modules/patients/validation';
import { getConfig } from '@/shared/config/env';
import {
  formFields,
  PANEL_ROLES,
  patientContext,
  uuidOrNull,
  type FormState,
} from '../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../_lib/rate-limit';

function validate(fields: Record<string, string>) {
  return validatePatientInput(
    {
      name: fields.name,
      phone: fields.phone,
      email: fields.email,
      cpf: fields.cpf,
      preferredChannel: fields.preferredChannel,
    },
    { demoMode: getConfig().demoMode },
  );
}

export async function createPatientAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const result = validate(formFields(formData));
  if (!result.ok) return { error: Object.values(result.errors).join(' ') };
  const patient = await createPatient(result.value, patientContext(user));
  redirect(`/painel/pacientes/${patient.id}`);
}

export async function updatePatientAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const fields = formFields(formData);
  const id = uuidOrNull(fields.id);
  if (!id) return { error: 'Paciente não encontrado.' };
  const result = validate(fields);
  if (!result.ok) return { error: Object.values(result.errors).join(' ') };
  try {
    await updatePatient(
      id,
      { ...result.value, keepCpf: fields.removeCpf !== 'on' },
      patientContext(user),
    );
  } catch (error) {
    if (error instanceof PatientNotFoundError) return { error: 'Paciente não encontrado.' };
    throw error;
  }
  refresh();
  return { ok: true, message: 'Dados salvos.' };
}

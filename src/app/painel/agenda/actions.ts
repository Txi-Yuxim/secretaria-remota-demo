'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireUser } from '@/modules/auth/next';
import { maskedPhone } from '@/modules/patients/format';
import { searchPatients } from '@/modules/patients/service';
import { validatePatientInput, type FieldErrors } from '@/modules/patients/validation';
import {
  AppointmentError,
  APPOINTMENT_ERROR_MESSAGES,
  cancelAppointment,
  createAppointment,
  rescheduleAppointment,
  setAppointmentStatus,
  updateAppointment,
  type CreateAppointmentInput,
} from '@/modules/scheduling/appointments';
import type { Modality } from '@/modules/scheduling/schema';
import { getConfig } from '@/shared/config/env';
import { isLocalDate, localToInstant, parseLocalTime } from '@/shared/time/zoned';
import {
  actorOf,
  appointmentContext,
  formFields,
  PANEL_ROLES,
  uuidOrNull,
  type FormState,
} from '../_lib/context';
import { panelActionLimited, RATE_LIMITED } from '../_lib/rate-limit';

function failure(error: unknown): FormState {
  if (error instanceof AppointmentError) return { error: APPOINTMENT_ERROR_MESSAGES[error.code] };
  throw error;
}

/** Date + chosen free slot, or the "other time" field when filled. */
function startFrom(fields: Record<string, string>): Date | string {
  const date = fields.date ?? '';
  const time = (fields.customTime || fields.time || '').trim();
  if (!isLocalDate(date)) return 'Escolha a data.';
  const minutes = parseLocalTime(time);
  if (minutes === null) return 'Escolha um horário livre ou informe outro horário.';
  return localToInstant(date, minutes);
}

function modalityFrom(value: string | undefined): Modality | undefined {
  return value === 'in_person' || value === 'online' ? value : undefined;
}

function joinErrors(errors: FieldErrors): string {
  return Object.values(errors).join(' ');
}

export async function createAppointmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const fields = formFields(formData);
  const startsAt = startFrom(fields);
  if (typeof startsAt === 'string') return { error: startsAt };
  const serviceTypeId = uuidOrNull(fields.serviceTypeId);
  if (!serviceTypeId) return { error: 'Escolha o tipo de consulta.' };

  let patient: CreateAppointmentInput['patient'];
  if (fields.patientMode === 'existing') {
    const id = uuidOrNull(fields.patientId);
    if (!id) return { error: 'Escolha o paciente na lista, ou cadastre um paciente novo.' };
    patient = { id };
  } else {
    const result = validatePatientInput(
      {
        name: fields.patientName,
        phone: fields.patientPhone,
        email: fields.patientEmail,
        cpf: fields.patientCpf,
      },
      { demoMode: getConfig().demoMode },
    );
    if (!result.ok) return { error: joinErrors(result.errors) };
    patient = { create: result.value };
  }

  let id: string;
  try {
    const created = await createAppointment(
      {
        patient,
        serviceTypeId,
        startsAt,
        modality: modalityFrom(fields.modality),
        source: 'panel',
      },
      await appointmentContext(user),
    );
    id = created.id;
  } catch (error) {
    return failure(error);
  }
  redirect(`/painel/agenda/${id}?criada=1`);
}

/** Patient search for the new-appointment form. Only names and the last phone digits go out. */
export async function searchPatientsAction(
  query: string,
): Promise<{ id: string; name: string; phone: string }[]> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return [];
  if (typeof query !== 'string' || query.trim().length < 2) return [];
  const found = await searchPatients(query.slice(0, 100), { actor: actorOf(user) });
  return found.map((p) => ({ id: p.id, name: p.name, phone: maskedPhone(p.phone) }));
}

export async function rescheduleAppointmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const fields = formFields(formData);
  const id = uuidOrNull(fields.id);
  if (!id) return { error: APPOINTMENT_ERROR_MESSAGES.not_found };
  const startsAt = startFrom(fields);
  if (typeof startsAt === 'string') return { error: startsAt };
  try {
    await rescheduleAppointment(id, startsAt, await appointmentContext(user));
  } catch (error) {
    return failure(error);
  }
  redirect(`/painel/agenda/${id}?remarcada=1`);
}

export async function updateAppointmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const fields = formFields(formData);
  const id = uuidOrNull(fields.id);
  const serviceTypeId = uuidOrNull(fields.serviceTypeId);
  const modality = modalityFrom(fields.modality);
  if (!id || !serviceTypeId || !modality) return { error: 'Preencha tipo e modalidade.' };
  try {
    await updateAppointment(id, { serviceTypeId, modality }, await appointmentContext(user));
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Consulta atualizada.' };
}

export async function cancelAppointmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  if (!id) return { error: APPOINTMENT_ERROR_MESSAGES.not_found };
  try {
    await cancelAppointment(id, await appointmentContext(user));
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Consulta cancelada. O horário ficou livre.' };
}

export async function setAppointmentStatusAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser(PANEL_ROLES);
  if (await panelActionLimited()) return RATE_LIMITED;
  const id = uuidOrNull(formData.get('id'));
  const status = formData.get('status');
  if (!id) return { error: APPOINTMENT_ERROR_MESSAGES.not_found };
  if (status !== 'confirmed' && status !== 'completed' && status !== 'no_show') {
    return { error: 'Situação inválida.' };
  }
  try {
    await setAppointmentStatus(id, status, await appointmentContext(user));
  } catch (error) {
    return failure(error);
  }
  refresh();
  return { ok: true, message: 'Situação atualizada.' };
}

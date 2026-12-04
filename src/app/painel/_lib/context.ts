import { z } from 'zod';
import type { AuditActor } from '@/modules/audit/audit';
import type { UserRole } from '@/modules/auth/schema';
import type { SessionUser } from '@/modules/auth/service';
import type { AppointmentContext } from '@/modules/scheduling/appointments';
import { getConfig } from '@/shared/config/env';
import { appNow } from '@/shared/demo/clock';

/** The doctor and the secretary both run the agenda and the patients (CLAUDE.md, section 2). */
export const PANEL_ROLES: readonly UserRole[] = ['owner', 'staff'];

/**
 * Only the doctor: settings, chatbot and emergency texts, audit, export or erase a patient
 * (CLAUDE.md, section 9). A test checks that the pages and actions of these areas use it.
 */
export const OWNER_ROLES: readonly UserRole[] = ['owner'];

export function actorOf(user: SessionUser): AuditActor {
  return { type: 'user', userId: user.id };
}

/** Business time: real time, or the simulated clock in the demo. */
export function panelNow(): Promise<Date> {
  return appNow(getConfig());
}

export async function appointmentContext(user: SessionUser): Promise<AppointmentContext> {
  const config = getConfig();
  return { actor: actorOf(user), now: await appNow(config), config };
}

export function patientContext(user: SessionUser) {
  return { actor: actorOf(user), config: getConfig() };
}

/** Result of a panel form action, shown under the form. */
export interface FormState {
  ok?: boolean;
  error?: string;
  message?: string;
}

/** A UUID from a form or URL, or null; keeps malformed ids away from Postgres. */
export function uuidOrNull(value: unknown): string | null {
  const parsed = z.uuid().safeParse(typeof value === 'string' ? value.trim() : value);
  return parsed.success ? parsed.data : null;
}

/** First value of a search param. */
export function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/** Plain object of a form's text fields (files dropped). */
export function formFields(formData: FormData): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [key, value] of formData) if (typeof value === 'string') fields[key] = value;
  return fields;
}

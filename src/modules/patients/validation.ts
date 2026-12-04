import { z } from 'zod';
import { isDemoSafeEmail, isDemoSafePhone } from '@/shared/demo/guards';
import type { ContactChannel } from './schema';

/**
 * One set of rules for every way a patient enters the system (panel form, CSV import, and
 * later the public page). With DEMO_MODE=true only obviously fictitious contacts are accepted
 * and CPF is refused (CLAUDE.md rule 9).
 */

export const NAME_MAX = 120;
export const EMAIL_MAX = 254;

/**
 * Accepts the usual Brazilian ways of writing a phone and returns E.164, or null.
 * `(11) 91234-5678`, `11912345678`, `+55 11 91234-5678`, `55 11 …`; other countries need `+`.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  if (!/^[+\d\s().-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+')) {
    if (digits.startsWith('55')) return /^55\d{10,11}$/.test(digits) ? `+${digits}` : null;
    return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }
  if (/^\d{10,11}$/.test(digits)) return `+55${digits}`;
  if (/^55\d{10,11}$/.test(digits)) return `+${digits}`;
  return null;
}

/** Brazilian numbers: area code 11–99 (never starting with 0) plus 8 or 9 digits. */
function isPlausibleRealPhone(e164: string): boolean {
  if (!e164.startsWith('+55')) return true;
  return /^\+55[1-9][1-9]\d{8,9}$/.test(e164);
}

/** CPF: 11 digits with both check digits right. Returns the digits, or null. */
export function normalizeCpf(input: string): string | null {
  const digits = input.replace(/[\s.-]/g, '');
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return null;
  const checkDigit = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(digits[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return checkDigit(9) === Number(digits[9]) && checkDigit(10) === Number(digits[10])
    ? digits
    : null;
}

export const DEMO_PHONE_ERROR =
  'Na demonstração só vale telefone fictício, com DDD 00 (ex.: +55 00 90000-0000), para que nenhum dado real entre.';
export const DEMO_EMAIL_ERROR =
  'Na demonstração só vale e-mail de domínio reservado para exemplos (@example.com, @example.org, @example.net), para que nenhum dado real entre.';
export const DEMO_CPF_ERROR =
  'Na demonstração o CPF não é aceito: deixe em branco. Nenhum dado real pode entrar.';

export interface PatientInput {
  name: string;
  phone: string;
  email: string | null;
  /** Digits only. Always null in DEMO_MODE. */
  cpf: string | null;
  preferredChannel: ContactChannel;
}

export interface RawPatientInput {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  cpf?: unknown;
  preferredChannel?: unknown;
}

export type FieldErrors = Partial<Record<keyof PatientInput, string>>;

export type PatientValidation =
  { ok: true; value: PatientInput } | { ok: false; errors: FieldErrors };

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Validates and normalizes patient data. Messages are in pt-BR, ready for the screen. */
export function validatePatientInput(
  raw: RawPatientInput,
  options: { demoMode: boolean },
): PatientValidation {
  const errors: FieldErrors = {};

  const name = text(raw.name).replace(/\s+/g, ' ');
  if (name.length < 2) errors.name = 'Informe o nome.';
  else if (name.length > NAME_MAX) errors.name = `Nome com no máximo ${NAME_MAX} caracteres.`;

  const phoneText = text(raw.phone);
  const phone = phoneText.length <= 30 ? normalizePhone(phoneText) : null;
  if (!phoneText) errors.phone = 'Informe o telefone.';
  else if (options.demoMode && !(phone && isDemoSafePhone(phone))) errors.phone = DEMO_PHONE_ERROR;
  else if (!phone || (!options.demoMode && !isPlausibleRealPhone(phone))) {
    errors.phone = 'Telefone inválido. Use DDD e número, ex.: (11) 91234-5678.';
  }

  const emailText = text(raw.email).toLowerCase();
  let email: string | null = null;
  if (emailText) {
    if (emailText.length > EMAIL_MAX || !z.email().safeParse(emailText).success) {
      errors.email = 'E-mail inválido.';
    } else if (options.demoMode && !isDemoSafeEmail(emailText)) {
      errors.email = DEMO_EMAIL_ERROR;
    } else {
      email = emailText;
    }
  }

  const cpfText = text(raw.cpf);
  let cpf: string | null = null;
  if (cpfText) {
    if (options.demoMode) errors.cpf = DEMO_CPF_ERROR;
    else if (!(cpf = normalizeCpf(cpfText))) errors.cpf = 'CPF inválido.';
  }

  const channel = text(raw.preferredChannel) || 'whatsapp';
  let preferredChannel: ContactChannel = 'whatsapp';
  if (channel === 'whatsapp' || channel === 'email') preferredChannel = channel;
  else errors.preferredChannel = 'Canal inválido.';
  if (preferredChannel === 'email' && !email && !errors.email) {
    errors.preferredChannel = 'Para preferir e-mail, informe o e-mail.';
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { name, phone: phone!, email, cpf, preferredChannel } };
}

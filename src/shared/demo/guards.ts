/**
 * With DEMO_MODE=true the app only accepts obviously fictitious contact data,
 * so real data cannot end up in the public demo (CLAUDE.md rule 9).
 */

/** Brazilian E.164 with the non-existent area code 00: +55 00 + 8 or 9 digits. */
export function isDemoSafePhone(e164: string): boolean {
  return /^\+5500\d{8,9}$/.test(e164);
}

/** Domains reserved for documentation by RFC 2606: they can never receive real mail. */
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];

export function isDemoSafeEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@').at(-1) ?? '';
  if (!email.includes('@') || domain === '') return false;
  return (
    RESERVED_DOMAINS.some((reserved) => domain === reserved || domain.endsWith(`.${reserved}`)) ||
    domain.endsWith('.example')
  );
}

export const DEMO_CONTACT_HINT =
  'Na demonstração, use telefone com DDD 00 (ex.: +55 00 90000-0000) e e-mail @example.com.';

const TEXT_EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
/** Runs of digits with the usual separators: phones, CPF, document numbers. Not dates or times. */
const TEXT_NUMBER = /\+?\d[\d\s().-]{6,}\d/g;

/**
 * Whether free text (a chat message, an FAQ answer) carries contact data that may be real: an
 * e-mail outside the reserved domains, or a run of 8 or more digits that is not a phone with the
 * fictitious area code 00 (this also catches a CPF). With DEMO_MODE=true such text is refused,
 * so real data cannot enter the demo through a text box either (CLAUDE.md rule 9).
 */
export function containsRealContactData(text: string): boolean {
  return (
    (text.match(TEXT_EMAIL) ?? []).some((email) => !isDemoSafeEmail(email)) ||
    (text.match(TEXT_NUMBER) ?? []).some(isRealNumberRun)
  );
}

/** A run of 8 or more digits that is not a phone with the fictitious area code 00. */
function isRealNumberRun(run: string): boolean {
  const digits = run.replace(/\D/g, '');
  return digits.length >= 8 && !/^(55)?00\d{8,9}$/.test(digits);
}

/**
 * The text with what `containsRealContactData` finds replaced by a placeholder. Only for what the
 * demo must still take in although it carries such data: an emergency message (rule 4).
 */
export function maskRealContactData(text: string): string {
  return text
    .replace(TEXT_EMAIL, (email) => (isDemoSafeEmail(email) ? email : '[e-mail removido]'))
    .replace(TEXT_NUMBER, (run) => (isRealNumberRun(run) ? '[número removido]' : run));
}

export const DEMO_TEXT_ERROR =
  'Na demonstração, não escreva telefone, e-mail ou CPF reais. Use só dados fictícios (telefone com DDD 00, e-mail @example.com).';

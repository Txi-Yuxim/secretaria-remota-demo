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

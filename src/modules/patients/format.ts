/** `+5511912345678` → `+55 (11) 91234-5678`. Other countries stay as they are. */
export function formatPhone(e164: string): string {
  const match = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(e164);
  return match ? `+55 (${match[1]}) ${match[2]}-${match[3]}` : e164;
}

/** Last four digits only, to tell patients apart in a list. */
export function maskedPhone(e164: string): string {
  return `•••• ${e164.slice(-4)}`;
}

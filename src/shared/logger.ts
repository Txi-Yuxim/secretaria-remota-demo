/**
 * Application logs never carry a full phone, e-mail or CPF (CLAUDE.md, section 9).
 * `redact` masks known keys and anything that looks like one of them inside strings.
 */

export function maskEmail(email: string): string {
  const [user = '', domain = ''] = email.split('@');
  return `${user.slice(0, 1)}***@${domain}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length <= 4 ? '****' : `***${digits.slice(-4)}`;
}

export function maskCpf(cpf: string): string {
  const digits = cpf.replace(/\D/g, '');
  return `***.***.***-${digits.slice(-2)}`;
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const CPF_PATTERN = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const PHONE_PATTERN = /\+?\d[\d\s().-]{7,}\d/g;

function redactString(value: string): string {
  return value
    .replace(EMAIL_PATTERN, (match) => maskEmail(match))
    .replace(CPF_PATTERN, (match) => maskCpf(match))
    .replace(PHONE_PATTERN, (match) => maskPhone(match));
}

const SENSITIVE_KEYS: Record<string, (value: string) => string> = {
  email: maskEmail,
  phone: maskPhone,
  telefone: maskPhone,
  cpf: maskCpf,
};
const SECRET_KEYS = /password|senha|token|secret|authorization|cookie/i;

export function redact(value: unknown, key?: string, depth = 0): unknown {
  if (key && SECRET_KEYS.test(key)) return '[redacted]';
  if (typeof value === 'string') {
    const masker = key ? SENSITIVE_KEYS[key.toLowerCase()] : undefined;
    return masker ? masker(value) : redactString(value);
  }
  if (depth > 5 || value === null || typeof value !== 'object') return value;
  if (value instanceof Error) return { name: value.name, message: redactString(value.message) };
  if (Array.isArray(value)) return value.map((item) => redact(item, undefined, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v, k, depth + 1)]));
}

type Level = 'info' | 'warn' | 'error';

function write(level: Level, message: string, fields?: Record<string, unknown>): void {
  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    message: redactString(message),
    ...(fields ? (redact(fields) as Record<string, unknown>) : {}),
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (message: string, fields?: Record<string, unknown>) => write('info', message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write('warn', message, fields),
  error: (message: string, fields?: Record<string, unknown>) => write('error', message, fields),
};

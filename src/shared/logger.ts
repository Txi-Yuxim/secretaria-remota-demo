/**
 * Application logs never carry a full phone, e-mail or CPF (CLAUDE.md, section 9).
 * `redact` masks known keys and anything that looks like one of them inside strings.
 * An error is reduced to its class and code (`errorSummary`): its message may hold anything
 * (a failed query's text carries every parameter: names, link tokens), so it is never kept.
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

export function redactString(value: string): string {
  return value
    .replace(EMAIL_PATTERN, (match) => maskEmail(match))
    .replace(CPF_PATTERN, (match) => maskCpf(match))
    .replace(PHONE_PATTERN, (match) => maskPhone(match));
}

export interface ErrorSummary {
  /** The error's class, e.g. `DrizzleQueryError`. */
  name: string;
  /** A short code from the error or its causes: SQLSTATE (`23505`), Node (`ECONNRESET`), ours. */
  code?: string;
}

const SAFE_CODE = /^[A-Za-z0-9_.-]{1,40}$/;

function errorClass(error: Error): string {
  if (error.name && error.name !== 'Error') return error.name;
  const ctor = error.constructor?.name;
  return ctor && ctor !== 'Object' ? ctor : 'Error';
}

/** Class and code of an error, never its message: the only parts safe to log or store. */
export function errorSummary(error: unknown): ErrorSummary {
  if (!(error instanceof Error)) return { name: typeof error };
  const summary: ErrorSummary = { name: errorClass(error) };
  // The code may sit on a cause (a driver error wrapped by the ORM), a few levels down at most.
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && SAFE_CODE.test(code)) {
      summary.code = code;
      break;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return summary;
}

const SAFE_DIGEST = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The short code of an error's `digest` (Next.js), the one the error page shows, so a visitor's
 * report can be matched with the log. Numeric digests go to base 36: as long runs of digits they
 * would be masked as phone numbers. Anything that is not a plain code gives undefined.
 */
export function digestCode(digest: unknown): string | undefined {
  if (typeof digest !== 'string' || !SAFE_DIGEST.test(digest)) return undefined;
  return /^\d{1,30}$/.test(digest) ? BigInt(digest).toString(36) : digest;
}

/** One line for a stored error: `DrizzleQueryError (23505)`. */
export function describeErrorSafely(error: unknown): string {
  const { name, code } = errorSummary(error);
  return code ? `${name} (${code})` : name;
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
  if (value instanceof Error) return errorSummary(value);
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

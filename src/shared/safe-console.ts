import { describeErrorSafely, digestCode, redact, redactString } from './logger';

/**
 * What the server prints never carries a full phone, e-mail, CPF or the message of an error
 * (CLAUDE.md, section 9): a failed query's message holds every parameter (names, link tokens).
 * Next.js prints the errors that escape pages, route handlers and server actions itself, with
 * `console.error(error)`, outside our logger; `installSafeConsole` (instrumentation.ts) makes
 * those prints, and any other, go through the same rules.
 */

const STACK_FRAME = /^\s+at /;
const MAX_FRAMES = 10;
/** Everything from a failed query's text on (Drizzle: `Failed query: <sql>\nparams: <values>`). */
const FAILED_QUERY = /Failed query:[\s\S]*/;

function isErrorLike(value: unknown): value is Error {
  return (
    value instanceof Error ||
    (typeof value === 'object' &&
      value !== null &&
      typeof (value as { message?: unknown }).message === 'string' &&
      typeof (value as { stack?: unknown }).stack === 'string')
  );
}

/**
 * The stack without its first part, `Name: message`: a message may span lines, and a parameter
 * inside it (a chat text with a line starting with "   at ") would pass for a frame. When the
 * stack does not start with the message on its first line, the frames cannot be told apart from
 * it: none is kept.
 */
function stackAfterMessage(error: Error): string {
  const stack = error.stack ?? '';
  const message = error.message;
  if (message === '') {
    const end = stack.indexOf('\n');
    return end < 0 ? '' : stack.slice(end);
  }
  const at = stack.indexOf(message);
  if (at < 0 || stack.slice(0, at).includes('\n')) return '';
  return stack.slice(at + message.length);
}

/** One error as `Class (code) digest=…` plus where it happened (masked): never its message. */
function describeError(error: Error): string {
  const digest = digestCode((error as { digest?: unknown }).digest);
  const head = describeErrorSafely(error) + (digest ? ` digest=${digest}` : '');
  const frames = stackAfterMessage(error)
    .split('\n')
    .filter((line) => STACK_FRAME.test(line))
    .slice(0, MAX_FRAMES)
    .map(redactString);
  return [head, ...frames].join('\n');
}

export function sanitizeConsoleArg(value: unknown): unknown {
  if (isErrorLike(value)) return describeError(value);
  if (typeof value === 'string')
    return redactString(value.replace(FAILED_QUERY, '[consulta omitida]'));
  if (typeof value === 'object' && value !== null) return redact(value);
  return value;
}

const LEVELS = ['error', 'warn', 'log', 'info'] as const;
type ConsoleLike = Pick<Console, (typeof LEVELS)[number]>;
const INSTALLED = Symbol.for('secretaria.safeConsole');

/**
 * Wraps `console.error`, `warn`, `log` and `info` of `target` (once): no library or script prints
 * an error's message or contact data through any of them. The logger's own lines (already
 * masked) pass through unchanged.
 */
export function installSafeConsole(target: ConsoleLike = console): void {
  const marked = target as ConsoleLike & { [INSTALLED]?: true };
  if (marked[INSTALLED]) return;
  for (const level of LEVELS) {
    const original = target[level].bind(target);
    target[level] = (...args: unknown[]) => original(...args.map(sanitizeConsoleArg));
  }
  marked[INSTALLED] = true;
}

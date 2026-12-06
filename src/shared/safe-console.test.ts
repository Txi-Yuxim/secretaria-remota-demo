import { describe, expect, it } from 'vitest';
import { installSafeConsole, sanitizeConsoleArg } from './safe-console';

/** An error like Drizzle's: the message carries the query and every parameter. */
function queryError(): Error {
  const cause = Object.assign(new Error('duplicate key value'), {
    code: '23505',
    detail: 'Key (phone)=(+5500900000101) already exists.',
  });
  const error = new Error(
    'Failed query: insert into "patients" ("name") values ($1)\nparams: Paciente Teste,token-falso-123,ana@example.com',
    { cause },
  );
  error.name = 'DrizzleQueryError';
  return error;
}

function fakeConsole() {
  const lines: unknown[][] = [];
  const target = {
    error: (...args: unknown[]) => void lines.push(args),
    warn: (...args: unknown[]) => void lines.push(args),
  };
  return { target, lines };
}

const MARKERS = [
  'Paciente Teste',
  'token-falso-123',
  'ana@example.com',
  'Failed query',
  '+5500900000101',
];

describe('sanitizeConsoleArg', () => {
  it('reduces an error to its class, code, digest and stack frames, never the message', () => {
    const error = Object.assign(queryError(), { digest: '1234567890' });
    const text = String(sanitizeConsoleArg(error));
    expect(text).toMatch(/^DrizzleQueryError \(23505\) digest=kf12oi\n/); // 1234567890 in base 36
    expect(text).toMatch(/\n\s+at /); // where it happened stays, for debugging
    for (const marker of MARKERS) expect(text).not.toContain(marker);
  });

  it('cuts a failed query out of a string and masks contact data', () => {
    const text = String(
      sanitizeConsoleArg(
        'Erro: Failed query: select 1\nparams: token-falso-123 de ana@example.com',
      ),
    );
    expect(text).toBe('Erro: [consulta omitida]');
    expect(String(sanitizeConsoleArg('contato ana@example.com'))).toBe('contato a***@example.com');
  });

  it('masks plain objects and the errors inside them', () => {
    const value = sanitizeConsoleArg({ email: 'ana@example.com', error: queryError() });
    const text = JSON.stringify(value);
    for (const marker of MARKERS) expect(text).not.toContain(marker);
    expect(text).toContain('DrizzleQueryError');
  });

  it('keeps numbers, booleans and an unsafe digest out of the line', () => {
    expect(sanitizeConsoleArg(42)).toBe(42);
    const error = Object.assign(new Error('x'), { digest: 'not a digest; token-falso-123' });
    expect(String(sanitizeConsoleArg(error))).not.toContain('token-falso-123');
  });
});

describe('installSafeConsole', () => {
  it('sanitizes what is printed with console.error and console.warn, once', () => {
    const { target, lines } = fakeConsole();
    installSafeConsole(target);
    installSafeConsole(target); // twice: still one layer
    target.error(' ⨯', queryError());
    target.warn('aviso', queryError());
    expect(lines).toHaveLength(2);
    const text = lines.flat().map(String).join('\n');
    for (const marker of MARKERS) expect(text).not.toContain(marker);
    expect(lines[0]![0]).toBe(' ⨯');
  });
});

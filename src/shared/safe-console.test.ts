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
    log: (...args: unknown[]) => void lines.push(args),
    info: (...args: unknown[]) => void lines.push(args),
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

  it('never takes a line of a multi-line message for a stack frame', () => {
    // A parameter with a newline and "   at" (a chat message, for example) lands in the message,
    // and so in the first lines of the stack: it must not pass as "where it happened".
    const error = new Error(
      'Failed query: insert into "conversation_messages" ("text") values ($1)\n' +
        'params: oi\n   at consulta amanhã, meu número é +55 11 98765-4321\n   at fim',
    );
    error.name = 'DrizzleQueryError';
    const text = String(sanitizeConsoleArg(error));
    expect(text).not.toContain('98765');
    expect(text).not.toContain('consulta amanhã');
    expect(text).not.toContain('at fim');
    expect(text).toMatch(/^DrizzleQueryError\n\s+at /); // the real frames stay
  });

  it('masks contact data inside the stack frames too', () => {
    const error = new Error('x');
    error.stack = 'Error: x\n    at handler (/srv/app/ana@example.com/+5511987654321.js:1:1)';
    const text = String(sanitizeConsoleArg(error));
    expect(text).not.toContain('ana@example.com');
    expect(text).not.toContain('5511987654321');
    expect(text).toContain('at handler');
  });

  it('prints no frame when the stack does not start with the message (cannot tell them apart)', () => {
    const error = new Error('segredo\n   at linha falsa');
    error.stack = 'Outra coisa\n   at linha falsa\n    at real (/srv/app/a.js:1:1)';
    expect(String(sanitizeConsoleArg(error))).toBe('Error');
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

  it('sanitizes console.log and console.info the same way', () => {
    const { target, lines } = fakeConsole();
    installSafeConsole(target);
    target.log('registro', queryError(), 'contato ana@example.com');
    target.info({ email: 'ana@example.com' }, 'Failed query: select 1\nparams: token-falso-123');
    expect(lines).toHaveLength(2);
    const text = lines
      .flat()
      .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
      .join('\n');
    for (const marker of MARKERS) expect(text).not.toContain(marker);
    expect(text).toContain('DrizzleQueryError');
  });
});

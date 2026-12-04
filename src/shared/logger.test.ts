import { describe, expect, it } from 'vitest';
import { describeErrorSafely, errorSummary, maskCpf, maskEmail, maskPhone, redact } from './logger';

describe('masking', () => {
  it('masks e-mail, phone and CPF', () => {
    expect(maskEmail('fulana@example.com')).toBe('f***@example.com');
    expect(maskPhone('+55 00 90000-1234')).toBe('***1234');
    expect(maskCpf('123.456.789-09')).toBe('***.***.***-09');
  });

  it('masks by key and hides secrets', () => {
    expect(
      redact({ email: 'a@example.com', phone: '+5500900001234', password: 'x', sessionToken: 'y' }),
    ).toEqual({
      email: 'a***@example.com',
      phone: '***1234',
      password: '[redacted]',
      sessionToken: '[redacted]',
    });
  });

  it('masks personal data found inside free text, nested values and errors', () => {
    const result = redact({
      detail: { note: 'falar com b@example.com no +55 00 90000-5678, CPF 123.456.789-09' },
      error: new Error('falha para c@example.com'),
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain('b@example.com');
    expect(text).not.toContain('90000-5678');
    expect(text).not.toContain('123.456.789-09');
    expect(text).not.toContain('c@example.com');
  });

  it('keeps only the class and code of an error, never its message', () => {
    const cause = Object.assign(new Error('duplicate key value (Fulana Exemplo)'), {
      code: '23505',
    });
    class DrizzleQueryError extends Error {}
    const wrapped = new DrizzleQueryError(
      'Failed query: insert ... params: Fulana Exemplo,tok.en',
      {
        cause,
      },
    );
    expect(redact({ error: wrapped })).toEqual({
      error: { name: 'DrizzleQueryError', code: '23505' },
    });
    expect(describeErrorSafely(wrapped)).toBe('DrizzleQueryError (23505)');
    expect(describeErrorSafely(new TypeError('x for Fulana'))).toBe('TypeError');
    // A "code" that could carry data is ignored.
    expect(errorSummary(Object.assign(new Error('x'), { code: 'Fulana Exemplo, 123' }))).toEqual({
      name: 'Error',
    });
  });

  it('leaves ordinary values alone', () => {
    expect(redact({ count: 3, ok: true, status: 'confirmed' })).toEqual({
      count: 3,
      ok: true,
      status: 'confirmed',
    });
  });
});

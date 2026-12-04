import { describe, expect, it } from 'vitest';
import {
  DEMO_CPF_ERROR,
  DEMO_EMAIL_ERROR,
  DEMO_PHONE_ERROR,
  normalizeCpf,
  normalizePhone,
  validatePatientInput,
} from './validation';

describe('normalizePhone', () => {
  it.each([
    ['(11) 91234-5678', '+5511912345678'],
    ['11 3123-4567', '+551131234567'],
    ['+55 11 91234-5678', '+5511912345678'],
    ['5511912345678', '+5511912345678'],
    ['+55 00 90000-0000', '+5500900000000'],
    ['(00) 90000-0000', '+5500900000000'],
    ['+1 202 555 0100', '+12025550100'],
  ])('%s → %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(['', '1234', 'abc', '+55 11 1234', '91234-5678', '+0 123456789'])(
    'rejects %s',
    (input) => {
      expect(normalizePhone(input)).toBeNull();
    },
  );
});

describe('normalizeCpf', () => {
  it('accepts a CPF with valid check digits, formatted or not', () => {
    // The classic placeholder CPF (valid check digits), used in docs and tests.
    expect(normalizeCpf('123.456.789-09')).toBe('12345678909');
    expect(normalizeCpf('12345678909')).toBe('12345678909');
  });

  it.each(['123.456.789-08', '111.111.111-11', '123', '1234567890a'])('rejects %s', (input) => {
    expect(normalizeCpf(input)).toBeNull();
  });
});

describe('validatePatientInput in demo mode', () => {
  const demo = { demoMode: true };

  it('accepts fictitious contacts and normalizes them', () => {
    const result = validatePatientInput(
      { name: '  Ana   Exemplo ', phone: '(00) 90000-0001', email: 'Ana@Example.com' },
      demo,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'Ana Exemplo',
        phone: '+5500900000001',
        email: 'ana@example.com',
        cpf: null,
        preferredChannel: 'whatsapp',
      },
    });
  });

  it('refuses real-looking phones and e-mails, and explains why', () => {
    const result = validatePatientInput(
      { name: 'Ana', phone: '(11) 91234-5678', email: 'ana@gmail.com' },
      demo,
    );
    expect(result).toEqual({
      ok: false,
      errors: { phone: DEMO_PHONE_ERROR, email: DEMO_EMAIL_ERROR },
    });
  });

  it('refuses any CPF, even a valid one', () => {
    const result = validatePatientInput(
      { name: 'Ana', phone: '+55 00 90000-0001', cpf: '123.456.789-09' },
      demo,
    );
    expect(result).toEqual({ ok: false, errors: { cpf: DEMO_CPF_ERROR } });
  });
});

describe('validatePatientInput in production mode', () => {
  const prod = { demoMode: false };

  it('accepts a real phone and a valid CPF', () => {
    const result = validatePatientInput(
      { name: 'Ana', phone: '(11) 91234-5678', cpf: '123.456.789-09', email: '' },
      prod,
    );
    expect(result.ok && result.value).toMatchObject({
      phone: '+5511912345678',
      cpf: '12345678909',
    });
  });

  it('refuses the fictitious area code 00 and an invalid CPF', () => {
    const result = validatePatientInput(
      { name: 'Ana', phone: '+55 00 90000-0000', cpf: '111.111.111-11' },
      prod,
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && Object.keys(result.errors).sort()).toEqual(['cpf', 'phone']);
  });

  it('requires an e-mail to prefer the e-mail channel', () => {
    const result = validatePatientInput(
      { name: 'Ana', phone: '(11) 91234-5678', preferredChannel: 'email' },
      prod,
    );
    expect(!result.ok && result.errors.preferredChannel).toMatch(/e-mail/);
  });

  it('requires a name and limits its length', () => {
    expect(validatePatientInput({ name: ' ', phone: '(11) 91234-5678' }, prod).ok).toBe(false);
    expect(validatePatientInput({ name: 'a'.repeat(121), phone: '(11) 91234-5678' }, prod).ok).toBe(
      false,
    );
  });
});

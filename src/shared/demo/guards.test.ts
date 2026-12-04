import { describe, expect, it } from 'vitest';
import { containsRealContactData, isDemoSafeEmail, isDemoSafePhone } from './guards';

describe('demo guards', () => {
  it.each(['+550090000000', '+5500900000000'])('accepts fictitious phone %s', (phone) => {
    expect(isDemoSafePhone(phone)).toBe(true);
  });

  it.each(['+5511000000000', '+55009000', '5500900000000', '+5500900000000000', '+1 555 0100'])(
    'rejects phone %s',
    (phone) => {
      expect(isDemoSafePhone(phone)).toBe(false);
    },
  );

  it.each(['ana@example.com', 'ANA@Example.COM', 'x@mail.example.org', 'y@clinica.example'])(
    'accepts reserved-domain e-mail %s',
    (email) => {
      expect(isDemoSafeEmail(email)).toBe(true);
    },
  );

  it.each([
    'ana@gmail.com',
    'ana@exemplo.com',
    'ana@example.com.br',
    'ana@notexample.com',
    'example.com',
  ])('rejects e-mail %s', (email) => {
    expect(isDemoSafeEmail(email)).toBe(false);
  });
});

describe('real contact data in free text', () => {
  it.each([
    'Quero marcar para amanhã às 14:00',
    'Dia 08/12/2026, pode ser?',
    'Meu número é +55 00 90000-0000',
    'Escreva para paciente@example.com',
    'Valor R$ 350,00',
    'Paciente Teste',
  ])('accepts %s', (text) => {
    expect(containsRealContactData(text)).toBe(false);
  });

  it.each([
    'Me liga no (11) 91234-5678',
    'Meu CPF é 123.456.789-09',
    'Documento 12345678',
    'Meu e-mail é paciente@gmail.com',
    '+55 11 91234 5678',
  ])('refuses %s', (text) => {
    expect(containsRealContactData(text)).toBe(true);
  });
});

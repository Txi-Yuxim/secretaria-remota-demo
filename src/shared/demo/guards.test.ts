import { describe, expect, it } from 'vitest';
import { isDemoSafeEmail, isDemoSafePhone } from './guards';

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

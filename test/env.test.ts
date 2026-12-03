import { describe, expect, it } from 'vitest';
import { assertTestDatabase } from './env';

describe('test database guard', () => {
  it('accepts databases ending in _test', () => {
    expect(() => assertTestDatabase('postgres://u:p@localhost:5432/secretaria_test')).not.toThrow();
  });

  it.each([
    'postgres://u:p@localhost:5432/secretaria_dev',
    'postgres://u:p@localhost:5432/secretaria',
    'postgres://u:p@localhost:5432/secretaria_test_backup',
  ])('refuses %s', (url) => {
    expect(() => assertTestDatabase(url)).toThrow(/_test/);
  });

  it('refuses a missing URL', () => {
    expect(() => assertTestDatabase(undefined)).toThrow(/\.env\.test/);
  });
});

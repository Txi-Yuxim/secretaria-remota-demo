import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';

/**
 * Loads `.env.test` (local) or uses the CI environment, fills non-secret defaults,
 * and refuses any database whose name does not end in `_test`.
 * Integration and e2e tests never touch the development database.
 */
export function loadTestEnv(): void {
  if (existsSync('.env.test')) process.loadEnvFile('.env.test');

  process.env.APP_BASE_URL ??= 'http://localhost:3100';
  process.env.DEMO_MODE ??= 'true';
  process.env.MESSAGING_PROVIDER ??= 'demo';
  process.env.MEETING_LINK_PROVIDER ??= 'static';
  process.env.STATIC_MEETING_URL ??= 'https://sala.example.com/consulta-demo';
  // Throwaway values generated per run; never real secrets.
  process.env.SESSION_SECRET ??= randomBytes(32).toString('base64');
  process.env.RATE_LIMIT_SECRET ??= randomBytes(32).toString('base64');
  process.env.ENCRYPTION_KEY ??= randomBytes(32).toString('base64');

  assertTestDatabase(process.env.DATABASE_URL);
}

export function assertTestDatabase(url: string | undefined): void {
  if (!url) {
    throw new Error('DATABASE_URL ausente. Crie .env.test apontando para o banco secretaria_test.');
  }
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!name.endsWith('_test')) {
    throw new Error(
      `Recusado: os testes só rodam em banco terminado em "_test" (recebido "${name}").`,
    );
  }
}

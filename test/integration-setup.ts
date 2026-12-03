import { afterAll, beforeEach } from 'vitest';
import { closeDb } from '@/shared/db/client';
import { resetConfigCache } from '@/shared/config/env';
import { truncateAll } from './db';
import { loadTestEnv } from './env';

loadTestEnv();

beforeEach(async () => {
  resetConfigCache();
  await truncateAll(process.env.DATABASE_URL);
});

afterAll(async () => {
  await closeDb();
});

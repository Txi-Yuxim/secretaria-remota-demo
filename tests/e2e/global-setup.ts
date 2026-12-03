import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { parseDemoMode } from '../../src/shared/config/env';
import { seedDemo } from '../../src/shared/demo/seed';
import { recreateTestDatabase } from '../../test/db';
import { assertTestDatabase } from '../../test/env';

export default async function globalSetup() {
  const url = process.env.DATABASE_URL;
  assertTestDatabase(url);
  await recreateTestDatabase(url);
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await seedDemo(drizzle(pool), { demoMode: parseDemoMode(process.env.DEMO_MODE) });
  } finally {
    await pool.end();
  }
}

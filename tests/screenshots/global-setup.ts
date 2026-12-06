import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { parseConfig } from '../../src/shared/config/env';
import * as schema from '../../src/shared/db/schema';
import { seedExampleData } from '../../src/shared/demo/example-data';
import { seedDemo } from '../../src/shared/demo/seed';
import { recreateTestDatabase } from '../../test/db';
import { assertTestDatabase } from '../../test/env';

/** A fresh test database with the demo's example data, as right after "Restaurar demonstração". */
export default async function globalSetup() {
  const url = process.env.DATABASE_URL;
  assertTestDatabase(url);
  await recreateTestDatabase(url);
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    const db = drizzle(pool, { schema });
    const config = parseConfig(process.env);
    await seedDemo(db, config);
    await seedExampleData(db, config, new Date());
  } finally {
    await pool.end();
  }
}

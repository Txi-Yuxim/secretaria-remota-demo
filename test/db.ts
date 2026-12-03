import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { assertTestDatabase } from './env';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Drops everything and applies all migrations from zero: proves they run on an empty Postgres. */
export async function recreateTestDatabase(url: string | undefined): Promise<void> {
  assertTestDatabase(url);
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    const db = drizzle(pool);
    await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
    await db.execute(sql`DROP SCHEMA public CASCADE`);
    await db.execute(sql`CREATE SCHEMA public`);
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}

/** Empties every application table between tests. */
export async function truncateAll(url: string | undefined): Promise<void> {
  assertTestDatabase(url);
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    const { rows } = await pool.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    if (rows.length > 0) {
      const list = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
      await pool.query(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
    }
  } finally {
    await pool.end();
  }
}

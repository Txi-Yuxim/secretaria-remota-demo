import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getConfig } from '../config/env';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

/** Small pool: each serverless instance opens its own connections, and free Postgres plans allow few. */
const POOL_MAX = 5;

let pool: Pool | undefined;
let db: Database | undefined;

export function getDb(): Database {
  if (!db) {
    pool = new Pool({ connectionString: getConfig().databaseUrl, max: POOL_MAX });
    db = drizzle(pool, { schema });
  }
  return db;
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
  db = undefined;
}

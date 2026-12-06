import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getConfig } from '../config/env';
import { logger } from '../logger';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

/** Small pool: each serverless instance opens its own connections, and free Postgres plans allow few. */
const POOL_MAX = 5;

let pool: Pool | undefined;
let db: Database | undefined;

/**
 * A pool whose idle-connection errors (the database restarted, a free plan's database went to
 * sleep) are logged, class and code only. Without a listener, `pg` emits them as an 'error'
 * event nobody handles, which ends the process; the next query opens a new connection.
 */
export function createPool(connectionString: string): Pool {
  const created = new Pool({ connectionString, max: POOL_MAX });
  created.on('error', (error) => logger.error('database pool error', { error }));
  return created;
}

export function getDb(): Database {
  if (!db) {
    pool = createPool(getConfig().databaseUrl);
    db = drizzle(pool, { schema });
  }
  return db;
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
  db = undefined;
}

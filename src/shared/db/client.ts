import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getConfig } from '../config/env';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

/** Small pool: serverless instances multiply connections (see CLAUDE.md, risk 2). */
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

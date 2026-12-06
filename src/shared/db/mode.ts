import { notInArray } from 'drizzle-orm';
import { DEMO_USER_EMAILS } from '@/modules/auth/demo-users';
import { users } from '@/modules/auth/schema';
import type { DbOrTx } from './types';
import { databaseMode, type DatabaseMode } from './mode-schema';

/**
 * The database's mark (`database_mode`): what decides whether the demo may erase it. The demo
 * reset and the seed only run on a "demo" database; the demo refuses to start on a "production"
 * one; a start with DEMO_MODE=false marks an unmarked database as "production".
 */

/** A refusal that is the operator's to fix: the message is safe to print (no value in it). */
export class DatabaseModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseModeError';
  }
}

export async function readDatabaseMode(db: DbOrTx): Promise<DatabaseMode | null> {
  const [row] = await db.select({ mode: databaseMode.mode }).from(databaseMode).limit(1);
  return row?.mode ?? null;
}

/** Whether a user other than the demo's fictitious ones exists (the app never creates users). */
export async function hasNonDemoUsers(db: DbOrTx): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(notInArray(users.email, [...DEMO_USER_EMAILS]))
    .limit(1);
  return !!row;
}

/** Writes the mark if there is none yet; returns the mark the database ends up with. */
async function markIfUnmarked(db: DbOrTx, mode: DatabaseMode): Promise<DatabaseMode> {
  await db.insert(databaseMode).values({ mode }).onConflictDoNothing();
  return (await readDatabaseMode(db))!;
}

/**
 * For the demo seed: a database marked "demo" goes on; an unmarked one is marked "demo", unless
 * a user who is not fictitious exists; a database marked "production" is refused.
 */
export async function claimDemoDatabase(db: DbOrTx): Promise<void> {
  const mode = await readDatabaseMode(db);
  if (mode === 'demo') return;
  if (mode === 'production') {
    throw new DatabaseModeError(
      'Este banco está marcado como produção (tabela database_mode): o seed da demonstração não roda nele.',
    );
  }
  if (await hasNonDemoUsers(db)) {
    throw new DatabaseModeError(
      'Este banco tem um usuário que não é fictício: não é um banco de demonstração, e o seed não roda nele.',
    );
  }
  if ((await markIfUnmarked(db, 'demo')) !== 'demo') {
    throw new DatabaseModeError('Este banco acabou de ser marcado como produção: o seed não roda.');
  }
}

/** For a start with DEMO_MODE=false: marks an unmarked database as "production". */
export function markProductionIfUnmarked(db: DbOrTx): Promise<DatabaseMode> {
  return markIfUnmarked(db, 'production');
}

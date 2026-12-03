import type { Database } from './client';

/** Either the database or an open transaction, so services can join a caller's transaction. */
export type DbOrTx = Database | Parameters<Parameters<Database['transaction']>[0]>[0];

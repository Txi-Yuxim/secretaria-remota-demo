import { recreateTestDatabase } from './db';
import { loadTestEnv } from './env';

export default async function setup() {
  loadTestEnv();
  await recreateTestDatabase(process.env.DATABASE_URL);
}

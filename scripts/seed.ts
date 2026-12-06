import { getConfig } from '@/shared/config/env';
import { closeDb, getDb } from '@/shared/db/client';
import { appNow } from '@/shared/demo/clock';
import { seedExampleData } from '@/shared/demo/example-data';
import { DatabaseModeError } from '@/shared/db/mode';
import { seedDemo } from '@/shared/demo/seed';
import { describeErrorSafely } from '@/shared/logger';

const config = getConfig();
if (!config.demoMode) {
  console.error('O seed só cria dados fictícios e só roda com DEMO_MODE=true.');
  process.exit(1);
}

try {
  const db = getDb();
  await seedDemo(db, config);
  // Example patients, agenda and conversations, only on an empty patient list.
  await seedExampleData(db, config, await appNow(config, db));
  console.log('Dados de demonstração criados.');
} catch (error) {
  // Our own refusals carry no value; anything else, only its class and code (section 9).
  console.error(
    error instanceof DatabaseModeError
      ? `O seed recusou rodar. ${error.message}`
      : `O seed parou: ${describeErrorSafely(error)}.`,
  );
  process.exitCode = 1;
} finally {
  await closeDb();
}

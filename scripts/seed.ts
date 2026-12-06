import { getConfig } from '@/shared/config/env';
import { closeDb, getDb } from '@/shared/db/client';
import { appNow } from '@/shared/demo/clock';
import { seedExampleData } from '@/shared/demo/example-data';
import { seedDemo } from '@/shared/demo/seed';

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
} finally {
  await closeDb();
}

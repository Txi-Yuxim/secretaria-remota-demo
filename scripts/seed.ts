import { getConfig } from '@/shared/config/env';
import { closeDb, getDb } from '@/shared/db/client';
import { seedDemo } from '@/shared/demo/seed';

const config = getConfig();
if (!config.demoMode) {
  console.error('O seed só cria dados fictícios e só roda com DEMO_MODE=true.');
  process.exit(1);
}

try {
  await seedDemo(getDb(), config);
  console.log('Dados de demonstração criados.');
} finally {
  await closeDb();
}

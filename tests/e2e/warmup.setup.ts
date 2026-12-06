import { expect, test as setup } from '@playwright/test';

/**
 * Visits every route once before the specs run. The local dev server compiles a route on its
 * first request, which can take longer than a test's timeout; CI serves a production build,
 * where this is just a quick check that the server answers. Signed-out panel pages only
 * redirect, which is enough to compile them. Nothing here writes to the database.
 */
const PAGES = [
  '/',
  '/entrar',
  '/agendar',
  '/consulta/warmup.invalid',
  '/consulta/warmup.invalid/remarcar',
  '/painel',
  '/painel/agenda',
  '/painel/agenda/nova',
  '/painel/agenda/00000000-0000-4000-8000-000000000000',
  '/painel/pacientes',
  '/painel/pacientes/novo',
  '/painel/pacientes/00000000-0000-4000-8000-000000000000',
  '/painel/minha-agenda',
  '/painel/minha-agenda/bloqueios/00000000-0000-4000-8000-000000000000',
  '/painel/importar',
  '/painel/lista-de-espera',
  '/demo/outbox',
  '/lista-de-espera/warmup.invalid',
  '/painel/configuracoes',
  '/painel/configuracoes/atendimento',
  '/painel/configuracoes/perguntas',
  '/painel/conversas',
  '/painel/conversas/00000000-0000-4000-8000-000000000000',
  '/painel/alertas',
  '/demo/whatsapp',
];

/** Public API routes: without an Origin header they answer 403 before touching anything. */
const API_ROUTES = [
  '/api/public/bookings',
  '/api/public/appointment-links',
  '/api/public/waitlist-offers',
  '/api/demo/whatsapp/messages',
  '/api/demo/whatsapp/conversation',
];

setup('warm up the server', async ({ request }) => {
  setup.setTimeout(5 * 60_000);
  for (const path of PAGES) {
    const response = await request.get(path, { maxRedirects: 0, timeout: 120_000 });
    expect(response.status(), path).toBeLessThan(500);
  }
  for (const path of API_ROUTES) {
    const response = await request.post(path, { data: {}, timeout: 120_000 });
    expect(response.status(), path).toBe(403);
  }
  // Without the CRON_SECRET bearer: refused before running anything.
  const jobs = await request.get('/api/jobs/run', { timeout: 120_000 });
  expect(jobs.status(), '/api/jobs/run').toBe(401);
  const reset = await request.get('/api/demo/reset', { timeout: 120_000 });
  expect(reset.status(), '/api/demo/reset').toBe(401);
});

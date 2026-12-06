import { expect, test, type Page } from '@playwright/test';

/**
 * The Content-Security-Policy in a real browser: every page gets a fresh nonce, the app still
 * works (its scripts carry the nonce), and the browser reports no violation.
 */

async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const found: string[] = [];
    (window as unknown as { __cspViolations: string[] }).__cspViolations = found;
    document.addEventListener('securitypolicyviolation', (event) => {
      found.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) consoleErrors.push(message.text());
  });
  return async () => [
    ...consoleErrors,
    ...(await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
    )),
  ];
}

test('pages carry a per-request nonce CSP, noindex in the demo, and the strict headers', async ({
  request,
}) => {
  const first = await request.get('/entrar');
  const second = await request.get('/entrar');
  const csp = first.headers()['content-security-policy'] ?? '';
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(second.headers()['content-security-policy']).not.toBe(csp);
  expect(first.headers()['x-robots-tag']).toBe('noindex, nofollow');
  expect(first.headers()['x-frame-options']).toBe('DENY');
  expect(first.headers()['x-content-type-options']).toBe('nosniff');
  expect(first.headers()['x-powered-by']).toBeUndefined();

  const api = await request.post('/api/public/bookings', { data: {} });
  expect(api.headers()['content-security-policy']).toBe(
    "default-src 'none'; frame-ancestors 'none'",
  );
});

test('public pages and the panel run under the CSP without any violation', async ({ page }) => {
  test.setTimeout(90_000);
  const violations = await watchViolations(page);

  for (const path of [
    '/',
    '/agendar',
    '/demo/whatsapp',
    '/demo/outbox',
    '/pagina-que-nao-existe',
  ]) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
  }
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Entrar como secretária' }).click();
  await expect(page).toHaveURL(/\/painel$/);
  // React runs (its scripts carry the nonce): this button only works in the browser.
  const reset = page.getByRole('form', { name: 'Restaurar demonstração' });
  await reset.getByRole('button', { name: 'Restaurar demonstração' }).click();
  await expect(reset.getByRole('button', { name: 'Sim, restaurar' })).toBeVisible();
  await reset.getByRole('button', { name: 'Cancelar' }).click();
  await page.goto('/painel/agenda');
  await page.waitForLoadState('networkidle');

  expect(await violations()).toEqual([]);
});

test('an unknown address shows the generic page in Portuguese', async ({ page }) => {
  const response = await page.goto('/pagina-que-nao-existe');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
});

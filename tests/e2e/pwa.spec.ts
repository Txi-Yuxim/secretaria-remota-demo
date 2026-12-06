import { expect, test } from '@playwright/test';

/** Installable PWA: manifest, icons and the service worker, which never stores the panel. */

test('the manifest names the demo and its icons exist', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const manifest = await (await request.get(href!)).json();
  expect(manifest).toMatchObject({
    name: 'Secretária Remota (DEMO)',
    display: 'standalone',
    start_url: '/painel',
  });
  const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  for (const icon of manifest.icons as { src: string; type: string }[]) {
    const response = await request.get(icon.src);
    expect(response.status(), icon.src).toBe(200);
    expect(response.headers()['content-type']).toBe(icon.type);
  }
  const sw = await request.get('/sw.js');
  expect(sw.status()).toBe(200);
  expect(sw.headers()['cache-control']).toContain('no-cache');
});

test('the service worker caches static files, never the panel', async ({ page }) => {
  // Registered only by the production build (CI, or E2E_BUILD=1 locally).
  test.skip(!process.env.CI && process.env.E2E_BUILD !== '1', 'production build only');
  await page.goto('/entrar');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the worker
  await page.getByRole('button', { name: 'Entrar como secretária' }).click();
  await expect(page).toHaveURL(/\/painel$/);
  await page.goto('/painel/pacientes');
  await page.goto('/painel/agenda');
  await page.waitForLoadState('networkidle');

  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    }
    return urls.map((url) => new URL(url).pathname);
  });
  expect(cached.length).toBeGreaterThan(0);
  expect(cached.every((path) => /^\/(_next\/static|icons)\//.test(path))).toBe(true);
});

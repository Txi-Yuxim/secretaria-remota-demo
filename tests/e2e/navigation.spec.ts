import { expect, test } from '@playwright/test';

/**
 * Every public and demo page has a visible way back to the start page, also for a visitor who
 * arrived straight from an address (nothing to go back to in the browser's history).
 */

const HOME_LINK = { name: 'Voltar ao início', exact: true } as const;

test('from /entrar, "Voltar ao início" goes to the start page', async ({ page }) => {
  // Straight from the address: no history to go back to.
  await page.goto('/entrar');
  await page.getByRole('main').getByRole('link', HOME_LINK).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Secretária Remota (DEMO)' }),
  ).toBeVisible();
});

test('the link is the first stop of the keyboard on /entrar, with a visible focus', async ({
  page,
}) => {
  await page.goto('/entrar');
  await page.waitForLoadState('networkidle');
  await page.keyboard.press('Tab');
  const link = page.getByRole('main').getByRole('link', HOME_LINK);
  await expect(link).toBeFocused();
  const outline = await link.evaluate((el) => {
    const style = getComputedStyle(el);
    return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
  });
  expect(outline.style).not.toBe('none');
  expect(outline.width).toBeGreaterThan(0);
});

test('public, demo and error pages have the link to the start page', async ({ page }) => {
  test.setTimeout(120_000);
  for (const path of [
    '/entrar',
    '/agendar',
    '/demo/whatsapp',
    '/demo/outbox',
    '/consulta/link.invalido',
    '/consulta/link.invalido/remarcar',
    '/lista-de-espera/link.invalido',
    '/pagina-que-nao-existe',
  ]) {
    await page.goto(path);
    // Lets the page's own requests finish (the simulator loads its conversation), so leaving
    // for the next page never aborts one mid-way.
    await page.waitForLoadState('networkidle');
    const link = page.getByRole('main').getByRole('link', HOME_LINK);
    await expect(link, path).toBeVisible();
    await expect(link, path).toHaveAttribute('href', '/');
  }

  // The booking steps: type, then day.
  await page.goto('/agendar');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Consulta 50 min · Presencial/ })
    .click();
  await expect(page).toHaveURL(/\/agendar\?tipo=/);
  await expect(page.getByRole('main').getByRole('link', HOME_LINK)).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Dias' })
    .getByRole('link', { name: /horários?$/ })
    .last()
    .click();
  await expect(page.getByRole('form', { name: 'Seus dados' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', HOME_LINK)).toBeVisible();
});

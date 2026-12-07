import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * Basic accessibility (axe, WCAG 2.1 A and AA) of every public page: what patients and visitors
 * open without an account. A violation fails the test with its rule and the elements.
 */

async function expectNoViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const found = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
  expect(found, label).toEqual([]);
}

test('public pages have no axe violations', async ({ page }) => {
  test.setTimeout(120_000);
  for (const path of [
    '/',
    '/entrar',
    '/agendar',
    '/demo/whatsapp',
    '/demo/outbox',
    '/lista-de-espera/link.invalido',
    '/consulta/link.invalido',
    '/pagina-que-nao-existe',
  ]) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expectNoViolations(page, path);
  }

  // The booking form, then the appointment's own page and its reschedule page.
  await page.goto('/agendar');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Consulta 50 min · Presencial/ })
    .click();
  await page
    .getByRole('navigation', { name: 'Dias' })
    .getByRole('link', { name: /horários?$/ })
    .last()
    .click();
  const form = page.getByRole('form', { name: 'Seus dados' });
  await expect(form).toBeVisible();
  await expectNoViolations(page, '/agendar (formulário)');

  await form.getByRole('radio').last().check();
  await form.getByLabel('Nome', { exact: true }).fill('Paciente Teste');
  await form.getByLabel('Telefone (WhatsApp)').fill('+55 00 90000-0901');
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Marcar consulta' }).click();
  await expect(page).toHaveURL(/\/consulta\/[A-Za-z0-9_.-]+\?marcada=1$/);
  await expectNoViolations(page, '/consulta/<link>');
  // A valid link's page (not just the "link problem" one) also leads back to the start.
  const home = page.getByRole('main').getByRole('link', { name: 'Voltar ao início', exact: true });
  await expect(home).toBeVisible();
  const link = new URL(page.url()).pathname;
  await page.goto(`${link}/remarcar`);
  await expectNoViolations(page, '/consulta/<link>/remarcar');
  await expect(home).toBeVisible();
});

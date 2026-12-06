import { expect, test, type Page } from '@playwright/test';

/** Screenshots for the README. Only fictitious example data appears in them. */

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `docs/screenshots/${name}.png`, animations: 'disabled' });

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  // The Next.js dev tools badge is not part of the app.
  await page
    .addStyleTag({ content: 'nextjs-portal { display: none !important; }' })
    .catch(() => {});
}

test('README screenshots', async ({ page }) => {
  test.setTimeout(180_000);

  await page.goto('/');
  await settle(page);
  await shot(page, '01-inicio');

  await page.goto('/agendar');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Consulta 50 min · Presencial/ })
    .click();
  await page
    .getByRole('navigation', { name: 'Dias' })
    .getByRole('link', { name: /horários?$/ })
    .nth(1)
    .click();
  await expect(page.getByRole('form', { name: 'Seus dados' })).toBeVisible();
  await settle(page);
  await shot(page, '02-agendamento-online');

  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Entrar como médica' }).click();
  await expect(page).toHaveURL(/\/painel$/);
  await settle(page);
  await shot(page, '03-painel-hoje');

  await page.goto('/painel/agenda?visao=semana');
  await settle(page);
  await shot(page, '04-agenda-semana');

  await page.goto('/painel/conversas');
  await settle(page);
  await shot(page, '05-conversas');

  await page.goto('/demo/whatsapp');
  const box = page.getByRole('textbox', { name: 'Mensagem' });
  await expect(box).toBeEnabled();
  await box.fill('oi');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByText('Atendimento automático').first()).toBeVisible({ timeout: 20_000 });
  await expect(box).toHaveValue('');
  await page.getByRole('button', { name: 'Qual o endereço?' }).click();
  await expect(page.getByText(/Rua Exemplo/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('region', { name: 'Conversa no WhatsApp' }).scrollIntoViewIfNeeded();
  await settle(page);
  await shot(page, '06-simulador-whatsapp');

  await page.goto('/demo/outbox');
  await settle(page);
  await shot(page, '07-caixa-de-saida');
});

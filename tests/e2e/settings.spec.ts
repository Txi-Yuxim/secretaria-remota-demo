import { expect, test, type Page } from '@playwright/test';

async function loginAs(page: Page, who: 'médica' | 'secretária') {
  await page.goto('/entrar');
  await page.getByRole('button', { name: `Entrar como ${who}` }).click();
  await expect(page).toHaveURL(/\/painel$/);
}

const main = (page: Page) => page.getByRole('main');
const DEADLINE = 'Prazo para cancelar ou remarcar sem custo (horas antes)';

test('the doctor edits the scheduling rules', async ({ page }) => {
  await loginAs(page, 'médica');
  await page
    .getByRole('navigation', { name: 'Painel' })
    .getByRole('link', { name: 'Configurações' })
    .click();
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Configurações');

  const form = page.getByRole('form', { name: 'Regras da agenda' });
  await expect(form.getByLabel(DEADLINE)).toHaveValue('24');
  // Out-of-range values are stopped by the browser (min/max); the server's own messages are
  // covered by the unit tests of parseSchedulingSettingsForm.
  await expect(form.getByLabel('Horários oferecidos a cada (minutos)')).toHaveAttribute('min', '5');
  await form.getByLabel(DEADLINE).fill('48');
  await form.getByRole('button', { name: 'Salvar regras' }).click();
  await expect(form.getByRole('status')).toHaveText('Regras salvas. Valem a partir de agora.');

  await page.goto('/painel/minha-agenda');
  await expect(
    main(page).getByText('Prazo para cancelar ou remarcar sem custo: 48 h'),
  ).toBeVisible();

  // Back to the default, so other specs see the usual rules.
  await page.goto('/painel/configuracoes');
  await form.getByLabel(DEADLINE).fill('24');
  await form.getByRole('button', { name: 'Salvar regras' }).click();
  await expect(form.getByRole('status')).toHaveText('Regras salvas. Valem a partir de agora.');
});

test('the secretary cannot open or see the settings', async ({ page }) => {
  await loginAs(page, 'secretária');
  await expect(
    page.getByRole('navigation', { name: 'Painel' }).getByRole('link', { name: 'Configurações' }),
  ).toHaveCount(0);
  await page.goto('/painel/configuracoes');
  await expect(page).toHaveURL(/\/painel$/);
  await page.goto('/painel/minha-agenda');
  await expect(main(page).getByText('Só a médica muda estas regras.')).toBeVisible();
});

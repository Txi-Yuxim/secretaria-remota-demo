import { expect, test } from '@playwright/test';

/**
 * "Restaurar demonstração" in the browser. Its own project, run after every other spec: it
 * replaces the database with the example data, which the other specs do not expect.
 */
test('"Restaurar demonstração" brings the example data back and real time', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Entrar como médica' }).click();
  await expect(page).toHaveURL(/\/painel$/);
  const main = page.getByRole('main');

  await main.getByRole('button', { name: '+1 hora' }).click();
  await expect(main.getByText(/\(tempo simulado, à frente do real\)/)).toBeVisible();

  const form = main.getByRole('form', { name: 'Restaurar demonstração' });
  await form.getByRole('button', { name: 'Restaurar demonstração' }).click();
  await form.getByRole('button', { name: 'Sim, restaurar' }).click();
  await expect(form.getByRole('status')).toHaveText(
    'Demonstração restaurada: os dados de exemplo voltaram.',
    { timeout: 30_000 },
  );
  // Still signed in, back to real time, with the example patients.
  await expect(main.getByText(/\(horário real\)/)).toBeVisible();
  await page.goto('/painel/pacientes?busca=Exemplo');
  await expect(page.getByRole('main').getByText('Ana Exemplo')).toBeVisible();
});

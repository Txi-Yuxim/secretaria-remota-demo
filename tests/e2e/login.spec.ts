import { expect, test } from '@playwright/test';

test('shows the demo warning on every page', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('note')).toHaveText(
    'Ambiente de demonstração, não insira dados reais',
  );
});

test('panel requires login', async ({ page }) => {
  await page.goto('/painel');
  await expect(page).toHaveURL(/\/entrar$/);
});

test('quick login as the doctor, then logout', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Entrar como médica' }).click();

  await expect(page).toHaveURL(/\/painel$/);
  await expect(page.getByText('Dra. Marina Exemplo')).toBeVisible();
  await expect(page.getByText('Médica', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await page.goto('/painel');
  await expect(page).toHaveURL(/\/entrar$/);
});

test('quick login as the secretary', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Entrar como secretária' }).click();
  await expect(page).toHaveURL(/\/painel$/);
  await expect(page.getByText('Júlio Exemplo')).toBeVisible();
});

test('wrong password shows an error', async ({ page }) => {
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill('medica@example.com');
  await page.getByLabel('Senha').fill('senha-errada');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  // Scoped to <main>: Next adds its own role="alert" route announcer.
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('E-mail ou senha incorretos.');
});

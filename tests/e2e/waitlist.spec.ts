import { expect, test, type Page } from '@playwright/test';

/** A weekday at least `weeksAhead` weeks from now, as YYYY-MM-DD (the seed opens Mon–Fri). */
function futureWeekday(weekday: number, weeksAhead: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 7 * weeksAhead);
  while (date.getUTCDay() !== weekday) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

async function loginAs(page: Page, who: 'médica' | 'secretária') {
  await page.goto('/entrar');
  await page.getByRole('button', { name: `Entrar como ${who}` }).click();
  await expect(page).toHaveURL(/\/painel$/);
}

const main = (page: Page) => page.getByRole('main');

test('a cancelled time is offered to the waiting list, and accepted by the link', async ({
  page,
}) => {
  // Week 5: out of the other specs' way, and well inside the 60-day booking window.
  const day = futureWeekday(3, 5);
  await loginAs(page, 'secretária');

  // Paula is registered and goes on the waiting list for that day.
  await page.goto('/painel/pacientes/novo');
  const patientForm = page.getByRole('form', { name: 'Novo paciente' });
  await patientForm.getByLabel('Nome').fill('Paula Exemplo');
  await patientForm.getByLabel('Telefone (WhatsApp)').fill('+55 00 90000-0302');
  await patientForm.getByRole('button', { name: 'Cadastrar' }).click();
  await expect(page).toHaveURL(/\/painel\/pacientes\/[0-9a-f-]+$/);

  // Quésia holds 09:00 that day.
  await page.goto(`/painel/agenda/nova?data=${day}`);
  const booking = page.getByRole('form', { name: 'Marcar consulta' });
  await booking.getByRole('radio', { name: '09:00' }).check();
  await booking.getByRole('button', { name: 'Paciente novo' }).click();
  await booking.getByLabel('Nome').fill('Quésia Exemplo');
  await booking.getByLabel('Telefone (WhatsApp)').fill('+55 00 90000-0303');
  await booking.getByRole('button', { name: 'Marcar consulta' }).click();
  await expect(page).toHaveURL(/criada=1$/);
  const appointmentUrl = page.url();

  await page
    .getByRole('navigation', { name: 'Painel' })
    .getByRole('link', { name: 'Lista de espera' })
    .click();
  const add = page.getByRole('form', { name: 'Colocar na lista de espera' });
  await add.getByLabel('Buscar por nome ou telefone').fill('Paula');
  await add.getByRole('radio', { name: /Paula Exemplo/ }).check();
  await add.getByLabel('De (data)').fill(day);
  await add.getByLabel('Até (data)').fill(day);
  await add.getByRole('button', { name: 'Colocar na lista' }).click();
  await expect(add.getByRole('status')).toHaveText('Paciente colocado na lista de espera.');
  await expect(main(page).getByRole('link', { name: 'Paula Exemplo' })).toBeVisible();

  // Quésia cancels: the time goes to Paula, first in line.
  await page.goto(appointmentUrl.replace(/\?.*$/, ''));
  await main(page).getByText('Cancelar consulta').click();
  await main(page).getByRole('button', { name: 'Confirmar cancelamento' }).click();
  await expect(main(page).getByText('Cancelada', { exact: true })).toBeVisible();

  await page.goto('/painel/lista-de-espera');
  await expect(main(page).getByText('Horário oferecido')).toBeVisible();

  await page.goto('/demo/outbox');
  const offer = main(page)
    .getByRole('listitem')
    .filter({ hasText: '90000-0302' })
    .filter({ hasText: 'Abriu um horário com Dra. Marina Exemplo' });
  await expect(offer).toHaveCount(1);
  await expect(offer).not.toContainText('Paula');
  await offer.getByRole('link').click();

  await expect(page).toHaveURL(/\/lista-de-espera\/[\w-]+\.[\w-]+$/);
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Abriu um horário');
  await expect(main(page).getByText('09:00 às 09:50')).toBeVisible();
  await main(page).getByRole('button', { name: 'Quero este horário' }).click();
  await expect(page).toHaveURL(/\/consulta\/[\w-]+\.[\w-]+\?marcada=1$/);
  await expect(main(page).getByRole('status')).toHaveText('Consulta marcada.');
  await expect(main(page).getByText('09:00 às 09:50')).toBeVisible();

  // Booked: Paula leaves the list.
  await page.goto('/painel/lista-de-espera');
  await expect(main(page).getByRole('link', { name: 'Paula Exemplo' })).toHaveCount(0);
});

import { expect, test, type Page } from '@playwright/test';

/** A weekday at least `weeksAhead` weeks from now, as YYYY-MM-DD (the seed opens Mon–Fri). */
function futureWeekday(weekday: number, weeksAhead: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 7 * weeksAhead);
  while (date.getUTCDay() !== weekday) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

const toBr = (iso: string) => iso.split('-').reverse().join('/');

async function loginAs(page: Page, who: 'médica' | 'secretária') {
  await page.goto('/entrar');
  await page.getByRole('button', { name: `Entrar como ${who}` }).click();
  await expect(page).toHaveURL(/\/painel$/);
}

const main = (page: Page) => page.getByRole('main');

test('book, reschedule and cancel an appointment for a new patient', async ({ page }) => {
  const day = futureWeekday(1, 2);
  await loginAs(page, 'secretária');
  await page.goto(`/painel/agenda/nova?data=${day}`);

  const form = page.getByRole('form', { name: 'Marcar consulta' });
  await form.getByRole('radio', { name: '09:00' }).check();
  await form.getByRole('button', { name: 'Paciente novo' }).click();
  await expect(form.getByLabel('CPF (opcional)')).toHaveCount(0); // no CPF in the demo
  await form.getByLabel('Nome').fill('Helena Exemplo');
  await form.getByLabel('Telefone (WhatsApp)').fill('(11) 91234-5678');
  await form.getByRole('button', { name: 'Marcar consulta' }).click();
  await expect(form.getByRole('alert')).toContainText('DDD 00');

  await form.getByLabel('Telefone (WhatsApp)').fill('+55 00 90000-0101');
  await form.getByRole('button', { name: 'Marcar consulta' }).click();
  await expect(page).toHaveURL(/\/painel\/agenda\/[0-9a-f-]+\?criada=1$/);
  await expect(main(page).getByRole('status')).toHaveText('Consulta marcada.');
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('09:00–09:50');
  await expect(main(page).getByRole('link', { name: 'Helena Exemplo' })).toBeVisible();

  // Reschedule to 10:00 the same day.
  const reschedule = page.getByRole('form', { name: 'Remarcar consulta' });
  await reschedule.getByRole('radio', { name: '10:00' }).check();
  await reschedule.getByRole('button', { name: 'Remarcar' }).click();
  await expect(main(page).getByRole('status')).toHaveText('Consulta remarcada.');
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('10:00–10:50');

  // Day and week views show it.
  await page.goto(`/painel/agenda?data=${day}`);
  await expect(main(page).getByRole('link', { name: /10:00.*Helena Exemplo/ })).toBeVisible();
  await page.goto(`/painel/agenda?data=${day}&visao=semana`);
  await expect(main(page).getByRole('link', { name: /Helena Exemplo/ })).toBeVisible();
  await main(page)
    .getByRole('link', { name: /Helena Exemplo/ })
    .click();

  // Cancel.
  await main(page).getByText('Cancelar consulta').click();
  await main(page).getByRole('button', { name: 'Confirmar cancelamento' }).click();
  await expect(main(page).getByText('Cancelada', { exact: true })).toBeVisible();
});

test('double booking is refused, even as a fitted-in time', async ({ page }) => {
  const day = futureWeekday(2, 2);
  await loginAs(page, 'médica');

  for (const [name, phone, time] of [
    ['Igor Exemplo', '+55 00 90000-0102', '14:00'],
    ['Júlia Exemplo', '+55 00 90000-0103', '14:30'],
  ] as const) {
    await page.goto(`/painel/agenda/nova?data=${day}`);
    const form = page.getByRole('form', { name: 'Marcar consulta' });
    await form.getByLabel('Outro horário (encaixe)').fill(time);
    await form.getByRole('button', { name: 'Paciente novo' }).click();
    await form.getByLabel('Nome').fill(name);
    await form.getByLabel('Telefone (WhatsApp)').fill(phone);
    await form.getByRole('button', { name: 'Marcar consulta' }).click();
    if (time === '14:00') await expect(page).toHaveURL(/criada=1$/);
    else {
      await expect(form.getByRole('alert')).toHaveText(
        'Esse horário já está ocupado por outra consulta.',
      );
    }
  }

  // The taken slot is no longer offered (14:00 plus the 10-minute buffer).
  await page.goto(`/painel/agenda/nova?data=${day}`);
  const form = page.getByRole('form', { name: 'Marcar consulta' });
  await expect(form.getByRole('radio', { name: '14:00' })).toHaveCount(0);
  await expect(form.getByRole('radio', { name: '14:30' })).toHaveCount(0);
  await expect(form.getByRole('radio', { name: '15:00' })).toBeVisible();
});

test('my agenda: service types, weekly hours and blocks', async ({ page }) => {
  const day = futureWeekday(3, 3);
  await loginAs(page, 'secretária');
  await page.goto('/painel/minha-agenda');

  await main(page).getByText('+ Novo tipo de consulta').click();
  const typeForm = page.getByRole('form', { name: 'Novo tipo de consulta' });
  await typeForm.getByLabel('Nome').fill('Retorno');
  await typeForm.getByLabel('Duração (minutos)').fill('30');
  await typeForm.getByRole('button', { name: 'Cadastrar tipo' }).click();
  await expect(typeForm.getByRole('status')).toHaveText('Tipo cadastrado.');
  await expect(main(page).getByText('30 min · Presencial')).toBeVisible();

  await main(page).getByText('+ Novo horário').click();
  const ruleForm = page.getByRole('form', { name: 'Novo horário' });
  await ruleForm.getByLabel('Dia da semana').selectOption({ label: 'sábado' });
  await ruleForm.getByLabel('Início').fill('09:00');
  await ruleForm.getByLabel('Fim').fill('12:00');
  await ruleForm.getByRole('button', { name: 'Cadastrar horário' }).click();
  await expect(ruleForm.getByRole('status')).toHaveText('Horário cadastrado.');
  await expect(main(page).getByText(/sábado\s*09:00–12:00/)).toBeVisible();

  await main(page).getByText('+ Novo bloqueio ou extra').click();
  const blockForm = page.getByRole('form', { name: 'Novo bloqueio ou extra' });
  await blockForm.getByLabel('De (data)').fill(day);
  await blockForm.getByLabel('Descrição (opcional)').fill('Congresso');
  await blockForm.getByRole('button', { name: 'Cadastrar' }).click();
  await expect(blockForm.getByRole('status')).toHaveText('Bloqueio cadastrado.');
  await expect(main(page).getByText('Bloqueio: Congresso')).toBeVisible();

  // A blocked day offers no free time.
  await page.goto(`/painel/agenda?data=${day}`);
  await expect(main(page).getByText(/Bloqueado \(Congresso\)/)).toBeVisible();
  await expect(
    main(page).getByText('Nenhum horário livre para este tipo neste dia.'),
  ).toBeVisible();
});

test('CSV import: preview with line errors explaining the demo rules, then import', async ({
  page,
}) => {
  const day = toBr(futureWeekday(4, 2));
  await loginAs(page, 'médica');
  await page.goto('/painel/importar');

  const csv = [
    'data;hora;paciente;telefone;email;tipo;cpf',
    `${day};09:00;Kátia Exemplo;+55 00 90000-0104;katia@example.com;Consulta;`,
    `${day};10:00;Luís Real;(11) 91234-5678;luis@gmail.com;Consulta;`,
    `${day};11:00;Marta Exemplo;+55 00 90000-0105;;Consulta;123.456.789-09`,
  ].join('\n');
  await main(page).getByLabel('…ou cole o conteúdo').fill(csv);
  await main(page).getByRole('button', { name: 'Pré-visualizar' }).click();

  await expect(main(page).getByText('1 consulta pronta para importar.')).toBeVisible();
  await expect(main(page).getByText('2 linhas com erro')).toBeVisible();
  await expect(main(page).getByText('Linha 3:')).toBeVisible();
  await expect(main(page).getByText(/só vale telefone fictício, com DDD 00/)).toBeVisible();
  await expect(main(page).getByText(/só vale e-mail de domínio reservado/)).toBeVisible();
  await expect(main(page).getByText(/o CPF não é aceito/)).toBeVisible();

  await main(page).getByRole('button', { name: 'Importar 1 consulta' }).click();
  await expect(main(page).getByRole('status')).toHaveText('1 consulta importada');
  await expect(main(page).getByText('1 paciente novo cadastrado.')).toBeVisible();
});

test('patients: register, search and edit, with no CPF field in the demo', async ({ page }) => {
  await loginAs(page, 'secretária');
  await page.goto('/painel/pacientes/novo');
  await expect(page.getByLabel('CPF (opcional)')).toHaveCount(0);

  const form = page.getByRole('form', { name: 'Novo paciente' });
  await form.getByLabel('Nome').fill('Nina Exemplo');
  await form.getByLabel('Telefone (WhatsApp)').fill('+55 00 90000-0106');
  await form.getByLabel('E-mail (opcional)').fill('nina@gmail.com');
  await form.getByRole('button', { name: 'Cadastrar' }).click();
  await expect(form.getByRole('alert')).toContainText('@example.com');

  await form.getByLabel('E-mail (opcional)').fill('nina@example.com');
  await form.getByRole('button', { name: 'Cadastrar' }).click();
  await expect(page).toHaveURL(/\/painel\/pacientes\/[0-9a-f-]+$/);
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Nina Exemplo');

  const edit = page.getByRole('form', { name: 'Dados do paciente' });
  await edit.getByLabel('Nome').fill('Nina Exemplo Souza');
  await edit.getByRole('button', { name: 'Salvar' }).click();
  await expect(edit.getByRole('status')).toHaveText('Dados salvos.');

  await page.goto('/painel/pacientes?busca=souza');
  await expect(main(page).getByRole('link', { name: /Nina Exemplo Souza/ })).toBeVisible();
});

test('weekly period until midnight shows 24:00 when edited', async ({ page }) => {
  await loginAs(page, 'médica');
  await page.goto('/painel/minha-agenda');
  await main(page).getByText('+ Novo horário').click();
  const ruleForm = page.getByRole('form', { name: 'Novo horário' });
  await ruleForm.getByLabel('Dia da semana').selectOption({ label: 'domingo' });
  await ruleForm.getByLabel('Início').fill('18:00');
  await ruleForm.getByLabel('Fim').fill('24:00');
  await ruleForm.getByRole('button', { name: 'Cadastrar horário' }).click();
  await expect(ruleForm.getByRole('status')).toHaveText('Horário cadastrado.');

  const summary = main(page).getByText(/domingo\s*18:00–24:00/);
  await expect(summary).toBeVisible();
  await summary.click();
  const editForm = page.getByRole('form', { name: 'Editar horário' }).filter({
    has: page.locator('input[name="end"][value="24:00"]'),
  });
  await expect(editForm.getByLabel('Fim')).toHaveValue('24:00');

  // Saving without touching it keeps midnight (not 23:59).
  await editForm.getByRole('button', { name: 'Salvar horário' }).click();
  await expect(editForm.getByRole('status')).toHaveText('Horário atualizado.');
  await expect(main(page).getByText(/domingo\s*18:00–24:00/)).toBeVisible();
});

async function bookAt(page: Page, day: string, time: string, name: string, phone: string) {
  await page.goto(`/painel/agenda/nova?data=${day}`);
  const form = page.getByRole('form', { name: 'Marcar consulta' });
  await form.getByLabel('Outro horário (encaixe)').fill(time);
  await form.getByRole('button', { name: 'Paciente novo' }).click();
  await form.getByLabel('Nome').fill(name);
  await form.getByLabel('Telefone (WhatsApp)').fill(phone);
  await form.getByRole('button', { name: 'Marcar consulta' }).click();
  await expect(page).toHaveURL(/criada=1$/);
}

test('a block over booked appointments: the team keeps one and cancels the other', async ({
  page,
}) => {
  const day = futureWeekday(5, 3);
  await loginAs(page, 'secretária');
  await bookAt(page, day, '09:00', 'Olga Exemplo', '+55 00 90000-0107');
  await bookAt(page, day, '15:00', 'Paulo Exemplo', '+55 00 90000-0108');

  await page.goto('/painel/minha-agenda');
  await main(page).getByText('+ Novo bloqueio ou extra').click();
  const blockForm = page.getByRole('form', { name: 'Novo bloqueio ou extra' });
  await blockForm.getByLabel('De (data)').fill(day);
  await blockForm.getByLabel('Descrição (opcional)').fill('Viagem');
  await blockForm.getByRole('button', { name: 'Cadastrar' }).click();

  // Nothing is cancelled on its own: the team sees the list and decides.
  await expect(page).toHaveURL(/\/painel\/minha-agenda\/bloqueios\/[0-9a-f-]+$/);
  await expect(main(page).getByRole('status')).toContainText('Há 2 consultas marcadas');
  await main(page)
    .getByRole('group', { name: /Olga Exemplo/ })
    .getByLabel('Manter')
    .check();
  await main(page)
    .getByRole('group', { name: /Paulo Exemplo/ })
    .getByLabel('Cancelar')
    .check();
  await main(page).getByRole('button', { name: 'Aplicar decisões' }).click();

  await expect(page).toHaveURL(/\/painel\/minha-agenda\?mantidas=1&canceladas=1$/);
  await expect(main(page).getByRole('status')).toHaveText(
    'Decisões aplicadas: 1 consulta mantida, 1 cancelada.',
  );
  await expect(
    main(page).getByRole('link', { name: /1 consulta marcada neste período/ }),
  ).toBeVisible();

  await page.goto(`/painel/agenda?data=${day}`);
  await expect(main(page).getByRole('link', { name: /Olga Exemplo.*Agendada/ })).toBeVisible();
  await expect(main(page).getByRole('link', { name: /Paulo Exemplo.*Cancelada/ })).toBeVisible();
});

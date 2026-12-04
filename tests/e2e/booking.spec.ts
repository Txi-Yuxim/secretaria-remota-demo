import { expect, test } from '@playwright/test';

/** A weekday at least `weeksAhead` weeks from now, as YYYY-MM-DD (the seed opens Mon–Fri). */
function futureWeekday(weekday: number, weeksAhead: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 7 * weeksAhead);
  while (date.getUTCDay() !== weekday) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

const main = (page: import('@playwright/test').Page) => page.getByRole('main');

test('patient books online, confirms, reschedules and cancels through the link', async ({
  page,
}) => {
  // Weeks 2–3 are used by the panel specs; this one stays out of their way.
  const day = futureWeekday(4, 4);
  await page.goto('/');
  await page.getByRole('link', { name: 'Agendar consulta' }).click();
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Agendar consulta');

  await main(page)
    .getByRole('link', { name: /^Consulta 50 min · Presencial/ })
    .click();
  await expect(page).toHaveURL(/\/agendar\?tipo=[0-9a-f-]+$/);
  await page.goto(`${page.url()}&de=${day}&data=${day}`);

  const form = page.getByRole('form', { name: 'Seus dados' });
  await expect(form.getByLabel(/CPF/)).toHaveCount(0); // no CPF in the demo
  await form.getByRole('radio', { name: '09:00' }).check();
  await form.getByLabel('Nome', { exact: true }).fill('Rita Exemplo');
  await form.getByLabel('Telefone (WhatsApp)').fill('(11) 91234-5678');
  await form.getByLabel('E-mail (opcional)').fill('rita@example.com');
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Marcar consulta' }).click();
  await expect(
    form.getByText(/Na demonstração só vale telefone fictício, com DDD 00/),
  ).toBeVisible();

  await form.getByLabel('Telefone (WhatsApp)').fill('+55 00 90000-0201');
  await form.getByRole('button', { name: 'Marcar consulta' }).click();
  await expect(page).toHaveURL(/\/consulta\/[A-Za-z0-9_.-]+\?marcada=1$/);
  await expect(main(page).getByRole('status')).toHaveText('Consulta marcada.');
  await expect(main(page).getByText('09:00 às 09:50')).toBeVisible();
  await expect(main(page).getByText('Dra. Marina Exemplo')).toBeVisible();
  // The page shows nothing about the patient, only the appointment.
  await expect(main(page).getByText('Rita Exemplo')).toHaveCount(0);
  await expect(main(page).getByLabel('Link desta consulta')).toHaveValue(/\/consulta\//);
  const link = new URL(page.url()).pathname;

  await main(page).getByRole('button', { name: 'Confirmar presença' }).click();
  await expect(main(page).getByRole('status')).toHaveText('Presença confirmada. Obrigado!');
  await expect(main(page).getByText('Presença confirmada', { exact: true })).toBeVisible();

  await main(page).getByRole('link', { name: 'Remarcar' }).click();
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Remarcar consulta');
  await page.goto(`${link}/remarcar?de=${day}&data=${day}`);
  const reschedule = page.getByRole('form', { name: 'Novo horário' });
  await reschedule.getByRole('radio', { name: '10:00' }).check();
  // Weeks ahead: well before the 24 h deadline, so no warning.
  await expect(reschedule.getByRole('status')).toHaveCount(0);
  await reschedule.getByRole('button', { name: 'Remarcar para este horário' }).click();
  await expect(main(page).getByRole('status')).toHaveText('Consulta remarcada.');
  await expect(main(page).getByText('10:00 às 10:50')).toBeVisible();
  await expect(main(page).getByText('Remarcações restantes: 1.')).toBeVisible();

  await main(page).getByText('Cancelar consulta').click();
  await main(page).getByRole('button', { name: 'Sim, cancelar a consulta' }).click();
  await expect(main(page).getByRole('status')).toHaveText(
    'Consulta cancelada. O horário ficou livre para outra pessoa.',
  );
  await expect(main(page).getByText('Cancelada', { exact: true })).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Confirmar presença' })).toHaveCount(0);

  // The freed time is offered again.
  await page.goto(`/agendar`);
  await main(page)
    .getByRole('link', { name: /^Consulta 50 min · Presencial/ })
    .click();
  await expect(page).toHaveURL(/\/agendar\?tipo=[0-9a-f-]+$/);
  await page.goto(`${page.url()}&de=${day}&data=${day}`);
  await expect(
    page.getByRole('form', { name: 'Seus dados' }).getByRole('radio', { name: '10:00' }),
  ).toBeVisible();
});

const DEADLINE = 'Prazo para cancelar ou remarcar sem custo (horas antes)';

async function setChangeDeadline(page: import('@playwright/test').Page, hours: string) {
  await page.goto('/painel/configuracoes');
  const form = page.getByRole('form', { name: 'Regras da agenda' });
  await form.getByLabel(DEADLINE).fill(hours);
  await form.getByRole('button', { name: 'Salvar regras' }).click();
  await expect(form.getByRole('status')).toHaveText('Regras salvas. Valem a partir de agora.');
}

test('the reschedule page warns about a time already inside the change deadline', async ({
  page,
}) => {
  // With a 30-day deadline, an appointment 6 weeks ahead can still move; a time 3 weeks ahead
  // is already inside the deadline. Days no other spec uses.
  const booked = futureWeekday(1, 6);
  const target = futureWeekday(2, 3);
  await page.goto('/entrar');
  await page.getByRole('button', { name: 'Entrar como médica' }).click();
  await expect(page).toHaveURL(/\/painel$/);
  await setChangeDeadline(page, '720');
  try {
    await page.goto('/agendar');
    await main(page)
      .getByRole('link', { name: /^Consulta 50 min · Presencial/ })
      .click();
    await expect(page).toHaveURL(/\/agendar\?tipo=[0-9a-f-]+$/);
    await page.goto(`${page.url()}&de=${booked}&data=${booked}`);
    const form = page.getByRole('form', { name: 'Seus dados' });
    await form.getByRole('radio', { name: '09:00' }).check();
    await form.getByLabel('Nome', { exact: true }).fill('Sofia Exemplo');
    await form.getByLabel('Telefone (WhatsApp)').fill('+55 00 90000-0202');
    await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: 'Marcar consulta' }).click();
    await expect(page).toHaveURL(/\/consulta\/[A-Za-z0-9_.-]+\?marcada=1$/);
    const link = new URL(page.url()).pathname;

    await page.goto(`${link}/remarcar?de=${target}&data=${target}`);
    const reschedule = page.getByRole('form', { name: 'Novo horário' });
    await reschedule.getByRole('radio', { name: '09:00' }).check();
    await expect(reschedule.getByRole('status')).toContainText(
      'Este horário já está dentro do prazo para cancelar ou remarcar (720 h antes).',
    );
  } finally {
    await setChangeDeadline(page, '24');
  }
});

test('a forged link shows a message and nothing else', async ({ page }) => {
  await page.goto('/consulta/abc.def');
  await expect(main(page).getByRole('alert')).toHaveText(
    'Link inválido. Confira se ele foi copiado inteiro.',
  );
});

test('the public API refuses requests from another site', async ({ request }) => {
  for (const path of ['/api/public/bookings', '/api/public/appointment-links']) {
    const response = await request.post(path, {
      headers: { Origin: 'https://evil.example.org', 'Content-Type': 'application/json' },
      data: { token: 'x', action: 'cancel' },
    });
    expect(response.status()).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, error: 'forbidden_origin' });
  }
});

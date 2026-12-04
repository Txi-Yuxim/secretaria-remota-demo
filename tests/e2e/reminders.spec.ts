import { expect, test, type Page } from '@playwright/test';

/**
 * D3 in the browser: the "booked" message in the simulated outbox, the demo clock bringing the
 * reminder, and the patient confirming through the link in that reminder.
 */

async function loginAs(page: Page, who: 'médica' | 'secretária') {
  await page.goto('/entrar');
  await page.getByRole('button', { name: `Entrar como ${who}` }).click();
  await expect(page).toHaveURL(/\/painel$/);
}

const main = (page: Page) => page.getByRole('main');

/** Local date (YYYY-MM-DD) and time (HH:MM) in São Paulo of an instant. */
function saoPaulo(at: Date): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** The demo clock allows one change every 10 s, for everyone. */
const CLOCK_INTERVAL_MS = 10_500;

test.afterAll(async ({ browser }) => {
  // Leave real time for the other specs, even if the test failed half-way.
  const page = await browser.newPage();
  await loginAs(page, 'médica');
  const reset = page.getByRole('button', { name: 'Voltar ao horário real' });
  if (await reset.isVisible()) {
    await page.waitForTimeout(CLOCK_INTERVAL_MS);
    await reset.click();
    await expect(page.getByRole('status').filter({ hasText: 'Agora são' })).toBeVisible();
  }
  await page.close();
});

test('booked message, reminder after "Avançar o tempo", confirmation by the link', async ({
  page,
}) => {
  test.setTimeout(120_000);
  // Tomorrow, one hour later than now: "+1 dia" lands after the reminders and before the start.
  const target = saoPaulo(new Date(Date.now() + 25 * 60 * 60_000));
  await loginAs(page, 'secretária');
  await page.goto(`/painel/agenda/nova?data=${target.date}`);
  const form = page.getByRole('form', { name: 'Marcar consulta' });
  await form.getByLabel('Outro horário (encaixe)').fill(target.time);
  await form.getByRole('button', { name: 'Paciente novo' }).click();
  await form.getByLabel('Nome').fill('Olga Exemplo');
  await form.getByLabel('Telefone (WhatsApp)').fill('+55 00 90000-0301');
  await form.getByRole('button', { name: 'Marcar consulta' }).click();
  await expect(page).toHaveURL(/criada=1$/);
  // The team can copy the patient's link.
  await expect(main(page).getByRole('textbox', { name: 'Link do paciente' })).toHaveValue(
    /\/consulta\/[\w-]+\.[\w-]+$/,
  );

  // Not confirmed yet and within 48 h: pending on the panel.
  await page.goto('/painel');
  const pending = main(page).getByRole('region', { name: 'Confirmações pendentes' });
  await expect(pending.getByRole('link', { name: /Olga Exemplo/ })).toBeVisible();

  // The "booked" message, as it would arrive on WhatsApp: no patient name, no service type.
  await page.goto('/demo/outbox');
  const olga = main(page).getByRole('listitem').filter({ hasText: '90000-0301' });
  const booked = olga.filter({ hasText: 'Consulta marcada com Dra. Marina Exemplo' });
  await expect(booked).toHaveCount(1);
  await expect(booked).not.toContainText('Olga');
  await expect(olga.filter({ hasText: 'Lembrete' })).toHaveCount(0);

  // One day later, the reminders are due.
  await page.goto('/painel');
  await page.getByRole('button', { name: '+1 dia' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Agora são' })).toBeVisible();
  await expect(main(page).getByText(/tempo simulado/)).toBeVisible();
  // One change at a time for everyone: a second press right away is refused.
  const clock = main(page).getByRole('form', { name: 'Avançar o tempo' });
  await clock.getByRole('button', { name: '+1 hora' }).click();
  await expect(clock.getByRole('alert')).toContainText('O relógio acabou de ser mudado');

  await page.goto('/demo/outbox');
  const reminder = olga.filter({ hasText: 'Confirme sua presença' }).first();
  await expect(reminder).toBeVisible();
  await reminder.getByRole('link').click();
  await expect(page).toHaveURL(/\/consulta\/[\w-]+\.[\w-]+$/);
  await main(page).getByRole('button', { name: 'Confirmar presença' }).click();
  await expect(main(page).getByRole('status')).toHaveText('Presença confirmada. Obrigado!');

  await page.goto('/painel');
  await expect(
    main(page)
      .getByRole('region', { name: 'Confirmações pendentes' })
      .getByRole('link', { name: /Olga Exemplo/ }),
  ).toHaveCount(0);

  // Back to real time (one change every 10 s).
  await page.waitForTimeout(CLOCK_INTERVAL_MS);
  await page.getByRole('button', { name: 'Voltar ao horário real' }).click();
  await expect(main(page).getByText(/\(horário real\)/)).toBeVisible();
});

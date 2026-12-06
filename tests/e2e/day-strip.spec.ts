import { expect, test, type Page } from '@playwright/test';

/** The day selector of the public booking page: screens of 14 days, back and forth. */

function saoPauloDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(at);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const days = (page: Page) => page.getByRole('navigation', { name: 'Dias' });

test('"Próximos dias" and "Dias anteriores" move by 14 days, within the booking window', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const today = saoPauloDate(new Date());
  await page.goto('/agendar');
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Consulta 50 min · Presencial/ })
    .click();
  await expect(page).toHaveURL(/\/agendar\?tipo=[0-9a-f-]+$/);

  // First screen: from today, nothing before it.
  await expect(days(page).getByRole('listitem')).toHaveCount(14);
  await expect(days(page).getByRole('link', { name: /Dias anteriores/ })).toHaveCount(0);

  await days(page)
    .getByRole('link', { name: /Próximos dias/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`&de=${addDays(today, 14)}$`));
  await expect(days(page).getByRole('link', { name: /Dias anteriores/ })).toBeVisible();

  await days(page)
    .getByRole('link', { name: /Dias anteriores/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`&de=${today}$`));
  await expect(days(page).getByRole('link', { name: /Dias anteriores/ })).toHaveCount(0);

  // A day with free times opens the form for that day, marked as the current one.
  await days(page)
    .getByRole('link', { name: /Próximos dias/ })
    .click();
  const withTimes = days(page)
    .getByRole('link', { name: /horários?$/ })
    .first();
  await withTimes.click();
  await expect(page).toHaveURL(/&data=\d{4}-\d{2}-\d{2}$/);
  await expect(days(page).locator('[aria-current="date"]')).toHaveCount(1);
  await expect(page.getByRole('form', { name: 'Seus dados' })).toBeVisible();

  // The last screen ends at the maximum advance (60 days in the seed): no "Próximos dias".
  for (let i = 0; i < 10; i++) {
    const next = days(page).getByRole('link', { name: /Próximos dias/ });
    if ((await next.count()) === 0) break;
    const href = (await next.getAttribute('href'))!;
    await next.click();
    await page.waitForURL((url) => url.pathname + url.search === href);
  }
  await expect(days(page).getByRole('link', { name: /Próximos dias/ })).toHaveCount(0);
  const from = new URL(page.url()).searchParams.get('de')!;
  expect(from <= addDays(today, 61)).toBe(true);
  expect(from > addDays(today, 40)).toBe(true);

  // A date outside the window is pulled back into it.
  const url = new URL(page.url());
  url.searchParams.set('de', addDays(today, -30));
  await page.goto(url.toString());
  await expect(days(page).getByRole('link', { name: /Dias anteriores/ })).toHaveCount(0);
});

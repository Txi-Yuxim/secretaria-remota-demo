import { expect, test, type Page } from '@playwright/test';

/**
 * D4 in the browser: the WhatsApp simulator talks to the real chatbot (FAQ, booking, hand-off,
 * emergency), the team answers from the panel's inbox, and the doctor edits the FAQ. Every test
 * gives its conversation back to the bot at the end, so no alert is left for the other specs.
 */

async function loginAs(page: Page, who: 'médica' | 'secretária') {
  await page.goto('/entrar');
  await page.getByRole('button', { name: `Entrar como ${who}` }).click();
  await expect(page).toHaveURL(/\/painel$/);
}

const main = (page: Page) => page.getByRole('main');
const chat = (page: Page) =>
  page
    .getByRole('region', { name: 'Conversa no WhatsApp' })
    .getByRole('list', { name: 'Mensagens' });

/** Opens the simulator as the patient of a fictitious number. */
async function openSimulator(page: Page, phone: string) {
  await page.goto('/demo/whatsapp');
  const form = page.getByRole('form', { name: 'Número do paciente' });
  await form.getByLabel('Seu número (fictício, DDD 00)').fill(phone);
  await form.getByRole('button', { name: 'Usar' }).click();
}

async function say(page: Page, text: string) {
  const before = await chat(page).getByRole('listitem').count();
  const form = page.getByRole('form', { name: 'Escrever mensagem' });
  await form.getByLabel('Mensagem').fill(text);
  await form.getByRole('button', { name: 'Enviar' }).click();
  await expect(form.getByLabel('Mensagem')).toHaveValue('');
  await expect.poll(() => chat(page).getByRole('listitem').count()).toBeGreaterThan(before);
}

/** The conversation of a number in the panel's inbox. */
async function openConversation(page: Page, phoneEnd: string) {
  await page.goto('/painel/conversas');
  await main(page).getByRole('link').filter({ hasText: phoneEnd }).click();
  await expect(page).toHaveURL(/\/painel\/conversas\/[\w-]+$/);
}

async function giveBack(page: Page, phoneEnd: string) {
  await openConversation(page, phoneEnd);
  await main(page).getByRole('button', { name: 'Devolver ao robô' }).click();
  // Back with the bot: the badge says so and the button is gone.
  await expect(main(page).getByText('Atendimento automático', { exact: true })).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Devolver ao robô' })).toHaveCount(0);
}

test('FAQ, two misses, then the secretary answers from the inbox', async ({ page }) => {
  await openSimulator(page, '+55 00 90000-0401');
  await say(page, 'oi');
  await expect(chat(page)).toContainText('1. Marcar consulta');
  await page.getByRole('button', { name: 'Qual o endereço?' }).click();
  await expect(chat(page)).toContainText('Rua Exemplo, 123');

  await say(page, 'xpto qwerty');
  await expect(chat(page)).toContainText('Desculpe, não entendi.');
  await say(page, 'asdf zxcv');
  await expect(chat(page)).toContainText('Chamei uma pessoa da equipe');

  // Real contact data is refused in the demo, and nothing is sent.
  await page
    .getByRole('form', { name: 'Escrever mensagem' })
    .getByLabel('Mensagem')
    .fill('me liga no (11) 91234-5678');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(main(page).getByRole('alert')).toContainText(
    'não escreva telefone, e-mail ou CPF reais',
  );

  await loginAs(page, 'secretária');
  await expect(page.getByRole('status').filter({ hasText: 'esperando uma pessoa' })).toBeVisible();
  await openConversation(page, '90000-0401');
  await expect(main(page).getByText('Motivo: o robô não entendeu duas vezes')).toBeVisible();
  const reply = main(page).getByRole('form', { name: 'Responder ao paciente' });
  await reply.getByLabel('Mensagem').fill('Olá! Aqui é a equipe. Como posso ajudar?');
  await reply.getByRole('button', { name: 'Enviar resposta' }).click();
  await expect(reply.getByRole('status')).toHaveText('Resposta enviada.');
  await expect(main(page).getByText('Com a equipe', { exact: true })).toBeVisible();

  // The patient sees the answer; the bot stays quiet while the team has the chat.
  await page.goto('/demo/whatsapp');
  await expect(chat(page)).toContainText('Olá! Aqui é a equipe. Como posso ajudar?');
  await expect(chat(page).getByText('Equipe do consultório')).toBeVisible();

  await giveBack(page, '90000-0401');
});

test('emergency: the fixed text at once and a red alert on the panel', async ({ page }) => {
  await openSimulator(page, '+55 00 90000-0402');
  await page.getByRole('button', { name: 'Estou com dor no peito' }).click();
  await expect(chat(page)).toContainText('SAMU, no 192');
  await expect(chat(page)).toContainText('CVV, no 188');

  await loginAs(page, 'médica');
  const alert = page.getByRole('alert').filter({ hasText: 'Urgência no WhatsApp' });
  await expect(alert).toBeVisible();
  await alert.getByRole('link', { name: 'Abrir conversas' }).click();
  await main(page).getByRole('link').filter({ hasText: '90000-0402' }).click();
  await expect(main(page).getByText('Motivo: URGÊNCIA: palavra de risco')).toBeVisible();
  await main(page).getByRole('button', { name: 'Assumir conversa' }).click();
  await expect(main(page).getByText('Com a equipe', { exact: true })).toBeVisible();
  await expect(alert).toHaveCount(0);

  await giveBack(page, '90000-0402');
});

test('books through the chat and gets the patient link', async ({ page }) => {
  await openSimulator(page, '+55 00 90000-0403');
  await say(page, 'quero marcar uma consulta');
  await expect(chat(page)).toContainText('Qual tipo de consulta?');
  await say(page, '1');
  await expect(chat(page)).toContainText('Escolha o dia.');
  await say(page, '1');
  await expect(chat(page)).toContainText('Horários livres em');
  await say(page, '1');
  await expect(chat(page)).toContainText('Qual o nome completo');
  await say(page, 'Paciente Teste');
  await expect(chat(page)).toContainText('Texto fictício de demonstração');
  await say(page, 'sim');
  const done = chat(page).getByRole('listitem').filter({ hasText: 'Pronto! Consulta marcada' });
  await expect(done).toBeVisible();
  await expect(done).not.toContainText('Paciente Teste');
  await done.getByRole('link').click();
  await expect(page).toHaveURL(/\/consulta\/[\w-]+\.[\w-]+$/);
  await expect(main(page).getByRole('button', { name: 'Confirmar presença' })).toBeVisible();
});

test('a question about health goes to a person, never to an answer', async ({ page }) => {
  await openSimulator(page, '+55 00 90000-0404');
  await page.getByRole('button', { name: 'Posso tomar remédio antes?' }).click();
  await expect(chat(page)).toContainText('precisa ser respondida por uma pessoa da equipe');

  await loginAs(page, 'secretária');
  await openConversation(page, '90000-0404');
  await expect(main(page).getByText('Motivo: pergunta que só uma pessoa responde')).toBeVisible();
  await giveBack(page, '90000-0404');
});

test('the doctor edits the FAQ and the bot answers with it; the secretary cannot', async ({
  page,
}) => {
  await loginAs(page, 'médica');
  await page.goto('/painel/configuracoes');
  await main(page).getByRole('link', { name: 'Perguntas frequentes' }).click();
  const create = main(page).getByRole('form', { name: 'Nova pergunta' });
  await create.getByLabel('Pergunta').fill('Tem estacionamento?');
  await create.getByLabel('Palavras-chave (separadas por vírgula)').fill('estacionamento, vaga');
  await create.getByLabel('Resposta aprovada').fill('Resposta de teste: há vagas no prédio.');
  await create.getByRole('button', { name: 'Criar pergunta' }).click();
  await expect(create.getByRole('status')).toHaveText('Pergunta criada.');

  await openSimulator(page, '+55 00 90000-0405');
  await say(page, 'tem vaga para o carro?');
  await expect(chat(page)).toContainText('Resposta de teste: há vagas no prédio.');

  // Clean up: delete it again.
  await page.goto('/painel/configuracoes/perguntas');
  const remove = main(page).getByRole('form', { name: 'Apagar: Tem estacionamento?' });
  await remove.getByRole('button', { name: 'Apagar pergunta' }).click();
  await expect(main(page).getByRole('form', { name: 'Apagar: Tem estacionamento?' })).toHaveCount(
    0,
  );

  // The emergency settings are on their own screen, filled from settings.
  await page.goto('/painel/configuracoes/atendimento');
  await expect(main(page).getByLabel('Texto de urgência')).toHaveValue(/192/);

  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await loginAs(page, 'secretária');
  for (const path of ['/painel/configuracoes/perguntas', '/painel/configuracoes/atendimento']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/painel$/);
  }
});

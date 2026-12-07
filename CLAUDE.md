# CLAUDE.md – Secretária remota para consultório médico

Aplicativo web (PWA) que funciona como secretária remota de uma médica com consultório: agenda, agendamento online, lembretes, confirmação/remarcação e atendimento de dúvidas frequentes por WhatsApp. Idioma da interface e das mensagens: português do Brasil (pt-BR). Idioma do código, commits e nomes de variáveis: inglês.

Este arquivo é a fonte de verdade do projeto. Se uma decisão mudar, atualize este arquivo no mesmo commit.

**Estado atual: construir primeiro SOMENTE o modo demonstração, com custo zero.** Leia a seção 15 antes de começar. A demonstração é feita para ser publicada no portfólio e para virar a versão de produção da médica sem reescrever nada (seção 16). As seções 1 a 14 descrevem o produto completo e valem para os dois modos; onde falarem de produção (WhatsApp real, Google Agenda, backup, servidor), isso fica para depois da demonstração.

**Demonstração concluída (D0 a D5) e publicada** em https://secretaria-remota-demo.vercel.app (desde 2026-12-07, pelo roteiro de `docs/DEPLOY-VERCEL.md`). Próximo passo: a médica avaliar a demonstração; a produção (M0 a M6) só começa com a aprovação dela.

## 1. Contexto

- Projeto gratuito feito para uma médica com consultório, que será a dona de todas as contas (domínio, servidor, WhatsApp, Google). O desenvolvedor opera o sistema para ela.
- Ela é a controladora dos dados dos pacientes perante a LGPD; o desenvolvedor é operador.
- Dados de paciente são dados de saúde. Tratar tudo como sensível.
- O sistema precisa ser **versátil**: funcionar sozinho, e ter integrações (Google Agenda, WhatsApp) que podem ser ligadas, desligadas ou trocadas sem quebrar o resto.
- O sistema precisa ser **web (PWA)**. Não criar app nativo nem publicar em App Store ou Google Play.
- O mesmo código roda em dois modos: **demonstração** (gratuita, dados fictícios, nada sai para fora) e **produção** (dados reais). A troca é por configuração (`DEMO_MODE`), nunca por um segundo código.

## 2. Escopo

### Dentro (fase 1: secretária remota)
1. Agenda interna editável pela médica e pela secretária.
2. Página pública de agendamento online.
3. Cadastro mínimo de pacientes com registro de consentimento.
4. Lembretes automáticos, com confirmação, remarcação e cancelamento por link.
5. Lista de espera.
6. Atendimento de dúvidas frequentes por WhatsApp, com repasse para uma pessoa.
7. Painel: agenda do dia, confirmações pendentes, faltas, mensagens que precisam de resposta humana.
8. Consulta online (link de videochamada em cada consulta).
9. Importação da agenda atual (planilha CSV) e, se ligado, do Google Agenda.

### Fora (não implementar agora; só deixar ganchos)
- Emissão de notas fiscais, pagamentos (Pix/cartão), prontuário, receitas, atestados, escalas clínicas, convênios/TISS, portal do paciente. Ver seção 11.
- Qualquer dado clínico: diagnóstico, queixa, medicação, anotações de consulta. **Nunca armazenar.** O campo de motivo da consulta não existe.

## 3. Regras inegociáveis

1. **Sem dado clínico.** Só dados cadastrais e de agenda.
2. **Mensagens discretas.** Lembretes e confirmações dizem só data, hora, nome da profissional, local ou link. Nunca especialidade, motivo ou qualquer pista clínica.
3. **O chatbot nunca dá orientação clínica.** Só responde perguntas frequentes com textos aprovados pela médica. Qualquer coisa fora disso vai para uma pessoa.
4. **Mensagem de urgência.** Se a conversa indicar risco (palavras-chave configuráveis), responder com texto fixo aprovado pela médica (SAMU 192, CVV 188) e notificar a médica na hora. O texto fica em configuração, não no código.
5. **Humano no controle.** Todo atendimento automático tem repasse para humano, com notificação, e a médica ou a secretária pode assumir qualquer conversa.
6. **Segredos nunca no repositório.** Tudo em variáveis de ambiente; manter `.env.example` sem valores reais.
7. **Em desenvolvimento, nunca enviar mensagem a número que não esteja em uma lista permitida** (`DEV_ALLOWED_RECIPIENTS`). A lista liga por configuração explícita, `MESSAGING_ALLOWLIST_ENABLED` (ligada por padrão; só o valor `false` desliga, e só a produção desliga), nunca por `NODE_ENV`.
8. **Não inventar regra fiscal, jurídica ou de LGPD.** Quando houver dúvida, deixar configurável, registrar em "Decisões em aberto" e perguntar.
9. **No modo demonstração nenhuma mensagem real sai, nunca**, e nenhum dado real é aceito ou guardado (ver seção 15).

## 4. Stack (padrão; troque antes de começar se preferir)

| Peça | Escolha |
|---|---|
| Linguagem | TypeScript em modo estrito |
| Aplicação | Next.js (App Router), um só projeto para painel, página pública e API |
| Banco | PostgreSQL, acessado por driver Postgres padrão via `DATABASE_URL`. Proibido usar recurso exclusivo de Neon, Supabase ou Vercel (autenticação, storage, políticas deles etc.) |
| ORM e migrações | Drizzle (ou Prisma), migrações versionadas |
| Tarefas agendadas | Tabela `scheduled_jobs` + função `processDueJobs(now)`. Em produção, um worker chama a função a cada minuto (`FOR UPDATE SKIP LOCKED`); na demonstração, um endpoint protegido a chama (seção 15). Sem Redis e sem fila externa |
| Autenticação | E-mail e senha com hash forte, sessão segura, 2FA por TOTP para usuários do painel |
| Validação | Zod em toda entrada externa |
| Testes | Vitest (unidade e integração), Playwright (fluxos principais) |
| Estilo | Tailwind, mobile-first |
| Execução | Docker Compose: app, postgres, proxy HTTPS (Caddy) |
| Hospedagem | Demonstração: Vercel (plano gratuito) + Neon (Postgres gratuito), endereço `*.vercel.app`. Produção: VPS no Brasil com Docker Compose |
| E-mail | Demonstração: nenhum envio real (caixa de saída simulada). Produção: SMTP via provedor de e-mail transacional |

PWA: manifest, ícones, service worker simples, instalável no celular. Não depender de notificação push; os avisos vão por WhatsApp e e-mail.

## 5. Arquitetura

Monolito modular. Cada domínio fica em `src/modules/<nome>` com suas regras, acesso a dados e testes. Módulos conversam por **eventos de domínio** (por exemplo `appointment.created`, `appointment.cancelled`, `appointment.completed`), não por chamadas diretas. Assim, módulos futuros (notas fiscais, pagamentos, prontuário) se encaixam sem alterar os existentes.

Hoje o barramento de eventos fica só na memória: um evento se perde se o servidor cair. Por isso, efeito que não pode se perder (como os jobs de lembrete, a partir do D3) é gravado na **mesma transação** que cria ou altera a consulta (padrão outbox), e não depende do evento em memória. Esses efeitos ficam num só lugar, `src/modules/scheduling/effects.ts`, chamado dentro da transação: ele grava os jobs de mensagens e lembretes (`notifications`) e o aviso de horário livre para a lista de espera (`waitlist`). Quem executa os jobs é `processDueJobs`; os tipos de job e seus handlers ficam listados em `src/modules/jobs/index.ts`.

Módulos da fase 1: `auth`, `patients`, `scheduling`, `booking` (página pública), `notifications`, `messaging`, `chatbot`, `waitlist`, `calendar-sync`, `audit`, `settings`.

### Adaptadores trocáveis (o que dá a versatilidade)

Toda integração externa fica atrás de uma interface, escolhida por configuração.

- **CalendarProvider**
  - `internal`: padrão. A agenda do sistema é a fonte de verdade e funciona sem nenhuma conta externa.
  - `google`: opcional (`GOOGLE_CALENDAR_ENABLED=true`). Envia as consultas ao Google Agenda dela e lê os horários ocupados para bloquear a agenda pública. Escopos mínimos. Se a integração cair ou for desligada, o sistema continua funcionando.
- **MessagingProvider**
  - `demo`: nunca envia nada; grava a mensagem em uma caixa de saída simulada visível na interface. Único provedor permitido com `DEMO_MODE=true`.
  - `email`: disponível quando há SMTP configurado.
  - `whatsapp-cloud`: API oficial da Meta, via provedor ou direto. Hoje existe só a interface (`src/modules/messaging/whatsapp-cloud/adapter.ts`), com um contrato de testes (`contract.testkit.ts`) que roda contra um falso em memória; o adaptador real (M4) precisa passar o mesmo contrato. O app só cria o adaptador por `createWhatsAppCloudAdapter` (`src/modules/messaging/whatsapp-cloud/index.ts`), que recusa `DEMO_MODE=true` (lança erro, como `createMessagingProvider`) e o embrulha na lista de destinatários permitidos (`withWhatsAppAllowlist`) enquanto `MESSAGING_ALLOWLIST_ENABLED` estiver ligada: `sendTemplate` e `sendText` para fora da lista são bloqueados sem chamar a API (caso do contrato).
  - `whatsapp-manual-link`: gera um link `wa.me` com a mensagem pronta para a secretária só tocar em enviar. Serve enquanto a API não está aprovada.
  - Regra de envio: tentar o canal preferido do paciente, com fallback para o próximo.
- **MeetingLinkProvider** (consulta online)
  - `static`: um link fixo configurado.
  - `google-meet`: cria um link por consulta via Google Agenda, quando o Google está ligado.
  - `none`.

Toda troca de provedor é só configuração (variáveis de ambiente e tela de configurações). Nenhum número de telefone, token ou ID de conta pode estar escrito no código.

## 6. Modelo de dados inicial

Datas e horas em UTC no banco; exibir em `America/Sao_Paulo`.

- `users`: papel (`owner` = médica, `staff` = secretária), e-mail, hash de senha, segredo do 2FA.
- `patients`: nome, telefone (E.164), e-mail, CPF (opcional, criptografado), canal preferido, criado em.
- `consents`: paciente, finalidade, texto da política aceito, versão, data, origem.
- `service_types`: nome, duração, modalidade (presencial ou online), preço (opcional), exibir preço (sim ou não), ativo.
- `availability_rules`: dia da semana, hora inicial e final, tipo de consulta permitido, profissional.
- `availability_exceptions`: bloqueios e dias extras (férias, congressos).
- `appointments`: paciente, tipo, início, fim, modalidade, link da consulta, status (`scheduled`, `confirmed`, `cancelled`, `completed`, `no_show`), origem (`public`, `panel`, `import`, `google`), id externo do Google (opcional).
- `waitlist_entries`: paciente, tipo, janela desejada, status.
- `message_templates`: chave, canal, texto, id do modelo aprovado na Meta, status.
- `message_log`: paciente, canal, direção, modelo, status de entrega, id externo, erro.
- `conversations` e `handoffs`: conversa de WhatsApp, estado (`bot`, `waiting_human`, `human`), quem assumiu.
- `faq_entries`: pergunta, palavras-chave, resposta aprovada, ativo.
- `settings`: regras de agenda e configurações editáveis pela médica.
- `audit_log`: quem, o quê, quando, em qual registro (acesso e alteração de dados de paciente).
- `scheduled_jobs`: tipo, dados, quando executar, status, tentativas, chave de idempotência.

**Dupla marcação é proibida no nível do banco:** restrição de exclusão (`EXCLUDE USING gist` sobre intervalo de tempo do profissional, ignorando consultas canceladas), mais transação ao reservar. Teste de concorrência obrigatório.

## 7. Regras de negócio

- Horários livres = regras de disponibilidade − exceções − consultas ativas − (se Google ligado) horários ocupados no Google.
- Configuráveis pela médica: antecedência mínima para marcar, antecedência máxima, intervalo entre consultas, prazo para cancelar ou remarcar sem custo, quantidade de remarcações permitidas.
- Link seguro por consulta (token assinado e com validade) para confirmar, remarcar ou cancelar sem login.
- Lembretes: um na véspera (horário configurável) e outro algumas horas antes (configurável). Paciente que não confirma aparece como pendente no painel.
- Cancelamento libera o horário e dispara a lista de espera (oferta ao primeiro da fila, com prazo para aceitar).
- Falta (`no_show`) é marcada manualmente pela equipe e entra nos relatórios.
- Página pública: limite de requisições por IP, campo armadilha contra robôs e validação de telefone. Não mostrar dados de outros pacientes em nenhuma hipótese.

## 8. WhatsApp e atendimento

- Usar a API oficial (Cloud API). Mensagens iniciadas pela clínica só com **modelos aprovados**; texto livre só dentro da janela de 24 horas depois de o paciente escrever.
- Cada mensagem enviada tem custo; registrar no `message_log` e evitar mensagens duplicadas (chave de idempotência por consulta e tipo de lembrete).
- Webhook: validar a assinatura de cada requisição, responder rápido e processar em fila; tratar eventos repetidos sem efeito duplo.
- **Teste:** usar o número de teste da Meta (até 5 destinatários permitidos) e a conta de teste. **Produção:** número e conta da médica. IDs e tokens só por configuração; trocar de teste para produção é trocar variáveis e recriar os modelos de mensagem na conta dela.
- A decisão de qual número usar em produção (número dedicado ou o dela por coexistência com o WhatsApp Business) está em aberto. Não depender dela para desenvolver.
- Chatbot inicial: **sem IA generativa.** Menu e palavras-chave sobre `faq_entries`, mais fluxo de agendar, remarcar, cancelar e falar com uma pessoa. Se não entender duas vezes, repassa para humano. Qualquer uso futuro de IA exige decisão registrada aqui e proteção contra resposta clínica.

## 9. Segurança e LGPD

- HTTPS obrigatório, cookies `Secure` e `HttpOnly`, proteção CSRF, cabeçalhos de segurança, limite de tentativas de login.
- CSRF: server actions usam a checagem de origem do Next.js. Rotas de API públicas que não são server actions (por exemplo as do agendamento online) validam o cabeçalho `Origin` ou exigem token, com teste (a partir do D2).
- Política de conteúdo (CSP), desde o D5: `src/proxy.ts` gera um nonce novo a cada página e manda a CSP (`src/shared/http/security-headers.ts`): scripts só com o nonce (`'strict-dynamic'`), estilos só com o nonce, nada de fora, `frame-ancestors 'none'`, `form-action 'self'`, `object-src 'none'`, e `upgrade-insecure-requests` com `APP_BASE_URL` em HTTPS. Só o `next dev` libera `eval` e estilos inline (o overlay do Next.js). As rotas de API levam `default-src 'none'`. Os outros cabeçalhos (nosniff, `X-Frame-Options: DENY`, HSTS, `Referrer-Policy`, `Permissions-Policy`, COOP, CORP) ficam no `next.config.ts`. Na demonstração, `X-Robots-Tag: noindex` em toda página. Um e2e confere que nenhuma página tem violação da CSP.
- 2FA obrigatório para `owner` e `staff`.
- Permissões (a partir do D2, com teste para cada papel): só a médica (`owner`) acessa configurações, textos do chatbot e da urgência, auditoria e exportar ou apagar paciente. A secretária (`staff`) cuida de agenda, pacientes e caixa de entrada. As seções do painel só da médica ficam listadas num só lugar (`src/app/painel/_lib/sections.ts`), usado pelo menu e pelo teste de autorização.
- CPF e outros campos sensíveis criptografados em repouso; chave fora do banco. Cada valor criptografado guarda o identificador da chave usada; para trocar a chave, a antiga vai para `ENCRYPTION_PREVIOUS_KEYS` (só leitura) até os valores serem recriptografados.
- Log de auditoria para leitura e alteração de dados de paciente. Em produção ele registra quais fichas de paciente foram abertas, não só a contagem da busca, e toda visita a uma consulta. Só na demonstração, a visita repetida à mesma consulta pelo mesmo autor em até 10 minutos não é gravada de novo (o painel e os links ficam abertos ao público). Tela de auditoria só para a médica: extra no D5, obrigatória em produção.
- Direitos do titular: exportar e apagar os dados de um paciente (função administrativa registrada no log).
- Retenção: dados de paciente sem consulta por período configurável ficam marcados para revisão. Não apagar nada automaticamente sem decisão da médica.
- **Obrigatório antes do primeiro paciente real:** exportar e anonimizar/apagar os dados de um paciente (hoje o banco impede apagar quem tem consulta) e marcar para revisão pacientes sem consulta há muito tempo. O prazo de retenção é decisão da médica e do contador.
- Backup diário criptografado, enviado para fora do servidor, com **script de restauração e teste de restauração documentado**.
- Logs da aplicação nunca contêm telefone completo, e-mail ou CPF; mascarar. De um erro, logs e `scheduled_jobs.last_error` guardam só a classe e o código (por exemplo `DrizzleQueryError (23505)`), nunca a mensagem: a mensagem de uma consulta que falhou traz todos os parâmetros (nomes, tokens de link).
- Dependências atualizadas; rodar auditoria de pacotes na integração contínua.

## 10. Marcos de implementação

Trabalhar nesta ordem. Cada marco termina com testes passando e uma demonstração funcionando.

### Agora: demonstração (custo zero)

- **D0 – Base:** projeto, CI, migrações, `.env.example`, autenticação com papéis e log de auditoria, `DEMO_MODE`, interfaces de adaptadores com os provedores `internal` e `demo`.
- **D1 – Agenda:** tipos de consulta, disponibilidade e exceções, CRUD de consultas, visão de dia e semana, restrição contra dupla marcação, importação por CSV, tabela `settings` mínima com as regras de agenda (sem tela).
- **D2 – Agendamento online:** página pública, cadastro mínimo com consentimento fictício, links seguros de confirmar, remarcar e cancelar, link de consulta online simulado, validação de origem nas rotas de API públicas, tela de configurações, permissões por papel (seção 9), limite de requisições nas ações do painel com um envoltório compartilhado (na demonstração o painel é público pelo login rápido) e limite de tamanho e linhas também na importação.
- **D3 – Lembretes simulados:** `scheduled_jobs` gravados na mesma transação da consulta (outbox), `processDueJobs`, caixa de saída simulada, confirmação, painel de pendências, lista de espera, botão "avançar o tempo", lista de destinatários permitidos ligada por configuração explícita (não por `NODE_ENV`), job de limpeza de sessões vencidas e de contadores antigos de `rate_limits`. Também: confirmação de agendamento, remarcação e cancelamento (inclusive pelo link) enviados para a caixa de saída simulada, com o link do paciente; lista de espera oferecendo a vaga ao primeiro da fila depois de um cancelamento; link do paciente visível no painel, na tela da consulta, para a equipe copiar.
- **D4 – Simulador de WhatsApp:** tela de conversa que fala com o mesmo módulo do chatbot (FAQ, agendar, remarcar, cancelar, repasse para humano, mensagem de urgência).
- **D5 – Acabamento e publicação (concluído e publicado em 2026-12-07, https://secretaria-remota-demo.vercel.app):** dados fictícios de exemplo, reset diário, avisos de demonstração, PWA, revisão de segurança com CSP, README com capturas de tela, implantação gratuita (Vercel + Neon), `docs/MIGRATION.md`. A lista de variáveis a cadastrar na Vercel inclui `MEETING_LINK_PROVIDER=static` e `STATIC_MEETING_URL` (link simulado em `example.com`). No D5 ou no M6: paginação na busca de pacientes, exportação da agenda em CSV e testes automáticos de acessibilidade (axe) no Playwright.

### Depois: produção (somente quando a médica aprovar a demonstração)

M0 a M6 abaixo reaproveitam o código da demonstração e acrescentam os adaptadores reais, a segurança e a operação.

- **M0 – Base:** projeto, Docker Compose, CI, migrações, autenticação com papéis e 2FA, log de auditoria, tela de configurações, `.env.example`.
- **M1 – Agenda:** tipos de consulta, regras de disponibilidade e exceções, CRUD de consultas, visão de dia e semana no painel, restrição contra dupla marcação, importação por CSV (definir e documentar o formato).
- **M2 – Agendamento online:** página pública, cadastro mínimo com consentimento, links seguros de confirmar, remarcar e cancelar, link de consulta online.
- **M3 – Lembretes:** agendador, e-mail, `whatsapp-manual-link`, lembretes, confirmação, painel de pendências, lista de espera.
- **M4 – WhatsApp oficial e chatbot:** adaptador Cloud API, webhook, modelos de mensagem, FAQ, repasse para humano, mensagem de urgência.
- **M5 – Google Agenda (opcional):** autorização OAuth, envio de consultas, leitura de horários ocupados, Meet por consulta, reconexão quando o token expirar. Tudo atrás de `GOOGLE_CALENDAR_ENABLED`.
- **M6 – Acabamento:** relatório simples (consultas, faltas, confirmações), PWA instalável, backup e teste de restauração, revisão de segurança, documentação de operação.

## 11. Ganchos para o futuro (não implementar agora)

- Eventos `appointment.completed` e `appointment.cancelled` já devem ser publicados, para os futuros módulos de **nota fiscal** (botão "Emitir nota" a partir da consulta realizada) e **pagamentos** reagirem.
- O paciente já guarda CPF opcional (criptografado) para uso futuro na nota.
- Prontuário, receitas e escalas clínicas **não** entram no mesmo esquema sem decisão nova: exigem requisitos próprios (inclusive certificação) e ficam em módulo separado.

## 12. Como trabalhar neste repositório

- Faça passos pequenos e rode os testes antes de dizer que terminou.
- Antes de criar tabela, endpoint ou tela, confira se este arquivo já define o comportamento. Se faltar definição, pergunte; se não puder perguntar, escolha o mais simples e registre em "Decisões em aberto".
- Toda regra de negócio nova tem teste. Reserva de horário, lembretes e webhooks têm teste de integração.
- Commits pequenos, mensagem no padrão `tipo: resumo` (por exemplo `feat: slot conflict constraint`).
- Não adicionar dependência pesada sem necessidade; justificar em uma linha no commit.
- Interface em pt-BR, acessível, usável com o celular numa mão; textos curtos e claros para pacientes, sem jargão.
- Autorização no painel: a checagem no layout não basta (o Next.js pode renderizar uma página sem rodar o layout). Toda página, rota e server action do painel que lê ou altera dados chama `requireUser` (com os papéis permitidos) por conta própria, como primeira instrução, seguida do limite de requisições (`panelPageLimited` nas páginas, `panelActionLimited` nas ações); um teste confere as páginas, rotas e ações.
- Comandos (npm):
  - `npm install` – dependências.
  - `npm run dev` – servidor de desenvolvimento (lê `.env.local`).
  - `npm test` – Vitest: unidade e integração. `npm run test:unit` roda só a unidade, sem banco.
  - `npm run lint` – ESLint e Prettier. `npm run format` corrige a formatação.
  - `npm run typecheck` – `tsc --noEmit`.
  - `npm run db:generate` – gera uma migração SQL a partir dos schemas (`src/modules/*/schema.ts`).
  - `npm run db:migrate` – aplica as migrações no `DATABASE_URL` do `.env.local`.
  - `npm run db:seed` – cria os dados fictícios; só roda com `DEMO_MODE=true` e num banco de demonstração (grava a marca `demo` num banco sem marca; seção 14).
  - `npm run e2e` – Playwright. `E2E_BUILD=1 npm run e2e` roda contra o build de produção (`npm run build` antes), como na CI; o teste do service worker só roda assim.
  - `npm run build:worker` – compila o worker e o script de troca de chave para `dist/` (esbuild).
  - `npm run crypto:reencrypt` – recriptografa os campos protegidos com a `ENCRYPTION_KEY` atual (troca de chave, `docs/MIGRATION.md`).
  - `npm run screenshots` – capturas do README em `docs/screenshots` (Playwright, banco de teste com os dados de exemplo).
  - `npm run icons` – ícones do PWA a partir de `public/icons/icon.svg`.
- Ambiente local: PostgreSQL instalado no Windows, sem Docker. Bancos `secretaria_dev` (em `.env.local`) e `secretaria_test` (em `.env.test`). Testes de integração e e2e recusam qualquer banco cujo nome não termine em `_test`, e recriam o banco de teste do zero a cada execução. Docker (`Dockerfile`, `docker-compose.prod.yml`) é validado só na CI.
- Testes leves: Vitest com um worker; Playwright só com Chromium, headless, um worker.
- Antes dos specs, o Playwright aquece o servidor visitando cada rota uma vez (`tests/e2e/warmup.setup.ts`). Os specs de `tests/e2e/final/` (o "Restaurar demonstração", que troca o banco pelos dados de exemplo) rodam num projeto próprio, depois de todos os outros. Se um teste falhar de novo sem mudança de código, investigar a causa (trace em `test-results/`) e nunca repetir até passar.

## 13. Variáveis de ambiente (mantidas em `.env.example`)

`DATABASE_URL`, `APP_BASE_URL`, `SESSION_SECRET`, `RATE_LIMIT_SECRET`, `ENCRYPTION_KEY`, `ENCRYPTION_PREVIOUS_KEYS`, `TZ=America/Sao_Paulo`, `SMTP_*`, `MESSAGING_PROVIDER`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `GOOGLE_CALENDAR_ENABLED`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MEETING_LINK_PROVIDER`, `STATIC_MEETING_URL`, `DEV_ALLOWED_RECIPIENTS`, `MESSAGING_ALLOWLIST_ENABLED` (só `true` ou `false`; ausente vale `true`; qualquer outro valor, como `0`, `off` ou `no`, faz o app recusar subir), `BACKUP_*`, `DEMO_MODE`, `DEMO_RESET_SECRET`, `CRON_SECRET`, `JOBS_DRIVER` (`worker` ou `http`), `LOGIN_WINDOW_SECONDS`, `LOGIN_MAX_ATTEMPTS_PER_IP`, `LOGIN_MAX_FAILURES_PER_EMAIL_IP`, `LOGIN_SLOWDOWN_AFTER_FAILURES_PER_EMAIL`, `LOGIN_MAX_SLOWDOWN_MS` (opcionais, com padrão seguro), `BOOKING_MAX_PER_PHONE`, `BOOKING_PHONE_WINDOW_SECONDS` (opcionais; padrão 3 agendamentos online por telefone em 24 h), `PANEL_PAGE_MAX_PER_IP`, `PANEL_PAGE_WINDOW_SECONDS` (opcionais; padrão 300 páginas do painel por IP em 5 min), `CALENDAR_PROVIDER` (`internal` ou `google`; `google` equivale a `GOOGLE_CALENDAR_ENABLED=true`). Só para `docker-compose.prod.yml`: `POSTGRES_PASSWORD`, `APP_DOMAIN`. `DEMO_MODE` aceita só `true` ou `false` (ausente ou vazio vale `false`); qualquer outro valor faz o app recusar subir. A faixa de aviso e o `noindex` leem o mesmo valor.

## 14. Decisões em aberto

- Número de WhatsApp de produção: dedicado ou o particular dela por coexistência (conferir se está disponível no Brasil pelo provedor escolhido).
- Provedor intermediário da API do WhatsApp (ou acesso direto à Meta).
- Ela já usa Google Agenda? Se sim, ligar o M5 cedo; se não, o sistema interno basta.
- Regras da agenda: tipos e duração das consultas, horários, antecedências, política de cancelamento e de faltas, se o valor aparece na página.
- Textos aprovados pela médica: perguntas frequentes, mensagem de urgência, política de privacidade e termo de consentimento.
- Lista de palavras de urgência: **nenhuma lista cobre toda urgência**, e a busca por palavras sempre deixa escapar alguma frase. A lista de exemplo da demonstração (seed) não é a da médica: **a lista final precisa da aprovação da médica** antes do primeiro paciente real, e é revista por ela **a cada 3 meses e depois de qualquer alarme falso frequente** (uma mensagem comum que dispara a urgência mais de uma vez). Levar a ela uma lista sugerida de expressões curtas (por exemplo "peito doendo", "sem ar", "não acorda", "não quero mais viver", "tomei todos os remédios"), com os falsos positivos conhecidos (hoje "Maria do Socorro" e "pesquisa de sangue oculto nas fezes") e a forma exata entre aspas, para ela decidir o que entra e como.
- Quem recebe e responde os repasses (médica, secretária ou os dois).
- Acordo escrito sobre manutenção, responsabilidade e LGPD entre desenvolvedor e médica.
- Formato do CSV de importação da agenda atual: proposta documentada em `docs/csv-import.md` (D1). Ajustar quando a planilha real da médica chegar.
- Política de cobrança e de faltas (decisão da médica): se há taxa por cancelar ou remarcar depois do prazo e o que acontece com quem falta. Hoje o link só bloqueia cancelar e remarcar depois do prazo, sem cobrar nada.
- Endereço do consultório e texto de consentimento: passar para a tabela `settings`, com tela de edição para a médica. Hoje a página do link mostra só "Presencial", e o consentimento existe só como texto fictício no código.
- Revogação de link (`token_version`): guardar uma versão de token por consulta, incluída no link assinado; remarcar e cancelar aumentam a versão, e só vale o link da versão atual. Assim dá para invalidar o link de uma consulta sem trocar o `SESSION_SECRET` (que derruba todos). Até isso existir, o link antigo continua valendo depois de remarcar, e um link só deixa de valer pela validade.
- Confirmação do telefone por código (M3/M4, obrigatória antes de abrir o agendamento online em produção): a consulta marcada pela página pública só fica firme depois de o paciente digitar um código enviado ao telefone; sem confirmação dentro de um prazo (a definir pela médica), o horário é liberado. Sem isso, qualquer pessoa pode ocupar a agenda com números inventados (o limite por telefone vale para cada número, e qualquer número no formato certo é aceito).
- Limite total diário de agendamentos online, configurável pela médica, com alerta para ela quando for atingido. Complementa os limites por IP e por telefone contra quem tenta encher a agenda.
- LGPD: consentimento público registrado em nome de paciente existente sem prova de titularidade. Quem souber nome e telefone de um paciente pode agendar pela página pública, e o consentimento fica registrado em nome dele (`consents`, origem `public`), sem prova de que foi o titular. A confirmação por código resolve; até lá, como tratar esse registro é decisão da médica (e de quem a orienta em LGPD).
- Logs com o token do link: o caminho `/consulta/<token>` é uma chave da consulta e aparece em log de requisição. Na demonstração, a Vercel guarda esses logs pelo prazo do plano gratuito. Em produção, o `Caddyfile` de hoje não liga log de acesso (o Caddy só grava com a diretiva `log`); se for ligado, definir por quanto tempo os logs ficam guardados e mascarar o caminho `/consulta/*`, e registrar em `docs/MIGRATION.md`.
- Tela de auditoria das leituras pelo link (`appointment.link_viewed`): extra no D5, obrigatória em produção.
- Decidido (D5): política de conteúdo (CSP, seção 9), acessibilidade básica com axe (WCAG 2.1 A e AA) em todas as páginas públicas e e2e do seletor de dia ("Próximos dias"/"Dias anteriores") no Playwright. Ficam para o M6: paginação na busca de pacientes, exportação da agenda em CSV e axe nas telas do painel.
- Decidido (D0): Node 26 LTS (suportado pela Vercel) em `.nvmrc`, `engines`, CI e Docker. TypeScript 6.0 e ESLint 9, porque `eslint-config-next` ainda não aceita TypeScript 7 nem ESLint 10. Postgres 19 na CI e no Docker, igual ao local.
- Decidido (D0): senha com argon2id nativo do Node (sem dependência). Sessão guardada no banco (só o hash do token), cookie `HttpOnly`, `SameSite=Lax`, validade de 12 horas. Limites de login iguais em todos os modos: bloqueio por IP (todas as tentativas) e por par e-mail+IP (só falhas); por e-mail sozinho, só um atraso crescente antes de conferir a senha, nunca bloqueio da conta. Valores em `LOGIN_*` (padrão: janela de 15 min, 30 por IP, 5 falhas por par, atraso a partir de 10 falhas por e-mail, no máximo 5 s); a demonstração pode usar valores mais folgados.
- Decidido (D0): limites de requisição ficam em uma tabela do Postgres (`rate_limits`), com chaves em HMAC (segredo próprio, `RATE_LIMIT_SECRET`, diferente de `SESSION_SECRET`), sem IP nem e-mail em claro. Sem Redis.
- Decidido (D0): enquanto o 2FA por TOTP não existir (M0), o app recusa subir com `DEMO_MODE=false`.
- Decidido (D1): hoje há uma profissional, a médica (o usuário `owner` ativo mais antigo). Regras, bloqueios e consultas já guardam `professional_id`, para um segundo profissional caber sem migração de dados.
- Decidido (D1): dupla marcação barrada por `EXCLUDE USING gist` (extensão `btree_gist`, que vem com o PostgreSQL e é "trusted") sobre `tstzrange(starts_at, ends_at, '[)')`, ignorando canceladas. Consultas encostadas (uma termina quando a outra começa) são permitidas.
- Decidido (D1): fuso com a API `Temporal` nativa do Node 26 (sem dependência). Horários semanais em minutos locais de `America/Sao_Paulo`; bloqueios, extras e consultas em UTC.
- Decidido (D1): regras da agenda na tabela `settings`, chave `scheduling`, validadas por Zod com padrão seguro. Valores provisórios até a médica decidir: antecedência mínima 2 h, máxima 60 dias, intervalo entre consultas 10 min, horários oferecidos a cada 30 min, cancelamento sem custo até 24 h antes, 2 remarcações pelo paciente.
- Decidido (D1): no painel a equipe pode marcar encaixe fora dos horários livres (só a dupla marcação é barrada), mas nunca no passado. Remarcar volta a consulta para "agendada" (pede nova confirmação). Tipo de consulta não se apaga, só se desativa.
- Decidido (D1): a importação por CSV só traz consultas futuras e reaproveita paciente com mesmo telefone **e** nome (famílias dividem número).
- Decidido (D2): link seguro da consulta sem estado no banco: `<dados>.<assinatura>` com HMAC-SHA256 do `SESSION_SECRET` (rótulo próprio), contendo só o id da consulta e a validade assinada. Vale até 7 dias depois do fim **atual** da consulta (nunca antes da validade assinada): se a equipe remarcar para mais tarde, o link antigo continua valendo até a nova data. Remarcar pelo link devolve ao paciente um link novo, mas **o antigo continua valendo** para a mesma consulta (os dois levam o mesmo id) até existir `token_version` (ver acima). Trocar o `SESSION_SECRET` invalida todos os links. Abrir o link (GET) nunca altera nada: confirmar, remarcar e cancelar são botões na página.
- Decidido (D2): depois do prazo configurado, o link não cancela nem remarca (o paciente fala com o consultório; a equipe continua podendo pelo painel). Nenhuma cobrança é aplicada: política de cobrança e faltas continua em aberto. O limite de remarcações conta só as feitas pelo paciente pelo link (`patient_reschedule_count`), não as da equipe.
- Decidido (D2): a página pública nunca pede CPF (minimização; CPF só pelo painel). Paciente com mesmo telefone **e** nome é reaproveitado sem alterar seus dados (a busca acontece com a agenda travada, para dois agendamentos simultâneos do mesmo paciente novo não criarem dois cadastros), e a resposta é igual nos dois casos, para não revelar quem está cadastrado.
- Decidido (D2): o consentimento grava finalidade, versão e o texto aceito por inteiro em `consents` (sem IP); apagar paciente não leva junto os consentimentos por acidente (`restrict`). Só existe o texto fictício da demonstração; com `DEMO_MODE=false` o agendamento online fica fechado até haver texto aprovado pela médica (onde guardar esse texto, provavelmente em `settings`, fica para quando ele chegar).
- Decidido: toda gravação de consulta (nova ou remarcada) trava a agenda do profissional até o fim da transação (`pg_advisory_xact_lock`, Postgres padrão). Regras que olham as consultas vizinhas, como o intervalo mínimo, são checadas dentro dessa transação, depois da trava; o agendamento online e a remarcação pelo link checam ali o horário oferecido. A dupla marcação continua barrada também pela restrição do banco.
- Decidido (D2): rotas de API públicas aceitam só JSON de até 4 KB (exceção: o envio do simulador de WhatsApp aceita até 20 KB, o maior texto do WhatsApp, 4096 letras, para nunca recusar uma mensagem pelo tamanho antes da busca de urgência), com `Origin` igual ao `APP_BASE_URL` ou ao host do pedido, e recusam `Sec-Fetch-Site` diferente de `same-origin`. A checagem de origem vem antes de qualquer acesso ao banco.
- Decidido (D2): limites por IP em `src/shared/rate-limit/policies.ts`, iguais em todos os modos: páginas públicas 300 em 5 min, agendamentos 20 por hora, ações pelo link 60 em 15 min, ações do painel 120 por minuto (por IP, não por usuário, porque na demonstração todos usam os mesmos dois usuários). Páginas do painel: limite por IP configurável (`PANEL_PAGE_*`, padrão 300 em 5 min).
- Decidido: o agendamento online também tem limite por telefone (só os agendamentos concluídos contam; padrão 3 em 24 h, por `BOOKING_*`), além do limite por IP. A resposta é a mesma do limite por IP, para não revelar nada sobre agendamentos feitos com o número de outra pessoa. Na demonstração vale um número maior, porque muitos visitantes usam o mesmo telefone de exemplo.
- Decidido (aceito): o limite por telefone usa janela fixa alinhada ao relógio (com 24 h, ela vira às 21h de Brasília). Perto da virada, um mesmo telefone pode fazer até o dobro (por exemplo 3 antes e 3 depois). Fica assim: o limite por IP continua valendo, e quem resolve o abuso de verdade é a confirmação por código.
- Decidido (D2): na demonstração a consulta online usa `MEETING_LINK_PROVIDER=static` com um endereço em `example.com` (link simulado, avisado na página).
- Decidido: com `DEMO_MODE=true`, só aceitar telefone com DDD 00 (`+5500` + 8 ou 9 dígitos) e e-mail em domínio reservado para exemplos (RFC 2606: `example.com`, `example.net`, `example.org` e `*.example`). `exemplo.com` não é reservado e não serve.
- Decidido: os botões "Avançar o tempo" e "Restaurar demonstração" têm limite de requisições e um intervalo mínimo entre usos.
- Decidido: nome público **Secretária Remota (DEMO)**, repositório `secretaria-remota-demo`. Usar esse nome na interface, no manifesto do PWA e no README. Nunca usar o nome nem os dados da médica.
- Decidido (D3): fila de tarefas em `scheduled_jobs`. `processDueJobs(now)` pega o job vencido mais antigo com `FOR UPDATE SKIP LOCKED`, roda o handler num savepoint e grava o resultado na mesma transação (um job por transação: uma queda no meio deixa o job pendente). Idempotência pela chave única (`idempotency_key`): repetir a chave não cria nada (um job cancelado com a mesma chave volta, com o novo horário). As chaves dos avisos, lembretes e da lista de espera de uma consulta levam a versão da consulta (o contador de remarcações, `reschedule_count`): cada remarcação é uma versão nova, com aviso e lembretes próprios, mesmo quando a consulta volta a um horário que já teve (A→B→A→B), e o horário liberado de novo vai de novo à lista de espera. Repetir a mesma gravação da mesma versão não cria nada. Falha: até 5 tentativas, espera de 1 min dobrando até 1 h. Por chamada: no máximo 50 jobs ou 5 s (o plano gratuito da Vercel corta funções em poucos segundos); nas páginas, 15 jobs ou 2 s.
- Decidido (D3): `JOBS_DRIVER=http` (demonstração): `/api/jobs/run` (GET ou POST) exige `Authorization: Bearer <CRON_SECRET>` (comparação em tempo constante), tem limite por IP e não existe (404) com `JOBS_DRIVER=worker`. Sem worker, o painel ("Hoje", lista de espera) e a caixa de saída simulada rodam um lote pequeno ao abrir. `JOBS_DRIVER=worker` (produção): `npm run worker` (`scripts/worker.ts`), a cada minuto, com as mesmas recusas de configuração insegura do app; no Docker, alvo `worker` e serviço `worker` no `docker-compose.prod.yml`.
- Decidido (D3): lembretes na véspera, às 18:00 locais, e 3 h antes (valores provisórios, editáveis em Configurações até a médica decidir; a mudança vale para consultas marcadas ou remarcadas depois dela, e os lembretes já programados não mudam). Lembrete cujo horário já passou na hora de marcar não é criado; lembrete que rodou atrasado, depois do início da consulta, é descartado. Consulta marcada pelo painel ou pela página pública recebe a mensagem "Consulta marcada"; importada por CSV, não (a agenda importada já é conhecida). Remarcar cancela os jobs da hora antiga, cria os da nova e avisa; cancelar cancela os pendentes e avisa; realizada ou falta cancela os pendentes.
- Decidido (D3): textos das mensagens no código (`src/modules/notifications/templates.ts`) até a médica aprovar os dela e a Meta aprovar os modelos (`message_templates`, M4). Só data, hora, nome da profissional e link; nunca nome do paciente nem tipo de consulta (teste garante). O texto é montado na hora do envio, com a consulta como está. Canal: o preferido do paciente quando dá para usar, senão WhatsApp; tentar o próximo canal depois de uma falha fica para os provedores reais (M3). `message_log` guarda canal, modelo e situação, nunca o texto; a caixa de saída simulada (`demo_outbox`) guarda o texto e só é escrita pelo provedor `demo`.
- Decidido (D3): "Confirmações pendentes" no painel = consultas ainda não confirmadas que começam nas próximas 48 h. "Faltas" = marcadas como falta nos últimos 30 dias.
- Decidido (D3): lista de espera montada pela equipe no painel, só com pacientes já cadastrados, por tipo de consulta e período (datas). No máximo uma entrada ativa (esperando ou com oferta) por paciente e tipo, garantida por índice único no banco. Ordem das travas, sempre a mesma: a entrada da fila primeiro, depois as ofertas dela (tirar da lista, responder e vencer uma oferta), para nunca haver impasse (deadlock). Ordem da fila: momento real em que a pessoa entrou. Ao cancelar ou remarcar, o horário liberado vai ao primeiro da fila cujo período o contém e para quem a agenda ofereceria aquele horário (encaixes fora dos horários não são oferecidos). A fila inteira é considerada: quem está na frente esperando um tipo que o horário não comporta não trava os de trás. Prazo para aceitar: padrão 120 min, editável, e nunca depois do início menos a antecedência mínima. Um horário tem no máximo uma oferta pendente. Sem resposta no prazo, ou com "não", a pessoa volta a esperar (mantém o lugar) e o horário vai ao próximo; quem já recebeu aquele horário não o recebe de novo. Aceitar marca a consulta (origem `public`) com as mensagens de sempre; se o horário foi ocupado nesse meio-tempo, a oferta é retirada. Link da oferta: token assinado com `SESSION_SECRET` (rótulo próprio), válido até 7 dias depois do prazo, sem dado de paciente na página.
- Decidido (D3): relógio simulado só com `DEMO_MODE=true`: hora de negócio (agenda, links, lembretes, lista de espera) = hora real + deslocamento guardado em `settings` (`demo_clock`); sessões e limites de requisição continuam na hora real. Passos de 1 h, 6 h e 1 dia, no máximo 30 dias à frente, "Voltar ao horário real"; uma mudança a cada 10 s para todos (linha travada) e limite por IP (10 em 10 min). Sem `DEMO_MODE`, o deslocamento nunca é lido. Efeito aceito: o limite por telefone do agendamento online conta janelas na hora de negócio.
- Decidido (D3): job diário de limpeza (por dia real, UTC): apaga sessões vencidas, contadores de `rate_limits` cuja janela já fechou (a maior janela configurada), jobs concluídos ou cancelados há mais de 30 dias e jobs que falharam de vez há mais de 90 dias (prazo maior, para alguém notar e investigar; guardam só a classe e o código do erro).
- Decidido (D3): a caixa de saída simulada (`/demo/outbox`) é pública na demonstração, como o painel: mostra os links dos pacientes fictícios, então qualquer visitante pode confirmar ou cancelar consultas da demonstração. Sem `DEMO_MODE`, a página não existe.
- Lembrete de consulta online sem o link da videochamada: hoje os lembretes e avisos levam só o link do paciente (a página da consulta mostra o link da sala). Decidir se o lembrete de consulta online leva também o link da sala (a regra 2 permite "local ou link").
- Aviso "remarcada" sem "marcada": se a consulta é remarcada antes de o job de "Consulta marcada" rodar, ele é cancelado e o paciente recebe só "Consulta remarcada". Decidir se o primeiro aviso deve sair assim mesmo ou se o texto da remarcação deve servir também de confirmação.
- Decidido (D5): imagem do worker com JavaScript compilado pelo esbuild (`npm run build:worker`: `dist/worker.mjs` e `dist/reencrypt.mjs`, dependências externas) e só dependências de produção. A CI confere que a imagem não leva código-fonte nem dependências de desenvolvimento, sobe o worker contra o Postgres de teste, espera ele rodar um job de verdade (a limpeza diária) e o para com `docker stop` (SIGTERM): precisa sair com código 0, em menos de 25 s, depois de fechar o pool. A troca de chave (`npm run crypto:reencrypt`) roda na mesma imagem: `node dist/reencrypt.mjs`.
- Decidido (D5): erros que escapam de páginas, rotas e server actions: o Next.js os imprime inteiros com `console.error`, fora do `logger`. `instrumentation.ts` instala `installSafeConsole` (`src/shared/safe-console.ts`) no servidor, e o worker também (o worker ainda registra rejeições e exceções não tratadas pelo `logger` e termina com código 1, `src/shared/fatal-errors.ts`, porque o Node as imprimiria inteiras, fora do console seguro; o pool do Postgres registra pelo `logger` os erros de conexão parada, em vez de derrubar o processo): todo `console.error`, `console.warn`, `console.log` e `console.info` passa a mostrar de um erro só a classe, o código, o `digest` e as linhas do stack (onde aconteceu), nunca a mensagem (as linhas são lidas só depois da mensagem, que pode ter várias linhas, e são mascaradas; se o stack não começa pela mensagem, nenhuma linha é mostrada); textos com `Failed query:` são cortados e contatos mascarados. `onRequestError` grava uma linha pelo `logger` com classe, código, `digest`, método e o arquivo da rota (`/consulta/[token]`), nunca o caminho pedido (que leva o token) nem cabeçalhos. As páginas de erro (`error.tsx`, `global-error.tsx`, `not-found.tsx`) mostram só texto genérico e o código curto do erro (o `digest` em base 36, igual ao do log).
- Decidido (D4): o atendimento automático (`src/modules/chatbot`) é configurado na tabela `settings`, chave `chatbot`, só pela médica (Configurações → Atendimento automático): ligado ou desligado, palavras e texto de urgência, palavras que vão direto para uma pessoa. Sem nada salvo ele fica desligado e toda mensagem vai para a equipe; só liga com texto, ao menos uma palavra de urgência e ao menos uma palavra que vai direto para uma pessoa; com palavras de urgência, o texto de urgência é obrigatório mesmo desligado. Configuração salva que não passa na validação é descartada (o robô fica desligado, toda mensagem vai para uma pessoa), registrada no log só com os campos que falharam, e mostrada no aviso fixo do painel. Nenhum texto de urgência está no código: na demonstração, o seed grava textos de exemplo fictícios (e perguntas frequentes fictícias, só com o banco vazio).
- Decidido (D4): ordem de cada mensagem: (1) palavras de urgência (procuradas também como começo de palavra, a partir de 3 letras; com um erro de digitação em palavras de 5 letras ou mais; com até 2 palavras entre as palavras de uma expressão, na ordem ("dor forte no peito"); com abreviações comuns lidas por extenso (n, q, qro, kero, to, ta, pra, d); com a expressão escrita sem espaços ("dornopeito", de começo a fim de palavras) e 0 lido como o: um alarme falso só chama uma pessoa, uma urgência perdida é pior; só para urgência, em `findEmergency`; uma palavra ou expressão entre aspas (retas ou curvas, por exemplo `"não acorda"`) é exata: palavras inteiras, juntas e na ordem, sem começo de palavra, sem erro de digitação, sem palavras no meio e sem juntar palavras, só com acentos, maiúsculas, abreviações e 0 por o ainda valendo; nas outras listas as aspas não mudam nada, porque lá a comparação já é por palavra inteira; a tela de Configurações explica as duas formas; falsos positivos conhecidos e aceitos da lista de exemplo: "socorro" em nomes, como Maria do Socorro, inclusive na etapa do nome do chat, e "pesquisa de sangue oculto nas fezes"; "sangue" sozinho e "me ajuda" ficaram fora da lista de exemplo, e "não acorda" e "apagou" estão entre aspas, porque "exame de sangue", "me ajuda a marcar", "não acordo cedo" e "apaguei a mensagem" são mensagens comuns de consultório), em qualquer estado, mesmo com a conversa na equipe: texto de urgência na hora e alerta (se a conversa já estava com alguém, ela volta a "esperando uma pessoa", sem ninguém como responsável, até alguém assumir de novo); (2) com a conversa esperando ou com a equipe, o robô fica calado; (3) desligado: vai para a equipe sem resposta automática; (4) palavras que vão direto para uma pessoa (remédio*, dose*, tomar, dor, dores, sintoma*, exame*...; um `*` no fim casa com o começo da palavra): repasse sem tentar as perguntas frequentes, para o robô nunca dar orientação clínica; (5) "menu" e "falar com uma pessoa"; (6) a etapa do fluxo em andamento; (7) números do menu e palavras de agendar, remarcar, cancelar; (8) pergunta frequente por palavras-chave (palavras inteiras, sem acento nem maiúscula; vence a que tiver mais palavras encontradas); vai para uma pessoa em vez da resposta a mensagem que tem uma palavra de orientação ("tomar", "parar", "normal", "grave", "perigoso", "comer", "beber", "jejum", "dirigir"...) que não está na pergunta aprovada nem nas palavras-chave dela; "posso", "preciso" ou "devo" sozinhos não bloqueiam ("Posso pagar com pix?" recebe a resposta sobre pagamento), e junto de uma palavra que vai direto para uma pessoa a mensagem já foi repassada na etapa (4). O resto é "não entendi"; duas vezes seguidas, repasse. Entendeu, a contagem zera. O menu e a primeira resposta do robô em cada conversa trazem a frase fixa de que o canal não substitui atendimento de emergência (SAMU 192, CVV 188); a resposta de urgência já diz isso e não a repete.
- Decidido (D4): uma conversa por número de WhatsApp (E.164), sem paciente fixo (famílias dividem número). Remarcar e cancelar pelo robô listam só as consultas futuras e abertas dos pacientes com aquele número, por data e hora (sem nome nem tipo), com as mesmas regras do link (prazo e limite de remarcações, função única `applyPatientAction`). O nome pedido no chat precisa ter ao menos duas palavras só com letras (apóstrofo e hífen dentro da palavra valem). Um fluxo (agendar, remarcar, cancelar) parado há mais de 30 minutos (hora de negócio) é abandonado: a mensagem seguinte começa do zero, e a limpeza diária apaga o fluxo guardado, que pode conter o nome. Agendar pelo robô usa o mesmo `bookAppointment` da página pública: origem `public`, consentimento lido e aceito só com "sim" ou "concordo" (qualquer acento, maiúscula ou pontuação; nunca "ok", "s", "pode" ou "quero", que fazem a pergunta ser repetida) (origem `public`), mesmo limite por telefone. O número vem do WhatsApp, que o comprova; no simulador, qualquer visitante escolhe o número (fictício).
- Decidido (D4): estados `bot`, `waiting_human`, `human` em `conversations`; cada repasse em `handoffs` (motivo, quem assumiu, quando voltou ao robô), no máximo um em andamento por conversa (índice único). A equipe assume qualquer conversa, responde (responder já assume) e devolve ao robô. Resposta da equipe só até 24 h depois da última mensagem do paciente (regra da Meta, `serviceWindowOpen`).
- Decidido (D4): toda urgência, seja qual for o repasse em andamento (motivo e quem assumiu), reabre o repasse como urgência e esperando uma pessoa, e é auditada e registrada no log a cada vez; `conversations.last_emergency_at` guarda a mais recente.
- Decidido (D4): a mensagem do paciente é gravada antes e o robô roda num savepoint: se ele falhar, o que fez é desfeito (inclusive eventos), a conversa vai para uma pessoa (motivo `error`) e o log guarda só a classe e o código do erro. As palavras de urgência são procuradas no texto inteiro antes de qualquer corte ou recusa: mensagem longa é guardada cortada em 1000 caracteres, sem recusa (se as palavras de urgência estão depois do corte, o fim guardado traz "[mensagem cortada]" e o trecho em volta delas, para a equipe ver o motivo do alerta); na demonstração, mensagem de urgência com dado de contato que parece real recebe o texto de urgência e é guardada mascarada (as outras continuam recusadas). A resposta da equipe continua recusando texto longo ou com dado real.
- Decidido (D4): o texto das mensagens fica só em `conversation_messages` (a equipe precisa ler para responder), nunca no `message_log` nem nos logs. Mensagem repetida (mesmo id externo) é gravada e respondida uma vez. As respostas do robô e da equipe hoje só são gravadas; enviá-las pelo adaptador e registrá-las no `message_log` entra com o M4.
- Decidido (D4): aviso imediato no painel: faixa em todas as telas do painel (vermelha para urgência, amarela para conversa esperando), atualizada a cada 20 s (`/painel/alertas`), e o resumo na tela "Hoje". A caixa de entrada (`/painel/conversas`) é da médica e da secretária; perguntas frequentes e atendimento automático ficam dentro de Configurações, só da médica.
- Decidido (D4): simulador em `/demo/whatsapp` (só com `DEMO_MODE=true`), público como a caixa de saída simulada; fala com o mesmo `receiveMessage` que o webhook usará. Travas da demonstração: só número com DDD 00, e nenhum texto com telefone, e-mail ou CPF que pareçam reais (`containsRealContactData`) nas mensagens, nas respostas da equipe, nas perguntas frequentes, no texto de urgência e nas listas de palavras (urgência e as que vão direto para uma pessoa). Limites por IP: `demoChatSend` (40 em 5 min) e `demoChatRead` (150 em 5 min).
- Guarda do texto das conversas (LGPD): por quanto tempo `conversation_messages` fica guardado é decisão da médica (e de quem a orienta em LGPD), **obrigatória antes do primeiro paciente real**. Proposta a decidir: prazo curto e fixo, apagamento diário pela limpeza diária, prazo editável pela médica. Até lá nada é apagado automaticamente (na demonstração, o reset diário do D5 limpa tudo).
- Aviso da urgência fora do painel: hoje só no painel. **Requisito do M4:** em produção, avisar também a médica e a secretária por WhatsApp ou e-mail a cada urgência; decidir quem recebe (ver "Quem recebe e responde os repasses").
- Robô calado enquanto espera uma pessoa: fora do horário, o paciente fica sem resposta até alguém da equipe ver. Decidir uma resposta de "fora do horário", com texto aprovado pela médica. Também falta escalonamento: conversa esperando uma pessoa há muito tempo não avisa ninguém de novo (decidir prazo e quem recebe).
- Mensagens que o robô não lê (áudio, imagem, localização e outros tipos): o contrato do adaptador já as marca como `unsupported`. **Requisito do M4:** responder que o canal aceita só texto e repassar para uma pessoa, nunca ignorar.
- Troca silenciosa do dono da conversa: quando outra pessoa da equipe responde uma conversa assumida por alguém, ela passa a ser a dona sem aviso. Avisar na tela antes de responder (e mostrar quem tinha a conversa).
- Token do link do paciente nas respostas do robô: hoje a resposta do robô guardada em `conversation_messages` traz o link completo do paciente (com o token). Em produção, guardar só "link enviado" no texto e não o token.
- Resposta perdida em reenvio do webhook (M4): hoje as respostas do robô e da equipe só são gravadas. **Requisito do M4:** enviá-las por outbox (job gravado na mesma transação da mensagem), para que um reenvio do webhook ou uma queda depois do commit não perca a resposta nem a envie duas vezes.
- Mensagem recebida como job (**requisito do M4**): o webhook grava a mensagem recebida como job (`scheduled_jobs`, com novas tentativas) e responde rápido; o job busca a urgência, responde e abre o repasse dentro do savepoint, e na falha final registra um `logger.error` de urgência. Hoje, se gravar o repasse de urgência falhar, a transação inteira é desfeita e a mensagem se perde (só o erro do robô fica no savepoint). Registrado também em `docs/MIGRATION.md` (passo 7).
- Decidido (D5): `CRON_SECRET` e `DEMO_RESET_SECRET`, quando definidos, precisam de 32 ou mais caracteres aleatórios (e não podem ser o valor de exemplo) **em todos os modos**, porque a demonstração também é pública (`/api/jobs/run` e `/api/demo/reset`); senão o app e o worker recusam subir. Além disso, `isAuthorizedBearer` nunca aceita um segredo com menos de 32 caracteres, mesmo que as checagens de início não tenham rodado.
- Decidido (D5): `/api/demo/reset` aceita também o `CRON_SECRET` por limitação da Vercel: o cron diário dela só sabe enviar `Authorization: Bearer <CRON_SECRET>`. Consequência aceita: quem tiver o `CRON_SECRET` consegue resetar a demonstração, inclusive um cron externo que um dia chame `/api/jobs/run` com ele. O risco é pequeno, porque o botão "Restaurar demonstração" já é público (mesmo limite por IP e no máximo um reset por minuto), e fora da demonstração a rota não existe (404) e o reset só roda num banco marcado `demo`. Se um cron externo for ligado a `/api/jobs/run`, lembrar que o segredo dele também reseta a demonstração.
- Decidido (D5): reset da demonstração (`src/shared/demo/reset.ts`) numa só transação: esvazia todas as tabelas, menos `users`, `sessions` e `rate_limits` (quem aperta o botão continua logado, e um reset nunca zera um limite de requisições) e recria o seed, com os dados de exemplo (`src/shared/demo/example-data.ts`: pacientes "… Exemplo" com DDD 00, consultas a partir da hora real, uma falta e uma realizada, uma entrada na lista de espera e duas conversas). Nenhum caminho do app cria usuários: se existir algum que não seja fictício, o banco não é de demonstração (por exemplo, a demonstração publicada com o `DATABASE_URL` da produção), e o reset recusa, registra `logger.error` e não apaga nada (nunca apaga usuário). O relógio simulado volta ao horário real (a linha `demo_clock` some com `settings`). No máximo um reset por minuto para todos, além do limite por IP (`demoReset`, 5 por hora). `/api/demo/reset` (GET ou POST, 404 fora da demonstração) aceita `Authorization: Bearer` com `DEMO_RESET_SECRET` ou com `CRON_SECRET`, porque o cron diário da Vercel (`vercel.json`, 06:00 UTC) só sabe enviar `CRON_SECRET`.
- Decidido (D5): marca do banco em `database_mode` (migração 0009, uma linha: `demo` ou `production`), para a demonstração nunca apagar dados reais. O seed grava `demo` num banco sem marca (e recusa banco marcado `production` ou sem marca com usuário não fictício); o início com `DEMO_MODE=false` (app e worker) grava `production` num banco sem marca, mesmo que recuse subir por outro motivo. O reset só roda com a marca `demo` e sem usuário não fictício, e não esvazia `database_mode`. A demonstração recusa subir num banco marcado `production`, e a produção num banco marcado `demo`. Nenhum início, seed ou reset troca uma marca gravada (teste). Corrigir à mão só um banco sem usuário real nem paciente, com o `DELETE` que confere isso no próprio comando (`docs/MIGRATION.md` e `docs/DEPLOY-VERCEL.md`, passo 9); nunca o banco da produção. Na publicação, o seed roda **antes do primeiro deploy** (`docs/DEPLOY-VERCEL.md`, passo 4): cria os dados de exemplo (o reset recusa um banco sem marca) e marca o banco `demo` antes que um deploy com `DEMO_MODE` ausente o marque como produção.
- Decidido (D5): PWA com `src/app/manifest.ts` (nome "Secretária Remota (DEMO)", abre em `/painel`), ícones em `public/icons` (desenhados de `icon.svg` por `npm run icons`) e `public/sw.js`, registrado só no build de produção. O service worker guarda em cache só `/_next/static/` e `/icons/` (imutáveis); páginas, API, painel e links de consulta vão sempre à rede e nunca são guardados (teste de unidade e e2e); sem conexão, mostra só um aviso. `/sw.js` vai com `Cache-Control: no-cache`.
- Decidido: repositório público sem licença. O README diz "Todos os direitos reservados. Código aberto para leitura e avaliação; não é permitido reutilizar sem autorização." Não criar arquivo `LICENSE` nem mudar isso sem perguntar.

## 15. Modo demonstração (`DEMO_MODE=true`)

Objetivo: mostrar o produto funcionando em um endereço público, de graça, sem risco para ninguém e sem dependência de WhatsApp, Google ou servidor pago.

**Custo zero.** Só usar: GitHub (repositório público e Actions), Vercel plano gratuito (uso de portfólio, não comercial), Neon plano gratuito, endereço `*.vercel.app`. Não contratar nada pago e não pedir cartão de crédito. Limites do Neon gratuito (o banco "dorme" depois de alguns minutos e a primeira consulta é lenta) são aceitos: tratar isso na interface com um estado de carregamento.

**Comportamento obrigatório**
- Dados 100% fictícios (nomes inventados; telefones com DDD inexistente, como `+55 00 00000-0000`; sem CPF real). Aviso fixo no topo: "Ambiente de demonstração, não insira dados reais".
- Nenhuma mensagem real: provedor de mensagens = `demo` (caixa de saída simulada em `/demo/outbox`). Sem SMTP, sem WhatsApp, sem Google.
- Simulador de WhatsApp em `/demo/whatsapp`: interface parecida com uma conversa, ligada ao módulo real do chatbot. Mensagem de urgência e repasse para humano funcionam como em produção.
- Entrada rápida: botões "Entrar como médica" e "Entrar como secretária" com usuários fictícios criados pelo seed. O código de login por senha é o mesmo de produção; só o 2FA fica desligado, e **somente** quando `DEMO_MODE=true`.
- Botão "Avançar o tempo" no painel: executa `processDueJobs` com um relógio simulado para mostrar lembretes, confirmações e lista de espera sem esperar.
- Tarefas agendadas via `JOBS_DRIVER=http`: endpoint `/api/jobs/run` protegido por `CRON_SECRET`, chamado também ao abrir o painel e pelo botão acima. O cron gratuito da Vercel só serve para o reset diário (a Hobby limita a frequência).
- Reset: o endpoint `/api/demo/reset` (protegido por `DEMO_RESET_SECRET`) apaga tudo e recria o seed. Roda uma vez por dia e pode ser acionado pelo botão "Restaurar demonstração".
- Limite de requisições por IP nas rotas públicas, tamanho máximo de campos e `noindex` no demo.
- O repositório é público: nenhum segredo, nenhum dado real, `.env.example` sem valores. Rodar verificação de segredos na integração contínua.

**Regras de portabilidade (para a migração ser trivial)**
1. Tudo que varia entre demonstração e produção é configuração: provedores (`MESSAGING_PROVIDER`, `CALENDAR_PROVIDER`, `MEETING_LINK_PROVIDER`), `JOBS_DRIVER`, `DEMO_MODE`, `DATABASE_URL`.
2. Nada de recurso exclusivo de Vercel, Neon ou Supabase no código de negócio. Se precisar de algo da Vercel (por exemplo o cron), isolar em um arquivo de configuração de implantação.
3. Manter desde o D0 um `Dockerfile` e um `docker-compose.prod.yml` que funcionem, e construir a imagem na integração contínua. Eles não são usados na demonstração, mas provam que o mesmo código sobe num servidor comum.
4. Migrações de banco versionadas, que rodam do zero em qualquer Postgres.
5. Com `DEMO_MODE=false`, o aplicativo **recusa subir** se: o 2FA estiver desligado, `SESSION_SECRET`, `RATE_LIMIT_SECRET` ou `ENCRYPTION_KEY` estiverem vazios ou iguais ao exemplo, ou o provedor de mensagens for `demo`, ou existir no banco algum usuário fictício do seed. Com `MESSAGING_PROVIDER` `whatsapp-cloud` ou `whatsapp-manual-link`, o app e o worker também recusam subir se as palavras ou o texto de urgência não estiverem salvos, ou se a configuração salva estiver inválida (conferido no banco a cada início; falha fechada, nunca volta ao padrão em silêncio). Com o app no ar e WhatsApp ligado, a tela de Configurações recusa salvar sem as palavras e o texto de urgência, mesmo com o robô desligado; e se a configuração mesmo assim deixar de valer (apagada ou inválida no banco), cada mensagem recebida abre o repasse como urgência (alerta vermelho), registra `logger.error` e, com o robô na conversa, o paciente recebe o aviso de que uma pessoa foi chamada e a frase fixa do SAMU 192 e CVV 188. Sem WhatsApp, o app sobe com um aviso fixo no painel e toda mensagem recebida vai direto para uma pessoa. Ordem obrigatória: configurar a urgência e os textos, conferir, e só depois ligar o WhatsApp (passo 5 de `docs/MIGRATION.md`). Com `DEMO_MODE=false`, o seed se recusa a rodar e o login recusa os usuários fictícios. O app e o worker também recusam subir num banco marcado `demo` (`database_mode`), e com `DEMO_MODE=true` num banco marcado `production`. "Recusar subir" quer dizer que o processo termina com erro (código 1): o worker por si só, e o app por `runStartupChecks` (`instrumentation.ts`), porque o Next.js sozinho só registraria o erro e continuaria no ar respondendo 500. A CI confere isso na imagem Docker do app e do worker. Tudo isso tem teste.

## 16. Migração da demonstração para produção

Manter `docs/MIGRATION.md` atualizado desde o D5, com este roteiro:
1. Contas no nome da médica: domínio, servidor VPS no Brasil, e-mail, conta do WhatsApp (e Google, se ligado).
2. Subir com `docker-compose.prod.yml` no servidor, com HTTPS (Caddy) e banco PostgreSQL novo; rodar as migrações. **Não copiar dados da demonstração.** O IP do cliente (limites de login) vem de `X-Forwarded-For`: só o proxy (Caddy) pode falar com o app, a porta do app não fica exposta, e o proxy é o único confiável para esse cabeçalho (registrar em `docs/MIGRATION.md`).
3. Definir as variáveis de produção: `DEMO_MODE=false`, `JOBS_DRIVER=worker`, provedores reais, chaves novas e fortes.
4. Ligar o 2FA, criar os usuários reais (médica e secretária) e apagar os usuários fictícios.
5. Cadastrar tipos de consulta, horários, textos aprovados (FAQ, urgência, política de privacidade, consentimento) e importar a agenda real por CSV. Fora da demonstração, o agendamento online fica fechado até existir um texto de consentimento aprovado pela médica. O WhatsApp só é ligado depois de a urgência e os textos estarem salvos e conferidos (com WhatsApp, o app recusa subir sem eles).
6. Configurar backup diário fora do servidor e testar a restauração.
7. Fazer o roteiro de testes com o número de teste da Meta antes de trocar para o número de produção.
8. Assinar o acordo de manutenção e LGPD com a médica antes de entrar o primeiro paciente real.
9. Manter a demonstração no ar com outro endereço e dados fictícios, como vitrine do portfólio.

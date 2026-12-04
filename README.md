# Secretária Remota (DEMO)

Secretária remota para consultório: agenda, agendamento online, lembretes e atendimento de dúvidas frequentes. Esta é a versão de demonstração, com dados 100% fictícios: nenhuma mensagem real é enviada.

> Em construção. Capturas de tela e endereço público chegam no marco D5.

## Rodar localmente

Requisitos: Node 26 (`.nvmrc`) e PostgreSQL com dois bancos, um de desenvolvimento e um de teste (o nome do de teste precisa terminar em `_test`).

1. `npm install`
2. Copie `.env.example` para `.env.local` e preencha `DATABASE_URL` (banco de desenvolvimento), `SESSION_SECRET` e `ENCRYPTION_KEY`. Para gerar os segredos:
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
3. Crie `.env.test` só com `DATABASE_URL` apontando para o banco de teste.
4. `npm run db:migrate` e `npm run db:seed`
5. `npm run dev` e abra http://localhost:3000

## Comandos

| Comando              | O que faz                                       |
| -------------------- | ----------------------------------------------- |
| `npm run dev`        | servidor de desenvolvimento                     |
| `npm test`           | testes de unidade e integração (banco de teste) |
| `npm run e2e`        | testes de ponta a ponta (Chromium)              |
| `npm run lint`       | ESLint e Prettier                               |
| `npm run typecheck`  | checagem de tipos                               |
| `npm run db:migrate` | aplica as migrações                             |
| `npm run db:seed`    | cria os dados fictícios                         |
| `npm run worker`     | executa as tarefas agendadas (produção)         |

Páginas públicas: `/agendar` (agendamento online) e `/consulta/<link>` (confirmar, remarcar ou cancelar sem login, pelo link que aparece ao marcar). No painel, só a médica vê **Configurações** (regras da agenda).

Na demonstração, as mensagens (confirmação, lembretes, avisos, ofertas da lista de espera) vão para a **caixa de saída simulada** em `/demo/outbox`; nada é enviado. No painel, o quadro **Relógio da demonstração** avança o tempo (+1 hora, +6 horas, +1 dia) para mostrar os lembretes e a lista de espera sem esperar. A lista de espera fica em **Lista de espera**; o horário liberado é oferecido por um link `/lista-de-espera/<link>`.

Tarefas agendadas: em produção, `npm run worker` (ou o serviço `worker` do `docker-compose.prod.yml`) com `JOBS_DRIVER=worker`; na demonstração, `JOBS_DRIVER=http` e `/api/jobs/run` com `Authorization: Bearer <CRON_SECRET>`.

Importação da agenda por planilha: formato em [`docs/csv-import.md`](docs/csv-import.md).

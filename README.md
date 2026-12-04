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

Páginas públicas: `/agendar` (agendamento online) e `/consulta/<link>` (confirmar, remarcar ou cancelar sem login, pelo link que aparece ao marcar). No painel, só a médica vê **Configurações** (regras da agenda).

Importação da agenda por planilha: formato em [`docs/csv-import.md`](docs/csv-import.md).

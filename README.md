# Secretária Remota (DEMO)

**[Ver a demonstração](https://secretaria-remota-demo.vercel.app)** · https://secretaria-remota-demo.vercel.app

Secretária remota para consultório médico, como aplicativo web instalável (PWA): agenda, agendamento online, lembretes com confirmação, remarcação e cancelamento por link, lista de espera e atendimento de dúvidas frequentes por WhatsApp, com repasse para uma pessoa.

Esta é a **versão de demonstração**: dados 100% fictícios (nomes "… Exemplo", telefones com DDD 00, e-mails `@example.com`), nenhuma mensagem real é enviada e tudo volta aos dados de exemplo uma vez por dia. O mesmo código vira a versão de produção trocando só configuração (veja [Como migrar para produção](#como-migrar-para-produção)).

## O que dá para fazer na demonstração

- **Agendar como paciente** em `/agendar`: escolher o tipo de consulta, o dia e o horário; a consulta ganha um link próprio (`/consulta/<link>`) para confirmar, remarcar ou cancelar sem login.
- **Entrar no painel** com um toque: "Entrar como médica" ou "Entrar como secretária". O painel mostra a agenda do dia, confirmações pendentes, faltas, conversas que esperam uma pessoa, pacientes, lista de espera, importação por planilha e, só para a médica, as configurações.
- **Conversar como paciente** no simulador de WhatsApp (`/demo/whatsapp`), ligado ao mesmo atendimento automático da produção: dúvidas frequentes, marcar, remarcar, cancelar, falar com uma pessoa e mensagem de urgência.
- **Ver as mensagens que seriam enviadas** na caixa de saída simulada (`/demo/outbox`).
- **Avançar o tempo** no painel (+1 hora, +6 horas, +1 dia) para ver lembretes, confirmações e ofertas da lista de espera acontecerem; **Restaurar demonstração** volta tudo ao exemplo.

| Início                                            | Agendamento online                                                | Painel                                                    |
| ------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------- |
| ![Página inicial](docs/screenshots/01-inicio.png) | ![Agendamento online](docs/screenshots/02-agendamento-online.png) | ![Painel, tela Hoje](docs/screenshots/03-painel-hoje.png) |

| Agenda da semana                                           | Conversas                                       | Simulador de WhatsApp                                                | Caixa de saída simulada                                            |
| ---------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| ![Agenda da semana](docs/screenshots/04-agenda-semana.png) | ![Conversas](docs/screenshots/05-conversas.png) | ![Simulador de WhatsApp](docs/screenshots/06-simulador-whatsapp.png) | ![Caixa de saída simulada](docs/screenshots/07-caixa-de-saida.png) |

As capturas são geradas automaticamente pelo Playwright a partir dos dados de exemplo: `npm run screenshots`.

## Regras que o sistema segue

- **Sem dado clínico.** Só dados cadastrais e de agenda; não existe campo de motivo da consulta.
- **Mensagens discretas.** Lembretes dizem só data, hora, nome da profissional e link.
- **O robô nunca dá orientação de saúde.** Responde só perguntas frequentes com textos aprovados; o resto vai para uma pessoa. Palavras de urgência recebem um texto fixo (SAMU 192, CVV 188) e avisam a equipe na hora.
- **Na demonstração nada sai e nada real entra**: o provedor de mensagens é a caixa de saída simulada, e só são aceitos telefones com DDD 00 e e-mails de domínios reservados para exemplos.

## Arquitetura

Monolito modular em Next.js (App Router) e PostgreSQL. Cada domínio fica em `src/modules/<nome>`; os módulos conversam por eventos de domínio, e o que não pode se perder (avisos, lembretes, lista de espera) é gravado como tarefa na mesma transação da consulta. Integrações externas ficam atrás de adaptadores escolhidos por configuração.

```mermaid
flowchart LR
  subgraph Pessoas
    P[Paciente]
    E[Médica e secretária]
  end
  subgraph App["Next.js (um só projeto)"]
    PX["proxy.ts<br/>CSP com nonce"]
    PUB["Páginas públicas<br/>/agendar, /consulta/&lt;link&gt;"]
    PAN["Painel<br/>/painel (login, papéis)"]
    SIM["Simulador de WhatsApp<br/>/demo/whatsapp (só demo)"]
    API["API pública e tarefas<br/>/api/public, /api/jobs/run, /api/demo/reset"]
  end
  subgraph Módulos["src/modules"]
    SCH["scheduling<br/>agenda, sem dupla marcação"]
    BOOK[booking]
    BOT["chatbot<br/>FAQ, urgência, repasse"]
    WL[waitlist]
    NOT["notifications<br/>avisos e lembretes"]
    MSG["messaging<br/>adaptadores"]
    AUD[audit]
  end
  DB[("PostgreSQL<br/>scheduled_jobs (outbox)")]
  JOBS["processDueJobs<br/>worker (produção) ou HTTP (demo)"]
  OUT["Caixa de saída simulada<br/>(provedor demo)"]
  WA["WhatsApp Cloud API / e-mail<br/>(produção, M3/M4)"]

  P --> PUB
  P --> SIM
  E --> PAN
  PX --> PUB & PAN & SIM
  PUB --> BOOK --> SCH
  PAN --> SCH & WL & BOT
  SIM --> BOT --> BOOK
  SCH -- "tarefas na mesma transação" --> DB
  WL --> DB
  BOT --> DB
  AUD --> DB
  API --> JOBS
  JOBS --> DB
  JOBS --> NOT --> MSG
  MSG -- "DEMO_MODE=true" --> OUT
  MSG -. "produção" .-> WA
```

Mais detalhes (decisões, regras de negócio e segurança) em [`CLAUDE.md`](CLAUDE.md).

## Rodar localmente

Requisitos: Node 26 (`.nvmrc`) e PostgreSQL com dois bancos, um de desenvolvimento e um de teste (o nome do de teste precisa terminar em `_test`).

1. `npm install`
2. Copie `.env.example` para `.env.local` e preencha `DATABASE_URL` (banco de desenvolvimento), `SESSION_SECRET`, `RATE_LIMIT_SECRET` e `ENCRYPTION_KEY` (e, para as tarefas por HTTP, `JOBS_DRIVER=http` e `CRON_SECRET`). Para gerar cada segredo:
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
3. Crie `.env.test` só com `DATABASE_URL` apontando para o banco de teste.
4. `npm run db:migrate` e `npm run db:seed` (usuários, agenda e dados de exemplo fictícios).
5. `npm run dev` e abra http://localhost:3000

## Comandos

| Comando                    | O que faz                                                     |
| -------------------------- | ------------------------------------------------------------- |
| `npm run dev`              | servidor de desenvolvimento                                   |
| `npm test`                 | testes de unidade e integração (banco de teste)               |
| `npm run e2e`              | testes de ponta a ponta (Chromium), com acessibilidade (axe)  |
| `npm run lint`             | ESLint e Prettier                                             |
| `npm run typecheck`        | checagem de tipos                                             |
| `npm run build`            | build de produção do app                                      |
| `npm run build:worker`     | compila o worker e o script de troca de chave para `dist/`    |
| `npm run db:migrate`       | aplica as migrações                                           |
| `npm run db:seed`          | cria os dados fictícios (só com `DEMO_MODE=true`)             |
| `npm run worker`           | executa as tarefas agendadas (produção, `JOBS_DRIVER=worker`) |
| `npm run crypto:reencrypt` | recriptografa os campos protegidos com a chave atual          |
| `npm run screenshots`      | gera as capturas de tela do README em `docs/screenshots`      |
| `npm run icons`            | desenha os ícones do PWA a partir de `public/icons/icon.svg`  |

Para rodar o e2e contra o build de produção, como na CI: `npm run build` e depois `E2E_BUILD=1 npm run e2e`.

Importação da agenda por planilha: formato em [`docs/csv-import.md`](docs/csv-import.md).

## Publicar a demonstração

Roteiro passo a passo, só com planos gratuitos (Vercel + Neon): [`docs/DEPLOY-VERCEL.md`](docs/DEPLOY-VERCEL.md).

## Como migrar para produção

A produção usa o mesmo código, com outra configuração e outra infraestrutura: um servidor no Brasil com `docker-compose.prod.yml` (app, worker, PostgreSQL e Caddy com HTTPS), contas no nome da médica, `DEMO_MODE=false`, `JOBS_DRIVER=worker`, provedores de mensagem reais e chaves novas. Os dados da demonstração **nunca** são copiados.

Em resumo:

1. Contas no nome da médica (domínio, servidor, e-mail, WhatsApp).
2. Subir com `docker-compose.prod.yml` e banco novo; rodar as migrações.
3. Variáveis de produção: `DEMO_MODE=false`, chaves novas e fortes, provedores reais.
4. 2FA ligado, usuários reais criados e fictícios apagados.
5. Textos aprovados pela médica (urgência, perguntas frequentes, consentimento) **antes** de ligar o WhatsApp.
6. Backup diário fora do servidor, com restauração testada.
7. Testes com o número de teste da Meta antes do número real.
8. Acordo de manutenção e LGPD assinado antes do primeiro paciente real.

O roteiro completo, com as pendências obrigatórias antes do primeiro paciente real, está em [`docs/MIGRATION.md`](docs/MIGRATION.md). Com `DEMO_MODE=false`, o app e o worker **recusam subir** se a configuração for insegura (2FA desligado, segredos fracos, provedor de mensagens `demo`, usuários fictícios no banco, WhatsApp sem o texto de urgência).

## Licença

Todos os direitos reservados. Código aberto para leitura e avaliação; não é permitido reutilizar sem autorização.

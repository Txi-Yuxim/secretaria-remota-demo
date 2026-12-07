# Publicar a demonstração na Vercel com banco Neon (planos gratuitos)

Roteiro manual, passo a passo. Nenhuma conta é criada automaticamente: cada passo abaixo é feito por você, no navegador ou no seu computador. Só planos gratuitos, sem cartão de crédito: **Vercel Hobby** (uso de portfólio, não comercial) e **Neon Free**, com endereço `*.vercel.app`.

> **Regra desta publicação:** ela é sempre a demonstração. `DEMO_MODE=true` e `MESSAGING_PROVIDER=demo`, sempre. O WhatsApp real, o e-mail real e o Google **nunca** são ligados aqui; nenhum token da Meta, SMTP ou Google é cadastrado na Vercel. O próprio app garante isso: com `DEMO_MODE=true` ele **recusa subir** se `MESSAGING_PROVIDER` não for `demo` ou se o Google estiver ligado, e o adaptador do WhatsApp recusa ser criado com `DEMO_MODE=true`.

## 0. Antes de começar

- O repositório `secretaria-remota-demo` no GitHub, com a CI verde no último commit da `main`.
- Node 26 no seu computador (para gerar segredos, rodar as migrações e criar os dados de exemplo), com o repositório clonado e as dependências instaladas (`npm ci` na pasta do projeto).
- PowerShell 7 (`pwsh`) para os comandos abaixo: `Read-Host -MaskInput`, usado para ler segredos sem mostrá-los nem gravá-los no histórico, não existe no Windows PowerShell 5.1.
- Escolha agora o nome do projeto na Vercel: o endereço será `https://<nome>.vercel.app` (por exemplo `secretaria-remota-demo`). Ele entra em `APP_BASE_URL`.

## 1. Banco no Neon

1. Entre em <https://neon.tech> e crie a conta (pode ser com o GitHub). Plano **Free**.
2. Crie um projeto `secretaria-remota-demo`, com a versão de Postgres mais recente oferecida e a **região mais próxima da que você vai usar na Vercel** (por exemplo, as duas em São Paulo, ou as duas no leste dos EUA). Região distante deixa cada página lenta.
3. Em **Connection details**, copie duas cadeias de conexão do banco `neondb` (ou do banco que você criar):
   - **com pooling** (o host tem `-pooler`): é o `DATABASE_URL` da Vercel. Muitas funções sem servidor abrem conexões; o pooler do Neon aguenta.
   - **direta** (sem `-pooler`): só para rodar as migrações do seu computador.
     As duas terminam com `?sslmode=require`. Guarde-as fora do repositório (um gerenciador de senhas).

O plano gratuito "dorme" o banco depois de alguns minutos sem uso; a primeira página depois disso demora alguns segundos. O app mostra "Carregando… o servidor da demonstração pode levar alguns segundos para acordar" nesse meio-tempo.

## 2. Gerar os segredos

No seu computador, rode **cinco vezes** e guarde cada resultado (todos diferentes entre si):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Um para cada: `SESSION_SECRET`, `RATE_LIMIT_SECRET`, `ENCRYPTION_KEY`, `CRON_SECRET`, `DEMO_RESET_SECRET`. Todos têm 44 caracteres (o app exige 32 ou mais e recusa subir com valor fraco). Nunca os coloque no repositório.

**Segredos nunca na linha de comando.** Um segredo ou uma cadeia de conexão digitados num comando ficam gravados no histórico do PowerShell (`ConsoleHost_history.txt`). Em todo comando deste roteiro que usa um deles, leia o valor com `Read-Host -MaskInput` e cole quando ele pedir, como nos passos 3 e 4. Para chamar o reset à mão, por exemplo:

```powershell
$secret = Read-Host -MaskInput "DEMO_RESET_SECRET"
Invoke-RestMethod -Method Post -Uri "https://<nome>.vercel.app/api/demo/reset" -Headers @{ Authorization = "Bearer $secret" }
Remove-Variable secret
```

## 3. Criar as tabelas (migrações)

No seu computador, na pasta do projeto, com a cadeia **direta** do Neon (PowerShell 7). Cole a cadeia quando o `Read-Host` pedir: ela não aparece na tela nem fica no histórico do PowerShell.

```powershell
$env:DATABASE_URL = Read-Host -MaskInput "Cadeia direta do Neon"   # a direta, sem -pooler
node scripts/migrate.mjs
Remove-Item Env:DATABASE_URL
```

Deve aparecer `Migrações aplicadas.` Repita este passo sempre que um commit novo trouxer migração (pasta `drizzle/`), **antes** de publicar esse commit.

## 4. Dados de exemplo (antes do primeiro deploy)

**Rode o seed antes do primeiro deploy na Vercel** (passo 5). O primeiro início do app grava no banco para que ele serve, e nunca troca essa marca depois: se o primeiro deploy subir com `DEMO_MODE` ausente ou errado num banco sem marca, o banco fica marcado como produção, e o seed e a demonstração passam a recusá-lo (como corrigir: passo 9). Com o seed antes, o banco já está marcado `demo`, e um deploy com a configuração errada só recusa subir, sem marcar nada.

O banco está vazio. Crie os usuários e os dados fictícios com o seed, do seu computador, com a cadeia **direta** do Neon (PowerShell, na pasta do projeto). O seed também grava no banco a marca `demo` (tabela `database_mode`): sem ela, o botão "Restaurar demonstração" e o reset diário recusam rodar, para nunca apagarem um banco que não seja de demonstração.

```powershell
$env:DATABASE_URL = Read-Host -MaskInput "Cadeia direta do Neon"   # a direta, sem -pooler
$env:APP_BASE_URL = "https://<nome>.vercel.app"
$env:DEMO_MODE = "true"
$env:MESSAGING_PROVIDER = "demo"
node --import tsx scripts/seed.ts
Remove-Item Env:DATABASE_URL, Env:APP_BASE_URL, Env:DEMO_MODE, Env:MESSAGING_PROVIDER
```

Deve aparecer `Dados de demonstração criados.` O seed recusa um banco marcado como produção ou que tenha um usuário que não seja fictício. Confira a marca no Neon (**SQL Editor**, banco `neondb`): `SELECT mode, marked_at FROM database_mode;` deve mostrar `demo`. Depois disso, os dados de exemplo voltam sozinhos todo dia (passo 6) ou pelo botão "Restaurar demonstração" no painel.

## 5. Projeto na Vercel

1. Entre em <https://vercel.com> com o GitHub, plano **Hobby**.
2. **Add New → Project**, importe o repositório `secretaria-remota-demo` e dê o nome escolhido no passo 0. A Vercel reconhece o Next.js; não mude o comando de build (`npm run build`) nem a pasta de saída.
3. Antes de clicar em **Deploy**, abra **Environment Variables** e cadastre as variáveis da tabela abaixo, só no ambiente **Production**. A Vercel marca por padrão os três ambientes (Production, Preview e Development): **em cada variável, desmarque Preview e Development** antes de salvar. (Deploys de preview ficam sem variáveis e não sobem: é de propósito, para não existir um segundo endereço público ligado ao mesmo banco e com os mesmos segredos.)

| Variável                                  | Valor                                                                                     |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `DATABASE_URL`                            | a cadeia **com pooling** do Neon (host com `-pooler`, `?sslmode=require`)                 |
| `APP_BASE_URL`                            | `https://<nome>.vercel.app`                                                               |
| `DEMO_MODE`                               | `true`                                                                                    |
| `MESSAGING_PROVIDER`                      | `demo`                                                                                    |
| `JOBS_DRIVER`                             | `http`                                                                                    |
| `SESSION_SECRET`                          | segredo 1                                                                                 |
| `RATE_LIMIT_SECRET`                       | segredo 2                                                                                 |
| `ENCRYPTION_KEY`                          | segredo 3                                                                                 |
| `CRON_SECRET`                             | segredo 4 (a Vercel o envia sozinha no agendamento diário)                                |
| `DEMO_RESET_SECRET`                       | segredo 5                                                                                 |
| `MEETING_LINK_PROVIDER`                   | `static`                                                                                  |
| `STATIC_MEETING_URL`                      | `https://sala.example.com/consulta-demo` (link simulado, domínio reservado para exemplos) |
| `CALENDAR_PROVIDER`                       | `internal`                                                                                |
| `LOGIN_WINDOW_SECONDS`                    | `900`                                                                                     |
| `LOGIN_MAX_ATTEMPTS_PER_IP`               | `60`                                                                                      |
| `LOGIN_MAX_FAILURES_PER_EMAIL_IP`         | `10`                                                                                      |
| `LOGIN_SLOWDOWN_AFTER_FAILURES_PER_EMAIL` | `50`                                                                                      |
| `LOGIN_MAX_SLOWDOWN_MS`                   | `2000`                                                                                    |
| `BOOKING_MAX_PER_PHONE`                   | `50` (muitos visitantes usam o mesmo telefone de exemplo)                                 |

Por que os `LOGIN_*` mais folgados: todos os visitantes entram com os mesmos dois usuários fictícios. Com os valores de produção, alguém errando a senha de propósito atrasaria a entrada rápida de todos. O bloqueio por IP continua valendo.

**Não cadastre:** `WHATSAPP_*`, `SMTP_*`, `GOOGLE_*`, `DEV_ALLOWED_RECIPIENTS`, `ENCRYPTION_PREVIOUS_KEYS`, `MESSAGING_ALLOWLIST_ENABLED`, `BACKUP_*`, `POSTGRES_PASSWORD`, `APP_DOMAIN`, nem `TZ` (o app já usa o fuso `America/Sao_Paulo` em todo cálculo de data). `PANEL_PAGE_*` pode ficar vazio (padrão).

4. Clique em **Deploy** e acompanhe o log do build até o fim.
5. Com o projeto criado, em **Settings → Environment Variables**, confira que nenhuma variável aparece com Preview ou Development.
6. Em **Settings → Deployment Protection**, confira que **Vercel Authentication** está ligada (o padrão, "Standard Protection"): assim os endereços de preview só abrem para quem entrou na sua conta da Vercel, mesmo que um dia alguma variável vá para o Preview por engano. O endereço de produção `https://<nome>.vercel.app` continua público.
7. Em **Settings → Functions**, se o plano oferecer, escolha a região das funções igual à do Neon; se mudar, publique de novo (**Deployments → Redeploy**).

## 6. Reset diário

O arquivo `vercel.json` do repositório já agenda `GET /api/demo/reset` todo dia às 06:00 UTC (03:00 em Brasília). A Vercel envia `Authorization: Bearer <CRON_SECRET>` sozinha, porque `CRON_SECRET` está cadastrado. Confira em **Settings → Cron Jobs** que o agendamento aparece. No plano Hobby só cabe um agendamento por dia, e o horário pode variar dentro da hora.

As tarefas do dia a dia (avisos, lembretes, ofertas da lista de espera) **não** dependem do cron: no modo `JOBS_DRIVER=http`, o painel ("Hoje", lista de espera) e a caixa de saída simulada rodam um lote pequeno de tarefas vencidas a cada vez que são abertos, e o botão "Avançar o tempo" roda as que vencem com o relógio simulado.

## 7. Conferir a publicação

- [ ] `https://<nome>.vercel.app` mostra a faixa "Ambiente de demonstração, não insira dados reais" e o quadro "Como usar a demonstração".
- [ ] `https://<nome>.vercel.app/robots.txt` mostra `Disallow: /`.
- [ ] "Entrar no painel" → "Entrar como médica" abre o painel com os pacientes "… Exemplo".
- [ ] `/demo/whatsapp`: "Oi" recebe o menu; "Estou com dor no peito" recebe o texto de urgência e aparece em vermelho no painel.
- [ ] `/demo/outbox` mostra as mensagens "Consulta marcada"; "Avançar o tempo" → "+1 dia" faz aparecer lembretes.
- [ ] `https://<nome>.vercel.app/api/jobs/run` e `https://<nome>.vercel.app/api/demo/reset` abertos no navegador respondem `{"ok":false,"error":"unauthorized"}`.
- [ ] Nas ferramentas do navegador (aba Rede), a página tem os cabeçalhos `Content-Security-Policy` e `X-Robots-Tag: noindex, nofollow`.
- [ ] No celular, dá para instalar como app com o nome "Secretária Remota (DEMO)". O aviso automático de instalação do navegador pode não aparecer na primeira visita (o navegador decide quando mostrar); o caminho garantido é pelo menu do navegador: no Android (Chrome), ⋮ → **Instalar app**; no iPhone, Safari → **Compartilhar** → **Adicionar à Tela de Início**.
- [ ] Em **Vercel → Logs**, nenhuma linha com "recusou subir".

## 8. Depois de publicado

- **Atualizar:** cada push na `main` publica de novo. Se o commit tiver migração nova, rode o passo 3 antes.
- **Trocar um segredo:** edite a variável na Vercel e faça **Redeploy**. Trocar `SESSION_SECRET` desconecta todo mundo e invalida os links de consulta já mostrados (na demonstração não faz mal).
- **Logs:** a Vercel guarda os logs de requisição pelo prazo do plano gratuito. Eles contêm os caminhos `/consulta/<token>` de consultas fictícias; nenhum dado real deve existir na demonstração.
- **Limites do plano gratuito:** banco que dorme (primeira página lenta), poucas conexões, armazenamento pequeno (o reset diário mantém o banco pequeno) e um cron por dia. Nada disso pede cartão; se algum limite for atingido, a demonstração fica lenta ou fora do ar até o mês virar, sem cobrança.
- **Service worker:** como atualizar ou tirar do ar, em `docs/MIGRATION.md` (seção "Service worker").
- **Domínio próprio:** não usar na demonstração (custo zero, endereço `*.vercel.app`). A produção vai para um servidor próprio, no nome da médica: `docs/MIGRATION.md`.

## 9. Banco marcado como produção por engano

Sintoma: o seed diz que o banco "está marcado como produção", ou os logs da Vercel mostram "O app recusou subir" com "marcado como produção". Causa comum: o primeiro deploy subiu com `DEMO_MODE` ausente ou diferente de `true` antes do seed (passo 4).

1. **Conferir a marca.** No Neon, **SQL Editor**, no banco da demonstração (confira o nome do projeto, `secretaria-remota-demo`, no topo da tela):

   ```sql
   SELECT mode, marked_at FROM database_mode;
   ```

2. **Conferir que o banco não tem dado real.** Só corrija se as duas consultas abaixo devolverem `0`. Se alguma não devolver `0`, **pare**: o banco tem usuário ou paciente, e a marca de produção pode estar certa.

   ```sql
   SELECT count(*) FROM users WHERE email NOT IN ('medica@example.com', 'secretaria@example.com');
   SELECT count(*) FROM patients;
   ```

3. **Apagar a marca, com a mesma conferência dentro do comando.** Ele só apaga a marca `production` se não existir usuário real nem paciente; senão não apaga nada (`DELETE 0`):

   ```sql
   DELETE FROM database_mode
   WHERE mode = 'production'
     AND NOT EXISTS (
       SELECT 1 FROM users WHERE email NOT IN ('medica@example.com', 'secretaria@example.com')
     )
     AND NOT EXISTS (SELECT 1 FROM patients);
   ```

   Deve aparecer `DELETE 1`.

4. **Corrigir a Vercel:** em **Settings → Environment Variables**, `DEMO_MODE` igual a `true` e `MESSAGING_PROVIDER` igual a `demo` (passo 5).
5. **Rodar o seed** (passo 4), que marca o banco como `demo`, e conferir a marca de novo (item 1).
6. **Publicar de novo:** **Deployments → Redeploy**, e refazer a conferência do passo 7.

Nunca apague a marca de um banco que tenha usuário real ou paciente, e nunca a de um banco de produção: é ela que impede a demonstração de apagar dados reais. O roteiro para o servidor da produção está em `docs/MIGRATION.md`.

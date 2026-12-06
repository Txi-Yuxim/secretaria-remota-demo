# Migração da demonstração para produção

Roteiro para levar o sistema da demonstração (dados fictícios, Vercel + Neon) para a produção da médica. Fonte: seção 16 do `CLAUDE.md`; os dois mudam juntos.

**Antes de tudo:** a produção depende dos marcos M0 a M6 do `CLAUDE.md` (2FA, e-mail, WhatsApp oficial, backup). Hoje, com `DEMO_MODE=false`, o app e o worker **recusam subir** de propósito, porque o 2FA ainda não existe. Este roteiro já vale para preparar o servidor e é seguido à risca quando esses marcos estiverem prontos.

**Nunca copiar dados da demonstração.** A produção começa com um banco PostgreSQL novo, vazio, e chaves novas.

## 1. Contas no nome da médica

Domínio, servidor VPS no Brasil, e-mail (provedor de e-mail transacional), conta do WhatsApp Business / Meta (e Google, se o M5 for ligado). O desenvolvedor opera com acesso delegado; a médica é a dona (controladora perante a LGPD).

## 2. Servidor

1. VPS no Brasil com Docker e Docker Compose. No firewall, abrir só 22 (SSH, de preferência só com chave), 80 e 443.
2. Clonar o repositório e criar `.env.production` a partir de `.env.example` (passo 3). O arquivo fica só no servidor, com permissão `600`.
3. Subir: `docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build`. O serviço `migrate` aplica as migrações do zero antes de o app e o worker subirem; o Caddy obtém o certificado HTTPS de `APP_DOMAIN`.
4. Conferir: `docker compose -f docker-compose.prod.yml ps` (app, worker, db e caddy no ar) e `docker compose -f docker-compose.prod.yml logs app worker` (nenhum "recusou subir").
5. Conferir a marca do banco: `docker compose -f docker-compose.prod.yml exec db psql -U secretaria -d secretaria -c "SELECT mode, marked_at FROM database_mode"` deve mostrar `production` (veja abaixo).

### Marca do banco (`database_mode`, migração 0009)

A migração `0009_d5_database_mode` cria a tabela `database_mode`, com no máximo uma linha: `demo` ou `production`. Ela diz para que serve o banco e é o que impede a demonstração de apagar dados reais:

- O **primeiro início com `DEMO_MODE=false`** (app ou worker) grava `production` num banco sem marca. Isso acontece mesmo que o início seja recusado por outro motivo (por exemplo, sem 2FA): um banco iniciado como produção fica marcado.
- O **seed da demonstração** grava `demo` num banco sem marca, e recusa um banco marcado `production` ou que tenha algum usuário que não seja fictício.
- O **reset da demonstração** (botão "Restaurar demonstração" e o cron diário) só roda num banco marcado `demo` e sem usuários reais; senão recusa, registra o erro e não apaga nada. Ele nunca esvazia esta tabela.
- A **demonstração recusa subir** num banco marcado `production`, e a **produção recusa subir** num banco marcado `demo` (dados da demonstração nunca vão para a produção).

Nada no app troca uma marca depois de gravada. Num banco que já existia antes desta migração: a demonstração ganha a marca no próximo `npm run db:seed` (até lá o reset recusa); a produção, no próximo início. Uma marca gravada nunca é trocada por nenhum início, seed ou reset (há teste para isso).

#### Banco novo marcado como produção por engano

Acontece quando o app ou o worker sobem uma vez com `DEMO_MODE` ausente ou `false` num banco sem marca que devia ser de demonstração (por exemplo, o primeiro deploy da Vercel antes do seed, ou um banco de desenvolvimento). Sintoma: o seed diz que o banco "está marcado como produção", e a demonstração recusa subir com "marcado como produção". Para a demonstração na Vercel, o roteiro com as telas do Neon está em `docs/DEPLOY-VERCEL.md` (passo 9); a regra é a mesma em qualquer Postgres:

1. **Conferir a marca e o banco.** Conectar no banco certo (conferir host e nome) e rodar `SELECT mode, marked_at FROM database_mode;`.
2. **Só corrigir se o banco não tiver dado real.** As duas consultas precisam devolver `0`; se alguma não devolver, **pare**: a marca de produção pode estar certa.

   ```sql
   SELECT count(*) FROM users WHERE email NOT IN ('medica@example.com', 'secretaria@example.com');
   SELECT count(*) FROM patients;
   ```

3. **Apagar a marca com a conferência dentro do mesmo comando** (sem usuário real nem paciente, senão `DELETE 0`):

   ```sql
   DELETE FROM database_mode
   WHERE mode = 'production'
     AND NOT EXISTS (
       SELECT 1 FROM users WHERE email NOT IN ('medica@example.com', 'secretaria@example.com')
     )
     AND NOT EXISTS (SELECT 1 FROM patients);
   ```

4. Corrigir a configuração (`DEMO_MODE=true`, `MESSAGING_PROVIDER=demo`) e rodar o seed (`npm run db:seed` localmente, ou o passo 4 do `docs/DEPLOY-VERCEL.md`), que marca o banco como `demo`. Conferir a marca de novo.

**Nunca apagar a marca do banco da produção da médica**, nem de um banco com usuário real ou paciente: é ela que impede a demonstração de apagar dados reais. Um banco de produção que, por algum motivo, ficou marcado `demo` não se corrige à mão: a produção começa num banco novo (passo 2).

### Proxy confiável e IP do cliente

Os limites de login e de requisições contam por IP, lido do primeiro item de `X-Forwarded-For` (`src/shared/http/request.ts`). Esse cabeçalho só é confiável se **apenas o proxy** puder falar com o app:

- O app **não publica porta**: no `docker-compose.prod.yml` ele só tem `expose: 3000`, visível dentro da rede do Compose. Nunca trocar por `ports:`.
- O Caddy, sem `trusted_proxies` configurado (o padrão do `Caddyfile`), **ignora** o `X-Forwarded-For` que chega da internet e grava o endereço real de quem conectou. Assim, um visitante não consegue escolher o próprio IP para fugir dos limites.
- Não colocar outro proxy ou CDN (por exemplo Cloudflare) na frente do Caddy sem mudar, junto, a leitura do IP: com um CDN, o Caddy precisa de `trusted_proxies` só com as faixas do CDN, e o app precisa ler o IP que o CDN garante (por exemplo `CF-Connecting-IP`), não o primeiro item de `X-Forwarded-For`, que o visitante pode inventar.
- Teste rápido depois de subir: `curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Forwarded-For: 203.0.113.9' https://<domínio>/entrar` deve responder 200, e mais de 30 tentativas de login seguidas, mesmo trocando esse cabeçalho a cada vez, devem ser bloqueadas (o IP contado é o real).

### Logs e o token dos links

O caminho `/consulta/<token>` (e `/lista-de-espera/<token>`) é a chave de uma consulta: quem tem o link confirma, remarca ou cancela. Ele aparece em todo log de requisição.

- **Produção (Caddy):** o `Caddyfile` de hoje **não liga log de acesso** (o Caddy só grava com a diretiva `log`). Se for ligado, antes: (a) a médica define por quanto tempo os logs ficam guardados (sugestão: 7 dias); (b) o caminho dos links é mascarado e o cabeçalho `Referer` removido. Exemplo (conferir a sintaxe na documentação da versão do Caddy em uso):

  ```caddyfile
  log {
      output file /data/access.log {
          roll_keep_for 168h
      }
      format filter {
          request>uri regexp "^/(consulta|lista-de-espera)/[^/?]+" "/$1/[token]"
          request>headers>Referer delete
      }
  }
  ```

- **Produção (app):** os logs do app nunca trazem o caminho pedido: erros que escapam são registrados com o arquivo da rota (`/consulta/[token]`), e o `logger` mascara telefone, e-mail e CPF.
- **Demonstração (Vercel):** a Vercel guarda os logs de requisição pelo prazo do plano gratuito (curto; confira em Vercel → projeto → Logs). Os tokens ali são de consultas fictícias e assinados com o `SESSION_SECRET` da demonstração, que nunca é reaproveitado na produção.

### HTTPS e HSTS (`includeSubDomains`)

O app manda em toda resposta `Strict-Transport-Security: max-age=63072000; includeSubDomains` (`src/shared/http/security-headers.ts`): por 2 anos, o navegador só acessa aquele domínio **e todos os subdomínios dele** por HTTPS, e não há como desfazer isso antes do prazo nos navegadores que já viram o cabeçalho.

- **Recomendado:** pôr o app num subdomínio próprio (por exemplo `agenda.<domínio da médica>`). Aí o `includeSubDomains` só alcança os subdomínios de `agenda.`, que não existem.
- **Se o app ficar no domínio raiz da médica** (`APP_DOMAIN` igual ao domínio dela, sem subdomínio): antes de publicar, conferir com ela todos os subdomínios que existem ou podem existir (site, e-mail via web, sistemas de terceiros) e que **todos** respondem por HTTPS com certificado válido. Um subdomínio só com HTTP deixa de abrir por 2 anos para quem visitou o app. Se não der para garantir, tirar o `includeSubDomains` do cabeçalho antes da primeira publicação (mudança de código, com teste), nunca depois.

## 3. Variáveis de produção

Gerar cada segredo com `openssl rand -base64 32` (ou `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). **Nenhum valor da demonstração é reaproveitado.**

| Variável                                                | Valor em produção                                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                          | `postgres://secretaria:<POSTGRES_PASSWORD>@db:5432/secretaria`                                                                       |
| `POSTGRES_PASSWORD`, `APP_DOMAIN`                       | senha forte do banco; domínio da médica                                                                                              |
| `APP_BASE_URL`                                          | `https://<domínio>`                                                                                                                  |
| `DEMO_MODE`                                             | `false`                                                                                                                              |
| `SESSION_SECRET`, `RATE_LIMIT_SECRET`, `ENCRYPTION_KEY` | novos, aleatórios, diferentes entre si                                                                                               |
| `ENCRYPTION_PREVIOUS_KEYS`                              | vazio (só durante uma troca de chave, abaixo)                                                                                        |
| `JOBS_DRIVER`                                           | `worker` (o serviço `worker` roda lembretes, avisos, lista de espera e limpeza a cada minuto)                                        |
| `CRON_SECRET`, `DEMO_RESET_SECRET`                      | vazios (se definidos, 32+ caracteres; `/api/demo/reset` não existe fora da demonstração)                                             |
| `MESSAGING_PROVIDER`                                    | primeiro `email` (passo 5); WhatsApp só depois da urgência configurada                                                               |
| `MESSAGING_ALLOWLIST_ENABLED`                           | `true` durante os testes com o número de teste da Meta (só `DEV_ALLOWED_RECIPIENTS` recebe); `false` só depois do roteiro do passo 7 |
| `MEETING_LINK_PROVIDER`, `STATIC_MEETING_URL`           | o link real da sala da médica, ou `google-meet` (M5)                                                                                 |
| `LOGIN_*`, `BOOKING_*`, `PANEL_PAGE_*`                  | vazios (padrões seguros)                                                                                                             |

O relógio simulado da demonstração (`settings.demo_clock`) nunca é lido fora da demonstração.

### Troca da chave de criptografia (`ENCRYPTION_KEY`)

O CPF (e futuros campos sensíveis) é gravado com AES-256-GCM, e cada valor guarda o identificador da chave usada. Para trocar a chave (rotina, ou suspeita de vazamento):

1. Gerar a chave nova.
2. Em `.env.production`: `ENCRYPTION_KEY=<nova>` e `ENCRYPTION_PREVIOUS_KEYS=<antiga>` (a antiga passa a servir só para ler).
3. Reiniciar app e worker: `docker compose -f docker-compose.prod.yml --env-file .env.production up -d`.
4. Recriptografar tudo com a chave nova: `docker compose -f docker-compose.prod.yml --env-file .env.production run --rm worker node dist/reencrypt.mjs`. A saída mostra só contagens (`Recriptografados: N. Já na chave atual: M.`). Rodar de novo deve dar `Recriptografados: 0`.
5. Tirar a chave antiga de `ENCRYPTION_PREVIOUS_KEYS` e reiniciar de novo.
6. **Guardar a chave antiga num cofre** enquanto existirem backups feitos antes da troca: eles só podem ser lidos com ela.

Outros segredos: trocar `SESSION_SECRET` derruba todas as sessões e invalida todos os links de consulta e de lista de espera já enviados (os pacientes passam a usar o consultório para remarcar); trocar `RATE_LIMIT_SECRET` só zera os contadores de limite.

## 4. Usuários

Ligar o 2FA (M0), criar os usuários reais (médica e secretária) com 2FA obrigatório. Os usuários fictícios da demonstração não existem num banco novo (com `DEMO_MODE=false` o seed se recusa a rodar e o login os recusa), e se aparecerem no banco o app e o worker recusam subir.

## 5. Cadastros

Tipos de consulta, horários, endereço do consultório, textos aprovados (FAQ, urgência, política de privacidade, consentimento) e importação da agenda real por CSV (`docs/csv-import.md`). Endereço e texto de consentimento ficam na tabela `settings`, editáveis pela médica numa tela (ainda a construir). **Fora da demonstração, o agendamento online fica fechado até existir um texto de consentimento aprovado pela médica** (só existe o texto fictício da demonstração; nenhum paciente real pode aceitá-lo).

**O atendimento automático do WhatsApp começa desligado** (sem configuração salva, toda mensagem vai para a equipe): a médica cadastra as perguntas frequentes, as palavras e o texto de urgência e as palavras que vão direto para uma pessoa em Configurações → Atendimento automático, e só então o liga. As perguntas e textos fictícios da demonstração não vêm junto (banco novo). **Ordem obrigatória:**

1. Subir primeiro com um provedor de mensagens que não seja WhatsApp (por exemplo `email`).
2. A médica salva as palavras e o texto de urgência (e os outros textos).
3. Conferir no painel que a urgência responde e alerta, e que o aviso amarelo do painel sumiu.
4. Só então trocar `MESSAGING_PROVIDER` para `whatsapp-cloud` ou `whatsapp-manual-link`.

Com WhatsApp, o app e o worker **recusam subir** se as palavras ou o texto de urgência faltarem, ou se a configuração salva estiver inválida; isso é conferido no banco a cada início, e uma configuração inválida nunca volta ao padrão em silêncio.

### Migração 0005 em bancos que já têm dados

Num banco novo (o caso da produção), as migrações rodam do zero sem conferência. Só um banco que já tinha dados de antes da migração `0005_waitlist_active_entry_unique` (por exemplo um banco de testes antigo) precisa de conferência antes: ela cria um índice único que permite no máximo **uma entrada ativa por paciente e tipo de consulta** na lista de espera, e falha se já houver duplicadas. Antes de migrar um banco assim:

```sql
-- Entradas ativas repetidas (esperando ou com oferta) do mesmo paciente e tipo.
SELECT patient_id, service_type_id, count(*) AS ativas
FROM waitlist_entries
WHERE status IN ('waiting', 'offered')
GROUP BY patient_id, service_type_id
HAVING count(*) > 1;
```

Se aparecer alguma linha, decidir com a equipe qual entrada fica (normalmente a mais antiga, que guarda o lugar na fila) e marcar as outras como retiradas, registrando quem fez e por quê:

```sql
UPDATE waitlist_entries e SET status = 'removed'
WHERE e.status IN ('waiting', 'offered')
  AND EXISTS (
    SELECT 1 FROM waitlist_entries o
    WHERE o.patient_id = e.patient_id AND o.service_type_id = e.service_type_id
      AND o.status IN ('waiting', 'offered')
      AND (o.created_at, o.id) < (e.created_at, e.id)
  );
```

Uma entrada com oferta pendente (`offered`) tem uma linha em `waitlist_offers`: conferir antes se essa oferta deve ser respondida ou deixada vencer.

## 6. Backup

Diário, criptografado, fora do servidor, com teste de restauração documentado (M6). Esboço:

- Backup: `docker compose -f docker-compose.prod.yml exec -T db pg_dump -U secretaria -Fc secretaria | gpg --symmetric --cipher-algo AES256 -o backup-$(date +%F).dump.gpg`, enviado para um armazenamento de outra empresa, com retenção definida pela médica.
- `ENCRYPTION_KEY` **não está no banco**: guardar a chave (e as antigas, ver passo 3) num cofre separado do backup, senão o CPF não pode ser lido depois de restaurar.
- Restauração de teste, todo mês, num banco à parte: `gpg -d backup.dump.gpg | pg_restore --clean --if-exists -d <banco_de_teste>`, e conferir contagens e uma consulta conhecida.

## 7. WhatsApp

Construir o adaptador real da Cloud API (M4) e fazê-lo passar o contrato de `src/modules/messaging/whatsapp-cloud/contract.testkit.ts`; ligar o webhook (assinatura validada, eventos repetidos sem efeito duplo) ao mesmo `receiveMessage` que o simulador usa. Requisitos do M4:

- **A mensagem recebida é processada como job** (`scheduled_jobs`, gravado ao receber o webhook, com novas tentativas): a busca de urgência, a resposta de urgência e a abertura do repasse rodam dentro do savepoint, e se o job falhar de vez, um `logger.error` de urgência avisa (hoje, se a gravação do repasse de urgência falhar, a transação inteira é desfeita e a mensagem se perde).
- As respostas do robô e da equipe (hoje só gravadas) são enviadas **por outbox, gravado na mesma transação da mensagem** (um reenvio do webhook não perde nem duplica a resposta) e registradas no `message_log`.
- Áudio, imagem e outros tipos recebem a resposta de que o canal aceita só texto e vão para uma pessoa, nunca são ignorados.
- Cada urgência avisa a médica e a secretária por WhatsApp ou e-mail, além do painel.
- No texto guardado da conversa, só "link enviado", nunca o link com o token.

Roteiro de testes com o número de teste da Meta (até 5 destinatários, `MESSAGING_ALLOWLIST_ENABLED=true`) antes de trocar para o número de produção.

## 8. Acordo

Assinar o acordo de manutenção, responsabilidade e LGPD com a médica antes de entrar o primeiro paciente real.

## 9. Vitrine

Manter a demonstração no ar com outro endereço e dados fictícios (`docs/DEPLOY-VERCEL.md`), sem nenhuma variável, conta ou chave da produção.

## Service worker (PWA): atualizar ou tirar do ar

O service worker (`public/sw.js`) só guarda em cache `/_next/static/` e `/icons/`; páginas, API, painel e links de consulta vão sempre à rede. Ele é atualizado sozinho: `/sw.js` vai com `Cache-Control: no-cache`, o navegador confere se mudou a cada navegação, e a versão nova assume na hora (`skipWaiting` e `clients.claim`) e apaga os caches de nomes antigos.

Para **tirar do ar** (por exemplo, se um cache causar problema), em um único deploy:

1. Tirar o registro: remover `<ServiceWorkerRegistration />` de `src/app/layout.tsx`, para nenhum navegador registrar de novo.
2. Trocar o conteúdo de `public/sw.js` por um que limpa os caches e se desregistra:

   ```js
   // Desliga o service worker: apaga os caches dele, se desregistra e recarrega as abas abertas.
   self.addEventListener('install', () => self.skipWaiting());
   self.addEventListener('activate', (event) => {
     event.waitUntil(
       (async () => {
         for (const key of await caches.keys()) await caches.delete(key);
         await self.registration.unregister();
         for (const client of await self.clients.matchAll({ type: 'window' })) {
           client.navigate(client.url);
         }
       })(),
     );
   });
   ```

3. Atualizar os testes do service worker (`src/app/service-worker.test.ts` e o e2e de PWA) para o novo comportamento.
4. **Manter esse `sw.js` publicado por vários meses.** Se `/sw.js` passar a responder 404, o navegador mantém o service worker antigo instalado: só o arquivo novo o desliga, na próxima visita de cada pessoa.

Sem isso, cada pessoa ainda pode tirar o app sozinha: desinstalar o app do celular, ou, no navegador, limpar os dados do site.

## Pendências antes do primeiro paciente real

Itens em aberto na seção 14 do `CLAUDE.md`:

- **Lista de palavras de urgência aprovada pela médica:** nenhuma lista cobre toda urgência. Levar a ela uma lista sugerida de expressões curtas (por exemplo "peito doendo", "sem ar", "não acorda", "não quero mais viver", "tomei todos os remédios"), com os falsos positivos conhecidos da lista de exemplo ("Maria do Socorro", "pesquisa de sangue oculto nas fezes", que chamam uma pessoa como urgência) e a forma exata entre aspas (`"não acorda"`), para ela aprovar a lista final. Depois, **revisão com ela a cada 3 meses e depois de qualquer alarme falso frequente**.
- **Guarda do texto das conversas (LGPD):** o texto das mensagens de WhatsApp fica em `conversation_messages` para a equipe responder. Por quanto tempo guardar é decisão da médica (e de quem a orienta em LGPD): prazo curto e fixo, apagamento diário, prazo editável. Até lá nada é apagado automaticamente.
- **Resposta de "fora do horário":** com texto aprovado pela médica, para o paciente não ficar sem resposta enquanto ninguém da equipe vê a conversa; e um novo aviso quando uma conversa espera uma pessoa há muito tempo.
- **Direitos do titular:** exportar e anonimizar/apagar os dados de um paciente, e marcar para revisão pacientes sem consulta há muito tempo (prazo decidido pela médica e pelo contador).
- **Política de cobrança e de faltas:** decisão da médica. Hoje o link só bloqueia, sem cobrar.
- **Endereço e consentimento em `settings`:** com tela de edição para a médica (ver passo 5).
- **Revogação de link (`token_version`):** remarcar e cancelar invalidam o link antigo. Até lá, o link antigo continua valendo depois de remarcar.
- **Confirmação do telefone por código** e **limite total diário de agendamentos online**, contra quem tenta encher a agenda com números inventados; resolve também o consentimento registrado sem prova de titularidade.
- **Logs com o token do link:** ver passo 2.
- **Tela de auditoria** (inclusive das leituras pelo link): obrigatória em produção.
- **Dono da conversa:** avisar na tela quando outra pessoa da equipe vai responder uma conversa assumida por alguém.
- **Limite por telefone em janela fixa:** aceito e documentado (perto da virada da janela, um telefone pode fazer até o dobro); não bloqueia a produção.
- **Requisitos do M4** (passo 7): mensagem recebida como job, respostas por outbox, áudio e imagem repassados para uma pessoa, aviso de urgência por WhatsApp ou e-mail, e só "link enviado" no texto guardado.

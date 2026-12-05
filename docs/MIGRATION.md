# Migração da demonstração para produção

Roteiro para levar o sistema da demonstração (dados fictícios, Vercel + Neon) para a produção da médica. Fonte: seção 16 do `CLAUDE.md`; os dois mudam juntos. A versão completa, com variáveis e comandos, chega no marco D5.

1. **Contas no nome da médica:** domínio, servidor VPS no Brasil, e-mail, conta do WhatsApp (e Google, se ligado).
2. **Servidor:** subir com `docker-compose.prod.yml`, com HTTPS (Caddy) e banco PostgreSQL novo; rodar as migrações. **Não copiar dados da demonstração.** O IP do cliente (limites de login e de requisições) vem de `X-Forwarded-For`: só o proxy (Caddy) pode falar com o app, a porta do app não fica exposta, e o proxy é o único confiável para esse cabeçalho. O `Caddyfile` não liga log de acesso; se ele for ligado, os logs passam a guardar o token dos links (`/consulta/<token>`): definir a retenção e mascarar esse caminho antes.
3. **Variáveis de produção:** `DEMO_MODE=false`, `JOBS_DRIVER=worker` (o serviço `worker` do `docker-compose.prod.yml` roda lembretes, avisos, lista de espera e limpeza a cada minuto), provedores reais, chaves novas e fortes. `MESSAGING_ALLOWLIST_ENABLED` fica `true` (só `DEV_ALLOWED_RECIPIENTS` recebe) durante os testes com o número de teste da Meta; só vira `false` depois do roteiro de testes do passo 7, para os pacientes reais receberem. Os dados da demonstração ficam para trás, inclusive o relógio simulado (`settings.demo_clock`), que fora da demonstração nunca é lido.
4. **Usuários:** ligar o 2FA, criar os usuários reais (médica e secretária) e apagar os usuários fictícios.
5. **Cadastros:** tipos de consulta, horários, endereço do consultório, textos aprovados (FAQ, urgência, política de privacidade, consentimento) e importação da agenda real por CSV. Endereço e texto de consentimento ficam na tabela `settings`, editáveis pela médica numa tela (ainda a construir). **Fora da demonstração, o agendamento online fica fechado até existir um texto de consentimento aprovado pela médica** (só existe o texto fictício da demonstração; nenhum paciente real pode aceitá-lo). **O atendimento automático do WhatsApp começa desligado** (sem configuração salva, toda mensagem vai para a equipe): a médica cadastra as perguntas frequentes, as palavras e o texto de urgência e as palavras que vão direto para uma pessoa em Configurações → Atendimento automático, e só então o liga. As perguntas e textos fictícios da demonstração não vêm junto (banco novo). **Ordem obrigatória:** (a) subir primeiro com um provedor de mensagens que não seja WhatsApp (por exemplo `email`); (b) a médica salva as palavras e o texto de urgência (e os outros textos); (c) conferir no simulador de testes ou no painel que a urgência responde e alerta, e que o aviso amarelo do painel sumiu; (d) só então trocar `MESSAGING_PROVIDER` para `whatsapp-cloud` ou `whatsapp-manual-link`. Com WhatsApp, o app e o worker **recusam subir** se as palavras ou o texto de urgência faltarem, ou se a configuração salva estiver inválida; isso é conferido no banco a cada início, e uma configuração inválida nunca volta ao padrão em silêncio.
6. **Backup:** diário, fora do servidor, com teste de restauração.
7. **WhatsApp:** construir o adaptador real da Cloud API (M4) e fazê-lo passar o contrato de `src/modules/messaging/whatsapp-cloud/contract.testkit.ts`; ligar o webhook (assinatura validada, eventos repetidos sem efeito duplo) ao mesmo `receiveMessage` que o simulador usa; enviar por ele as respostas do robô e da equipe (hoje só gravadas) e registrá-las no `message_log`. Roteiro de testes com o número de teste da Meta antes de trocar para o número de produção.
8. **Acordo:** assinar o acordo de manutenção e LGPD com a médica antes de entrar o primeiro paciente real.
9. **Vitrine:** manter a demonstração no ar com outro endereço e dados fictícios.

## Pendências antes da produção

Itens em aberto na seção 14 do `CLAUDE.md` que precisam estar resolvidos antes do primeiro paciente real:

- **Política de cobrança e de faltas:** decisão da médica (taxa por cancelar ou remarcar fora do prazo, tratamento de faltas). Hoje o link só bloqueia, sem cobrar.
- **Endereço e consentimento em `settings`:** com tela de edição para a médica (ver passo 5).
- **Revogação de link (`token_version`):** versão de token por consulta, incluída no link; remarcar e cancelar aumentam a versão. Até lá, o link antigo continua valendo depois de remarcar.
- **Confirmação do telefone por código:** consulta marcada online só fica firme depois de confirmada por um código enviado ao telefone; sem confirmação no prazo, o horário é liberado. Sem isso, a agenda pública pode ser ocupada com números inventados.
- **Limite total diário de agendamentos online:** configurável pela médica, com alerta para ela quando for atingido.
- **Consentimento sem prova de titularidade (LGPD):** quem souber nome e telefone de um paciente pode agendar e gerar um registro de consentimento em nome dele. A confirmação por código resolve; até lá, decisão da médica sobre como tratar esse registro.
- **Logs com o token do link:** ver passo 2 (retenção dos logs do proxy e máscara de `/consulta/*`).
- **Limite por telefone em janela fixa:** aceito e documentado (perto da virada da janela, um telefone pode fazer até o dobro); não bloqueia a produção.
- **Tela de auditoria das leituras pelo link:** extra no D5, obrigatória em produção.
- **Guarda do texto das conversas (LGPD):** o texto das mensagens de WhatsApp fica em `conversation_messages` para a equipe responder. Por quanto tempo guardar é decisão da médica (e de quem a orienta em LGPD); até lá nada é apagado automaticamente.
- **Aviso da urgência fora do painel:** hoje a urgência aparece no painel (faixa vermelha em todas as telas). Avisar a médica também por WhatsApp ou e-mail entra com os provedores reais (M3/M4).
- **No D5:** política de conteúdo (CSP), testes de acessibilidade (axe) e e2e do seletor de dia nas páginas públicas.

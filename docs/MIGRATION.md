# Migração da demonstração para produção

Roteiro para levar o sistema da demonstração (dados fictícios, Vercel + Neon) para a produção da médica. Fonte: seção 16 do `CLAUDE.md`; os dois mudam juntos. A versão completa, com variáveis e comandos, chega no marco D5.

1. **Contas no nome da médica:** domínio, servidor VPS no Brasil, e-mail, conta do WhatsApp (e Google, se ligado).
2. **Servidor:** subir com `docker-compose.prod.yml`, com HTTPS (Caddy) e banco PostgreSQL novo; rodar as migrações. **Não copiar dados da demonstração.** O IP do cliente (limites de login e de requisições) vem de `X-Forwarded-For`: só o proxy (Caddy) pode falar com o app, a porta do app não fica exposta, e o proxy é o único confiável para esse cabeçalho.
3. **Variáveis de produção:** `DEMO_MODE=false`, `JOBS_DRIVER=worker`, provedores reais, chaves novas e fortes.
4. **Usuários:** ligar o 2FA, criar os usuários reais (médica e secretária) e apagar os usuários fictícios.
5. **Cadastros:** tipos de consulta, horários, textos aprovados (FAQ, urgência, política de privacidade, consentimento) e importação da agenda real por CSV. **Fora da demonstração, o agendamento online fica fechado até existir um texto de consentimento aprovado pela médica** (só existe o texto fictício da demonstração; nenhum paciente real pode aceitá-lo).
6. **Backup:** diário, fora do servidor, com teste de restauração.
7. **WhatsApp:** roteiro de testes com o número de teste da Meta antes de trocar para o número de produção.
8. **Acordo:** assinar o acordo de manutenção e LGPD com a médica antes de entrar o primeiro paciente real.
9. **Vitrine:** manter a demonstração no ar com outro endereço e dados fictícios.

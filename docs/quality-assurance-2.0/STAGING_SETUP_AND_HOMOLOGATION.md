# NEO MEI — Guia de Staging Isolado (`neo-mei-staging`) e Roteiro de Homologação Antigravity (QA 2.0.3)

> **Regra de Ouro**: O ambiente de produção (`vyqwkhrarxpkzggzlorq.supabase.co`, branch `main` e `https://neo-mei.pages.dev`) **NÃO deve ser tocado** durante a homologação QA 2.0.3. Toda validação real em PostgreSQL/Supabase e navegador deve ocorrer exclusivamente no projeto gratuito isolado `neo-mei-staging`.

---

## Parte 1 — Configuração do Projeto Gratuito `neo-mei-staging` no Supabase

### 1.1 Criação do Projeto Supabase (Plano Gratuito)
1. Acesse [https://supabase.com/dashboard](https://supabase.com/dashboard) e clique em **New project**.
2. Preencha:
   - **Name**: `neo-mei-staging`
   - **Database Password**: gere uma senha forte exclusiva de staging (nunca reutilize a senha de produção).
   - **Region**: South America (São Paulo) — mesma região da produção.
   - **Plan**: Free ($0/mês).
3. Aguarde o provisionamento e anote em local seguro (sem versionar no Git):
   - `STAGING_SUPABASE_URL` (ex.: `https://<ref-staging>.supabase.co`)
   - `STAGING_SUPABASE_ANON_KEY` (chave Publishable / anon do projeto `neo-mei-staging`)
   - `STAGING_SUPABASE_SERVICE_ROLE_KEY` (apenas para bootstrap de usuários fictícios de staging e execução do script de testes concorrentes — **NUNCA** colocar em `VITE_*` ou frontend).

### 1.2 Instalação das Migrações `001` e `002` (em ordem exata)
1. No painel do `neo-mei-staging`, abra **SQL Editor**.
2. Cole e execute integralmente `supabase/migrations/001_neo_mei_initial_schema.sql`.
   - Confirme que concluiu com sucesso (`Success. No rows returned`) e que todas as 17 tabelas iniciais existem com RLS ativo.
3. Cole e execute integralmente `supabase/migrations/002_qa2_phase1_security_integrity.sql`.
   - Confirme que concluiu sem erros (`BEGIN ... COMMIT` + `notify pgrst, 'reload schema';`) e que `public.platform_settings` foi criada (18 tabelas com RLS).
4. Verifique em **Settings -> Data API** que o schema `public` está exposto e a concessão automática de privilégios permanece desabilitada (a `001` e a `002` aplicam `GRANT` explícito mínimo).

### 1.3 Configuração de Autenticação (Google OAuth / E-mail) no Staging
1. Em **Authentication -> URL Configuration**:
   - **Site URL**: URL da prévia de staging (ex.: `http://localhost:3000` para testes locais ou a URL de preview de branch do Cloudflare Pages, ex.: `https://qa-2-0-3.neo-mei.pages.dev`).
   - **Redirect URLs**: adicione todas as URLs de callback usadas pelo staging (ex.: `http://localhost:3000/**` e/ou `https://*.neo-mei.pages.dev/**`).
2. Para testes automatizados HTTP/concorrência (`002_staging_concurrency_and_http_tests.mjs`), mantenha **Email/Password** habilitado em **Authentication -> Providers -> Email** (com *Confirm email* desabilitado no staging ou criação via `service_role` admin API).
3. Para testes com **Google OAuth** no navegador (Antigravity):
   - Habilite o provedor **Google** no `neo-mei-staging` e cadastre a URI de callback `https://<ref-staging>.supabase.co/auth/v1/callback` no Google Cloud Console (preferencialmente em um OAuth Client separado para staging).

### 1.4 Criação dos 3 Usuários Fictícios Exclusivos de Staging
Crie **exclusivamente no `neo-mei-staging`** (via **Authentication -> Users -> Add user** com *Auto Confirm User* marcado, ou via API `service_role` do staging):

| Papel | E-mail fictício (Staging) | Finalidade |
|---|---|---|
| `cliente_a` | `cliente.a.staging@neomei.test` | Cliente MEI titular da Empresa A (fluxo completo financeiro, estoque, CSV, estorno) |
| `cliente_b` | `cliente.b.staging@neomei.test` | Segundo cliente independente para validação de isolamento cross-tenant |
| `master` | `master.staging@neomei.test` | Administrador MASTER para testar suporte institucional, status de empresa e suspensão/reativação |

Depois de criar o usuário `master.staging@neomei.test`, copie o UUID dele em **Authentication -> Users** e promova-o a MASTER **exclusivamente no SQL Editor do `neo-mei-staging`**:

```sql
select public.rpc_set_platform_master_status(
  '<UUID-DO-MASTER-STAGING>'::uuid,
  true,
  'Administrador MASTER exclusivo de homologacao neo-mei-staging'
);
```

### 1.5 Variáveis de Ambiente do Frontend apontando para o Staging
Para rodar o frontend localmente contra o `neo-mei-staging` (sem tocar no `.env.local` de produção nem commitar segredos):
```dotenv
# Exemplo em ambiente local temporário ou Preview Environment de branch dedicada (NUNCA na branch main)
VITE_SUPABASE_URL=https://<ref-staging>.supabase.co
VITE_SUPABASE_ANON_KEY=<publishable-key-do-staging>
```

---

## Parte 2 — Execução dos Testes Reais de Banco, Concorrência e Rollback no Staging

### 2.1 Verificação Pós-Instalação SQL (`002_phase1_post_install_checks.sql`)
1. Abra o **SQL Editor** do `neo-mei-staging`.
2. Cole e execute integralmente `supabase/verification/002_phase1_post_install_checks.sql`.
3. **Critério de aprovação**:
   - Emite `OK 1.1` até `OK 1.8` (estrutura, RLS, validação individual das funções `SECURITY DEFINER` com `proconfig` contendo `'search_path=""'`, reconhecimento estrito de `public.rls_auto_enable()` como `event_trigger` de 0 argumentos com `search_path=pg_catalog`, `anon` isolado, privilégios positivos e negativos, assinaturas de RPCs e funções internas revogadas).
   - Emite `OK T1` até `OK T7` (onboarding, idempotência, SHA-256 completo, reconciliação, estoque atômico completo, proteção de colunas + UPSERT, isolamento cross-tenant com `v_user_b`, sincronização de e-mail e RPCs MASTER com `rpc_master_update_user_status`).
   - Encerra com `SUCESSO TOTAL (002 / QA 2.0.3)` e `ROLLBACK` automático (zero resíduos).

### 2.2 Testes Reais de Integração HTTP e Concorrência Paralela
No seu terminal local (com Node.js >= 22), execute o script dedicado apontando exclusivamente para `neo-mei-staging`:

```bash
STAGING_SUPABASE_URL="https://<ref-staging>.supabase.co" \
STAGING_SUPABASE_ANON_KEY="<publishable-key-staging>" \
STAGING_SUPABASE_SERVICE_ROLE_KEY="<service-role-key-staging>" \
node supabase/verification/002_staging_concurrency_and_http_tests.mjs
```

> **Trava de segurança embutida**: o script recusa-se imediatamente a executar se a URL contiver `vyqwkhrarxpkzggzlorq.supabase.co` (produção).

O script executa e valida sobre PostgreSQL/PostgREST real:
1. **Concorrência real em `customers.total_billed_cents` (DEFECT-03)**: 10 requisições paralelas (`Promise.all`) criando receitas vinculadas ao mesmo cliente -> valida soma exata sem *lost update* e sem *deadlock*.
2. **Contenção concorrente real de estoque (DEFECT-06)**: produto com `stock_quantity = 5` recebe duas vendas paralelas de `4` unidades -> valida que **exatamente 1 é aceita e 1 é rejeitada com erro `22023`**, deixando estoque final = `1` (nunca negativo, nunca clampado para 0).
3. **Ciclo de vida completo de estoque via HTTP (DEFECT-06)**: criação -> edição qtd + -> edição qtd - -> troca de produto A↔B -> mudança receita->despesa -> cancelamento (+ replay) -> exclusão (+ replay).
4. **Idempotência concorrente via HTTP**: requisições paralelas com a mesma `p_idempotency_key` em `create_transaction`, `record_settlement`, `reverse_settlement`, `cancel_transaction` e `delete_transaction`.
5. **Reconciliação `rpc_check_idempotency_status` (DEFECT-07)** + **isolamento cross-tenant (DEFECT-04)** entre `cliente_a` e `cliente_b` via PostgREST + RPCs.
6. **PostgREST UPSERT** em `company_fiscal_references_by_year` e `irpf_year_records` + bloqueio de colunas protegidas.
7. **Fluxo MASTER completo (DEFECT-02 / BUG-003)**: `rpc_master_update_platform_support_settings`, `rpc_master_update_company_status`, suspensão e reativação via `rpc_master_update_user_status`.

### 2.3 Teste Obrigatório do Script de Rollback (`002_rollback.sql`) no Staging
Antes de aprovar para produção, valide o ciclo completo de rollback no `neo-mei-staging`:
1. Com a `002` instalada e registros financeiros reais presentes no staging, anote a contagem de linhas de `companies`, `transactions`, `transaction_settlements`, `customers`, `catalog_items` e `audit_logs`.
2. Execute integralmente `supabase/rollbacks/002_rollback.sql` no SQL Editor (mantido propositalmente fora de `supabase/migrations/` para não ser executado automaticamente pelo Supabase CLI).
3. Confirme:
   - Zero erros na execução.
   - Contagem idêntica de todas as tabelas de negócio (zero perda de dados).
   - Nenhum dos 8 triggers da `002` permanece anexado.
   - `rpc_delete_transaction(uuid, uuid)` (2 argumentos) restaurada e funcional.
4. Reaplique `supabase/migrations/002_qa2_phase1_security_integrity.sql` e reexecute `supabase/verification/002_phase1_post_install_checks.sql` confirmando idempotência da reaplicação (`SUCESSO TOTAL`).

### 2.4 Procedimento Seguro de Reset do Ambiente de Staging (EXCLUSIVO STAGING)
Se desejar limpar os dados fictícios de teste do `neo-mei-staging` entre rodadas (NUNCA executar em produção):
1. Verifique duas vezes que está conectado ao projeto **`neo-mei-staging`** (e nunca à produção).
2. Exclua os usuários fictícios pelo painel **Authentication -> Users** (ou reexecute o script de testes, que cria e limpa automaticamente seus próprios usuários efêmeros `staging-qa203-*@neomei.test` ao final).
3. Caso precise zerar o schema do staging completamente: execute `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` somente no `neo-mei-staging` e reinstale `001` + `002`.

---

## Parte 3 — Roteiro de Homologação de Navegador para o Antigravity (Staging)

Execute todos os cenários abaixo em navegador real apontando para a URL de staging (nunca produção), validando console (0 erros não tratados), Network (status HTTP e payloads) e banco:

### Cenário A — Autenticação e Onboarding Idempotente (`cliente_a`)
1. Autentique como `cliente_a` no ambiente de staging.
2. No onboarding, preencha os dados da empresa fictícia (`Studio Staging QA`) com saldo inicial `R$ 10.000,00` e clique rapidamente **3 vezes seguidas** no botão salvar.
3. **Esperado**: apenas **1** empresa criada; mesma `p_idempotency_key` ou bloqueio de duplo clique na UI; saldo inicial auditado em `opening_balance_audits`.

### Cenário B — Estorno Financeiro com Data Válida e Idempotência (DEFECT-01)
1. Em **Lançamentos**, crie uma despesa pendente de `R$ 400,00`.
2. Registre a baixa total (`R$ 400,00`) e abra os detalhes/histórico de baixas.
3. Acione **Estornar** informando justificativa `"Estorno homologacao staging"`.
4. Inspecione a aba **Network** na chamada `rpc_reverse_transaction_settlement`:
   - `p_reversal_date` deve ser uma data ISO válida (`YYYY-MM-DD`, ex.: data de hoje) — **NUNCA** um prefixo como `"tx-reverse"`.
   - `p_idempotency_key` deve conter uma chave estável `tx-reverse-...` (não nula).
5. **Esperado**: resposta HTTP `200`, registro de estorno criado, lançamento volta para `pendente`/`atrasado` e saldo em caixa recomposto em `+R$ 400,00`.

### Cenário C — Ciclo Completo de Estoque Atômico e Bloqueio de Estoque Insuficiente (DEFECT-06)
1. Em **Produtos e Serviços**, cadastre:
   - `Produto Controlado Staging` (`type = produto`, `track_stock = true`, `stock_quantity = 5`, preço `R$ 100,00`).
   - `Produto Secundario Staging` (`type = produto`, `track_stock = true`, `stock_quantity = 8`, preço `R$ 50,00`).
   - `Servico Staging` (`type = servico`, sem controle de estoque).
2. Tente lançar uma receita de venda com **6 unidades** de `Produto Controlado Staging`.
   - **Esperado**: bloqueado com mensagem clara de estoque insuficiente; lançamento **não** criado; estoque permanece **5**.
3. Lance uma receita válida de **3 unidades** de `Produto Controlado Staging` (clique duplo rápido).
   - **Esperado**: apenas **1** lançamento criado; estoque cai exatamente de **5 para 2** (nunca para -1 nem 0).
4. Edite o lançamento alterando quantidade de **3 para 4** -> estoque cai para **1**.
5. Edite novamente tentando alterar para **10** -> bloqueado com erro claro; estoque permanece **1**.
6. Edite reduzindo quantidade de **4 para 2** -> estoque sobe para **3**.
7. Edite trocando o produto para `Produto Secundario Staging` (qtd **2**) -> `Produto Controlado Staging` volta para **5** e `Produto Secundario Staging` cai para **6**.
8. Cancele o lançamento -> `Produto Secundario Staging` volta para **8**.
9. Crie nova venda pendente de **2 unidades** de `Produto Controlado Staging` (estoque -> **3**) e **exclua** o lançamento -> estoque volta para **5**.
10. Lance venda de **10 unidades** de `Servico Staging` -> permitido sem erro e sem afetar estoque.

### Cenário D — Perda de Resposta após Gravação e Reconciliação > 5 Minutos (DEFECT-07)
1. No DevTools (aba **Network**), simule queda/bloqueio de resposta ou recarregue a página imediatamente após enviar um lançamento em **Lançamentos** (ou aguarde > 5 minutos após falha de rede simulada onde o servidor concluiu a gravação).
2. Reabra o formulário com os **mesmos dados** e clique em salvar novamente.
3. **Esperado**: o frontend chama `rpc_check_idempotency_status` ou reutiliza exatamente a mesma `idempotencyKey` (sem gerar nova chave após 5 min), reconcilia o estado com o servidor e **NÃO cria lançamento duplicado**.
4. Após confirmação de sucesso, submeta uma **segunda operação legítima idêntica** -> deve gerar nova chave e criar o 2º lançamento normalmente.

### Cenário E — Isolamento Cross-Tenant (`cliente_a` vs `cliente_b`) (DEFECT-04)
1. Autentique como `cliente_b` em sessão anônima separada e crie a `Empresa B Staging`.
2. Valide que nenhuma empresa, cliente, produto, lançamento ou log de auditoria de `cliente_a` aparece na interface nem nas respostas da API.
3. Via console/fetch autenticado com o token de `cliente_b`, tente chamar `rpc_check_idempotency_status` com uma chave conhecida de `cliente_a` e `rpc_delete_transaction` com um `transaction_id` de `cliente_a`.
4. **Esperado**: `rpc_check_idempotency_status` retorna `{ found: false, status: "not_found" }` e `rpc_delete_transaction` retorna `42501` (permissão insuficiente).

### Cenário F — Suporte Institucional e Gestão MASTER (BUG-003 / DEFECT-02)
1. Como `cliente_a`, acesse **Configurações -> Preferências** e confirme que **não existe** edição de suporte institucional; altere o período padrão e salve com sucesso.
2. Como `master`, acesse o **Painel MASTER**, atualize o canal institucional de suporte (e-mail, WhatsApp, URL `https://...`, horário) e confirme que uma URL `javascript:alert(1)` é rejeitada.
3. Como `master`, suspenda `cliente_b` (`rpc_master_update_user_status`), confirme que `cliente_b` perde imediatamente acesso (inclusive leitura de `platform_settings`), e em seguida reative `cliente_b`.

### Cenário G — Exportação CSV Financeira Segura e Numérica no Excel/LibreOffice (DEFECT-09)
1. Crie uma despesa que gere **resultado líquido negativo** em um período ou categoria.
2. Exporte CSV em **Relatórios** (DRE, Fluxo de Caixa, Receitas x Despesas, Contas a Receber/Pagar), **Fiscal** (DASN e IRPF) e **Configurações**.
3. Abra os arquivos `.csv` em editor de texto e no **Excel PT-BR / LibreOffice Calc**:
   - **Esperado**: valores monetários negativos aparecem como números puros (ex.: `-150,00`, sem prefixo `'`, permitindo `=SOMA(...)` imediata).
   - Crie um lançamento com descrição `=1+1`, `+CMD|' /C calc'!A0` e `@SUM(1,2)` e exporte CSV -> **Esperado**: todas as células maliciosas recebem prefixo `'` (zero execução de fórmula).
   - Confira que a interface web e os relatórios em PDF continuam exibindo `R$ ...` normalmente (identidade visual intacta).

### Cenário H — Regressão Financeira Obrigatória (9 Etapas)
1. Reexecute o cenário financeiro completo de 9 etapas (saldo inicial, receita imediata, despesa imediata, receita pendente, despesa pendente, baixa parcial, bloqueio de excesso, quitação, pagamento e estorno) e confirme que **Saldo em caixa**, **Faturamento anual**, **Contas a receber** e **Contas a pagar** fecham exatamente ao centavo.

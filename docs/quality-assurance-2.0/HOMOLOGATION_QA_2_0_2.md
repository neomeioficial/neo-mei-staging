# NEO MEI — Relatório de Homologação Técnica Independente (QA 2.0.2)

- **Produto**: NEO MEI (NeoDigital)
- **Escopo Auditado**: Revisão complementar QA 2.0.1 da Etapa 1 — `supabase/migrations/001_neo_mei_initial_schema.sql` (baseline histórico), `supabase/migrations/002_qa2_phase1_security_integrity.sql`, `supabase/verification/002_phase1_post_install_checks.sql`, frontend atualizado (`src/`), repositórios (`SupabaseRepository`, `DemoStorageRepository`), exportação CSV (`exportService.ts`), documentação (`DATABASE_MIGRATIONS.md`) e suíte de 36 testes.
- **Modo de Execução**: Auditoria independente somente leitura sobre código funcional e SQL (zero alterações no código da aplicação, zero alterações nas migrações, zero acesso ao banco de produção ou Cloudflare).
- **Parecer Final**: **NÃO APTO** (até a correção dos defeitos P0/P1/P2 identificados e a execução completa dos testes bloqueados em ambiente PostgreSQL/Supabase isolado).

---

## 1. Resumo Executivo

A auditoria independente confirmou avanços reais na Etapa 1 / QA 2.0.1 (ex.: remoção de `pg_catalog.current_user`, fixação de `SET search_path = ''`, isolamento de `public.platform_settings`, sanitização de CSV contra fórmulas perigosas, proteção de colunas via `GRANT` + triggers e suporte a `PostgREST UPSERT`).

Entretanto, a verificação independente — sem confiar nos relatos prévios — revelou **9 problemas concretos (1 P0 crítico de quebra em produção, 3 P1 bloqueadores de integridade/verificação, 4 P2 relevantes e 1 P3 de compatibilidade)**, além de **bloqueio estrutural no ambiente local** (ausência de PostgreSQL, Docker e Supabase CLI), impedindo a validação de integração real em banco isolado.

Os três bloqueadores mais graves encontrados são:
1. **DEFECT-01 (P0)**: Na tela de lançamentos (`TransactionsLedgerPage.tsx:1743-1748`), o estorno de baixa passa `idempotencyKey` no **4º parâmetro (`reversalDate`)** de `reverseTransactionSettlement`, deixando o 5º parâmetro (`idempotencyKey`) como `undefined`. Em produção (PostgreSQL), isso envia `p_reversal_date = 'tx-reverse'` e **quebra 100% dos estornos pela interface** com `SQLSTATE 22007`, além de anular a idempotência da operação.
2. **DEFECT-02 (P1)**: O script `002_phase1_post_install_checks.sql` (linhas 621 e 640) invoca `public.rpc_master_set_user_access_status(...)`, função **inexistente** no schema (o nome real na `001` é `public.rpc_master_update_user_status`). O script de verificação falha garantidamente com `SQLSTATE 42883` ao ser executado em PostgreSQL real.
3. **DEFECT-03 (P1)**: `_recalculate_customer_total_billed()` (`002:493-528`) soma `public.transactions` **antes** de adquirir lock exclusivo (`FOR UPDATE`) na linha de `public.customers`. Sob isolamento padrão `READ COMMITTED` do PostgreSQL, receitas concorrentes para o mesmo cliente sofrem *lost update* e deixam `customers.total_billed_cents` permanentemente dessincronizado.

---

## 2. Problemas Encontrados

### DEFECT-01 — [P0 / Crítico] Inversão de argumentos em estorno quebra 100% dos estornos no PostgreSQL e anula idempotência
- **Arquivos / Linhas**:
  - `src/pages/client/TransactionsLedgerPage.tsx:1743-1748`
  - `src/contexts/AppContext.tsx:1331-1349`
  - `src/services/persistence/SupabaseRepository.ts:950-966`
- **Evidência**:
  - `AppContext.tsx:1331-1338` define `reverseTransactionSettlement(txId, settlementId, reason, reversalDate?, idempotencyKey?)`.
  - `TransactionsLedgerPage.tsx:1743-1748` invoca `reverseTransactionSettlement(reversalPrompt.txId, reversalPrompt.settlementId, reason, idempotencyKey)` (apenas 4 argumentos).
  - `SupabaseRepository.ts:963-964` envia `p_reversal_date: (reversalDate || ...).slice(0, 10)` -> `'tx-reverse'` e gera nova `p_idempotency_key` aleatória a cada retry.
- **Reprodução**:
  - Executada no teste diagnóstico `QA 2.0.2 [DEFECT-01 / P0]` (`src/services/financial/qa202IndependentHomologation.test.ts`). No `DemoStorageRepository`, `reversalEntry.date` gravou literalmente `'tx-reverse'`. Em PostgreSQL real (`p_reversal_date date`), dispara `22007: invalid input syntax for type date: "tx-reverse"`.
- **Solução Recomendada**:
  - Passar `todayIso` (ou `undefined`) como 4º argumento e `idempotencyKey` como 5º argumento em `TransactionsLedgerPage.tsx:1743-1749`, incluindo `reversalDate: todayIso` no fingerprint do `reversalSubmit.submit`.

### DEFECT-02 — [P1 / Bloqueador] Script de verificação `002` chama função SQL inexistente (`rpc_master_set_user_access_status`)
- **Arquivos / Linhas**:
  - `supabase/verification/002_phase1_post_install_checks.sql:621` e `:640`
  - `supabase/migrations/001_neo_mei_initial_schema.sql:2736` e `:3363`
  - `src/services/persistence/SupabaseRepository.ts:1316`
- **Evidência**:
  - A função instalada na migração `001` e chamada pelo frontend é `public.rpc_master_update_user_status(uuid, text, text)`.
  - `002_phase1_post_install_checks.sql` chama `public.rpc_master_set_user_access_status(...)` duas vezes no bloco `T6`.
- **Reprodução**:
  - Confirmado pelo teste `QA 2.0.2 [DEFECT-02 / P1]`. Em qualquer PostgreSQL real, a execução de `T6` aborta com `SQLSTATE 42883: function public.rpc_master_set_user_access_status(uuid, unknown, unknown) does not exist`.
- **Solução Recomendada**:
  - Substituir ambas as chamadas por `public.rpc_master_update_user_status(...)` e validar a reexecução integral do script em PostgreSQL isolado.

### DEFECT-03 — [P1 / Integridade Financeira] Race condition (*lost update*) em `customers.total_billed_cents` sob transações concorrentes
- **Arquivo / Linha**:
  - `supabase/migrations/002_qa2_phase1_security_integrity.sql:493-528`
- **Evidência**:
  - `_recalculate_customer_total_billed` executa `SELECT coalesce(sum(t.amount_cents), 0) INTO v_total_cents FROM public.transactions ...` (linhas 509-516) antes de bloquear a linha do cliente (`UPDATE public.customers ...` só ocorre na linha 520).
- **Reprodução**:
  - Em duas conexões PostgreSQL simultâneas (`READ COMMITTED`) inserindo receitas T1 (R$ 100) e T2 (R$ 200) para o mesmo cliente: ambas calculam `SUM` antes do commit da outra (`10000` e `20000`); T1 grava `10000` e faz commit; T2 adquire o lock no `UPDATE` e sobrescreve `total_billed_cents` com `20000` (perdendo R$ 100 permanentemente). Confirmado estruturalmente por `QA 2.0.2 [DEFECT-03 / P1]`.
- **Solução Recomendada**:
  - Travar a linha do cliente **antes** da agregação (`PERFORM 1 FROM public.customers c WHERE c.company_id = p_company_id AND c.id = p_customer_id FOR UPDATE;`) e, no trigger de `UPDATE` quando `old.customer_id <> new.customer_id`, recalcular em ordem determinística de UUID (`least`/`greatest`) para prevenir deadlocks.

### DEFECT-04 — [P1 / Confiabilidade de Verificação] Falsos positivos com `NULL` inesperado e ausência de teste cross-tenant de 2 contas no script `002`
- **Arquivo / Linha**:
  - `supabase/verification/002_phase1_post_install_checks.sql:218-240, 313, 316, 321, 327, 353, 369, 374, 576, 594, 616`
- **Evidência**:
  - Em PL/pgSQL, `IF x <> 'esperado' THEN RAISE EXCEPTION` avalia `NULL <> 'esperado'` como `NULL` (falso) e **passa silenciosamente** se um campo ou chave JSONB retornar `NULL` (ex.: `(v_tx1 ->> 'stock_adjusted_atomically') <> 'true'`, `(v_del_res1 ->> 'deleted') <> 'true'`, `v_stock_after <> 7`, `v_cust_billed <> 15000`).
  - A Parte 2 cria somente `v_user_a` e `v_user_master`, sem segunda conta cliente (`v_user_b`) para provar isolamento multi-tenant entre duas contas independentes.
  - A Parte 1 (`1.6`) verifica ausência de privilégios indevidos, mas não valida explicitamente a presença dos privilégios positivos mínimos (`SELECT`/`INSERT`/`UPDATE`/`DELETE`) esperados.
- **Reprodução**:
  - Confirmado por `QA 2.0.2 [DEFECT-04 / P1]`.
- **Solução Recomendada**:
  - Trocar todas as asserções `<>` por `IS DISTINCT FROM` + verificações `IS NOT NULL`, adicionar `v_user_b` com testes de bloqueio cross-tenant (tabelas + RPCs) e checagens positivas de privilégios.

### DEFECT-05 — [P2 / Idempotência] Hash SHA-256 de `rpc_create_transaction` omite 3 parâmetros persistidos
- **Arquivo / Linha**:
  - `supabase/migrations/002_qa2_phase1_security_integrity.sql:1053-1075` vs `:1116, 1127, 1152`
- **Evidência**:
  - `p_catalog_item_name`, `p_customer_name` e `p_initial_settlement_notes` são gravados no banco, mas ficam fora do objeto `v_payload` passado a `_payload_sha256`.
  - Nas demais 8 RPCs críticas (`onboarding`, `update_opening_balance`, `update_transaction`, `record_settlement`, `reverse_settlement`, `cancel_transaction`, `delete_transaction`, `create_recurring_transactions`), todos os campos persistidos entram no hash.
- **Solução Recomendada**:
  - Incluir `catalog_item_name`, `customer_name` e `initial_settlement_notes` no `v_payload` de `rpc_create_transaction`.

### DEFECT-06 — [P2 / Estoque] Truncamento silencioso em estoque insuficiente e assimetria em edição, cancelamento e exclusão
- **Arquivos / Linhas**:
  - `supabase/migrations/002_qa2_phase1_security_integrity.sql:1161-1179`
  - `supabase/migrations/001_neo_mei_initial_schema.sql:1770-1925, 2260-2320, 2440-2600`
  - `supabase/migrations/002_qa2_phase1_security_integrity.sql:1220-1314`
  - `src/services/persistence/DemoStorageRepository.ts:505-513, 563-595, 645-699`
- **Evidência**:
  - Estoque insuficiente (`stock = 2`, venda = `5`) é truncado silenciosamente para `0` por `greatest(0, ...)` sem erro, sem aviso e sem registro do déficit de 3 unidades.
  - Editar `quantity`/`catalog_item_id`/`type`, cancelar ou excluir uma receita **nunca ajusta nem recompõe** `catalog_items.stock_quantity`.
- **Reprodução**:
  - Comprovado em tempo de execução por `QA 2.0.2 [DEFECT-06 / P2]`.
- **Solução Recomendada**:
  - Formalizar regra de negócio (bloquear venda acima do estoque ou registrar alerta/saldo negativo auditável) e implementar compensação atômica (`FOR UPDATE`) em `rpc_update_transaction`, `rpc_cancel_transaction` e `rpc_delete_transaction` (espelhando no `DemoStorageRepository`).

### DEFECT-07 — [P2 / Idempotência & Retries] Duplicidade após expiração do TTL de 5 minutos em perda de resposta + falso conflito em retry no modo Demo
- **Arquivos / Linhas**:
  - `src/services/financial/idempotencyController.ts:15, 140-143, 229`
  - `src/pages/client/TransactionsLedgerPage.tsx:483, 487, 503, 508`
  - `src/services/persistence/DemoStorageRepository.ts:496`
- **Evidência**:
  - Se o servidor confirma o commit, a resposta HTTP se perde e o usuário reenvia após 5 minutos, `readPendingKey` apaga a chave expirada e envia uma nova `idempotencyKey`, **duplicando o lançamento no servidor**.
  - Entradas abandonadas após erro não são limpas do `localStorage` exceto quando o mesmo payload é reenviado.
  - Em `TransactionsLedgerPage.tsx`, `initialSettlements` injeta `id: stl-${Date.now()}` e `createdAt: new Date().toISOString()`; no `DemoStorageRepository` (que hasheia `{ companyId, tx }` inteiro), o retry com a mesma chave dispara falso conflito de conteúdo.
- **Reprodução**:
  - Ambos os cenários reproduzidos em `QA 2.0.2 [DEFECT-07 / P2]`.
- **Solução Recomendada**:
  - Aumentar/alinhar a janela de recuperação ou reconciliar o estado com o servidor antes de rotacionar a chave pendente (além de sweep periódico de chaves expiradas); no `DemoStorageRepository`, excluir campos voláteis (`settlements[].id`, `createdAt`) do hash canônico.

### DEFECT-08 — [P2 / Rollback e Janela de Deploy] Procedimento de rollback incompleto (omite 8 triggers novos) e quebra transitória de ações MASTER na Fase A
- **Arquivos / Linhas**:
  - `docs/quality-assurance-2.0/DATABASE_MIGRATIONS.md:57-65`
  - `src/services/persistence/SupabaseRepository.ts:706, 1440`
- **Evidência**:
  - A estratégia de rollback documentada não remove nenhum dos 8 novos triggers criados pela `002` (`trg_customers_guard_protected`, `trg_transactions_sync_customer_billed`, `on_auth_user_updated_neo_mei`, `trg_catalog_items_guard_identity`, `trg_pricing_simulations_guard_identity`, `trg_fiscal_obligations_guard_identity`, `trg_company_fiscal_refs_guard_identity`, `trg_irpf_year_records_guard_identity`), nem entrega script SQL executável e testado de rollback. Se revertesse ao frontend `a88fa54` sem removê-los, `customers` continuaria falhando.
  - Durante a Fase A (frontend novo sobre migração `001`), ações do Console MASTER (`updateCompanyStatusFromMaster`, `updatePlatformSupportSettings`) retornam `PGRST202` até a Fase B ser concluída — risco operacional omitido no guia.
- **Reprodução**:
  - Confirmado por `QA 2.0.2 [DEFECT-08 / P2]`.
- **Solução Recomendada**:
  - Criar `supabase/migrations/002_rollback.sql` completo e testado (dropando os triggers/funções novos antes de restaurar as definições e `GRANT`s da `001`), e documentar explicitamente a janela de congelamento do Console MASTER entre Fase A e Fase B.

### DEFECT-09 — [P3 / Formatação CSV] Valores monetários negativos formatados via `formatBRL()` recebem apóstrofo inicial
- **Arquivos / Linhas**:
  - `src/services/export/exportService.ts:3-4, 41-43`
  - `src/pages/client/ReportsPage.tsx:342, 381, 383`
- **Evidência**:
  - `formatBRL(-150)` produz `"-R$\u00a0150,00"`. Como começa com `-` e não casa com `PURE_SIGNED_NUMBER_REGEX`, `sanitizeCsvCell` devolve `"'-R$\u00a0150,00"`. É seguro contra formula injection, mas gera apóstrofo visível em relatórios com lucro/saldo negativo (diferente de `CashFlowPage.tsx`, que exporta `-150,00` limpo).
- **Solução Recomendada**:
  - Exportar números puros (`-150,00`) nas colunas numéricas de `ReportsPage` ou permitir o padrão estrito `^-R\$[\s\u00A0]\d+(?:\.\d{3})*,\d{2}$` em `isSafeSignedNumberString`.

---

## 3. Matriz dos 20 Pontos Obrigatórios

| # | Ponto Obrigatório | Status Real | Achado / Evidência |
|---|---|---|---|
| 1 | Idempotência nas 9 RPCs críticas | **FALHOU (P0) + BLOQUEADO SQL** | **DEFECT-01**: UI quebra `reverse_settlement` passando `idempotencyKey` em `reversalDate`. Validação SQL das 9 RPCs em PostgreSQL real está bloqueada localmente. |
| 2 | Requisições simultâneas | **PARCIAL (LOCAL OK / PG BLOQUEADO)** | Trava síncrona no frontend e `pg_advisory_xact_lock` presentes no SQL; teste real multi-conexão PostgreSQL bloqueado. |
| 3 | Perda de resposta após gravação | **PARCIAL / DEFECT-07 (P2)** | Dentro do TTL de 5 min funciona no controller; no modo Demo, `initialSettlements` volátil gera falso conflito. |
| 4 | Recuperação após expiração do TTL de 5 min | **FALHOU (DEFECT-07 / P2)** | Após 5 min, `readPendingKey` descarta a chave e gera nova `idempotencyKey`, duplicando lançamento gravado cuja resposta se perdeu. |
| 5 | Duas abas enviando simultaneamente | **PARCIAL (LOCAL OK / PG BLOQUEADO)** | Validado localmente em `qa202IndependentHomologation.test.ts`; falta teste real em 2 sessões HTTP contra PostgreSQL. |
| 6 | Operações legítimas idênticas continuam permitidas | **APROVADO (LOCAL) / PG BLOQUEADO** | Confirmado localmente após sucesso (rotação imediata de chave). |
| 7 | Estoque em criação, edição, cancelamento e exclusão | **FALHOU (DEFECT-06 / P2)** | Baixa só ocorre na criação; edição/cancelamento/exclusão não ajustam nem recompõem estoque. |
| 8 | Comportamento com estoque insuficiente | **FALHOU (DEFECT-06 / P2)** | Truncamento silencioso para `0` (`greatest(0, ...)`) sem erro, aviso ou trilha do déficit. |
| 9 | Faturamento acumulado de clientes sob concorrência | **FALHOU (DEFECT-03 / P1)** | `_recalculate_customer_total_billed` agrega `transactions` antes de travar `customers FOR UPDATE` (risco de *lost update* em `READ COMMITTED`). |
| 10 | Isolamento multi-tenant entre 2 contas independentes | **BLOQUEADO + DEFECT-04 (P1)** | RLS da `001` revisado estaticamente, porém sem execução em PostgreSQL real e sem `v_user_b` em `002_phase1_post_install_checks.sql`. |
| 11 | Permissões `INSERT`, `UPDATE`, `DELETE`, `UPSERT` | **PARCIAL (ESTÁTICO OK / PG BLOQUEADO)** | Alinhamento de colunas `002` x `SupabaseRepository.ts` conferido estaticamente; execução real de `PostgREST UPSERT` e `DELETE` bloqueada localmente. |
| 12 | Configurações de suporte institucional | **APROVADO (LOCAL/ESTÁTICO) / PG BLOQUEADO** | `platform_settings` isolado e `companies.preferences` higienizado; falta execução real da `002` + RLS em PostgreSQL. |
| 13 | Privilégios MASTER, suspensão e reativação | **FALHOU (DEFECT-02 / P1) + BLOQUEADO** | Script `002` chama `rpc_master_set_user_access_status` inexistente em vez de `rpc_master_update_user_status`. |
| 14 | Sincronização de e-mail autorizado (`auth.users` → `user_profiles`) | **PARCIAL (ESTÁTICO OK / PG BLOQUEADO)** | Trigger `on_auth_user_updated_neo_mei` revisado estaticamente; execução real em `auth.users` bloqueada localmente. |
| 15 | Exportação CSV (segurança e compatibilidade) | **APROVADO SEGURANÇA / DEFECT-09 (P3)** | 100% dos vetores de formula injection neutralizados; apenas `formatBRL(-x)` em `ReportsPage` recebe `'` inicial. |
| 16 | Compatibilidade frontend antigo (`a88fa54`), novo e migrações `001`/`002` | **PARCIAL / DEFECT-08 (P2)** | `a88fa54` + `002` é incompatível (esperado); novo frontend + `001` funciona para clientes mas falha em 2 RPCs MASTER na Fase A. |
| 17 | Revisão completa da estratégia de rollback | **FALHOU (DEFECT-08 / P2)** | Guia omite remoção dos 8 triggers criados pela `002` e não fornece script SQL testado. |
| 18 | Scripts de verificação capturando falhas reais e `NULL` | **FALHOU (DEFECT-02 & DEFECT-04 / P1)** | Script quebra em `T6` por RPC inexistente e usa `<>` suscetível a falso positivo quando valor é `NULL`. |
| 19 | Hash de idempotência inclui todos os campos relevantes | **FALHOU (DEFECT-05 / P2)** | `rpc_create_transaction` omite `p_catalog_item_name`, `p_customer_name` e `p_initial_settlement_notes` do hash SHA-256. |
| 20 | Reexecução do cenário financeiro original (9 etapas) | **APROVADO (LOCAL) / PG BLOQUEADO + DEFECT-01** | Regras de domínio e `DemoStorageRepository` aprovados; fluxo via UI de estorno quebrado por **DEFECT-01** e execução sobre PostgreSQL bloqueada. |

---

## 4. Testes Executados vs Testes Bloqueados

### Executados com Resultados Reais
1. `npm test`: **36/36 aprovados** (1899 ms) — suíte existente do projeto.
2. `npx tsx --test src/services/financial/qa202IndependentHomologation.test.ts`: **10/10 executados e aprovados** (provas executáveis dos defeitos DEFECT-01 a DEFECT-09 + verificação positiva local).
3. `npm run lint` (`tsc --noEmit`): **0 erros**.
4. `npm audit --audit-level=moderate`: **0 vulnerabilidades**.
5. `npm run build` (`vite build`): verificado no encerramento da homologação.

### Bloqueados (NÃO Executados — Nunca Declarados Aprovados)
Ambiente atual dispõe apenas de `Node.js v22.24.0` e `npm 10.9.9`. Não existem `psql`, `postgres`, `pg_ctl`, `supabase` CLI, `docker` ou `podman`. Ficam formalmente **BLOQUEADOS**:
- Instalação limpa de `001_neo_mei_initial_schema.sql` + `002_qa2_phase1_security_integrity.sql` em PostgreSQL/Supabase isolado.
- Execução real de `002_phase1_post_install_checks.sql` (após correção de DEFECT-02 e DEFECT-04).
- Testes reais de concorrência em PostgreSQL (2+ sessões simultâneas em `rpc_create_transaction`, `rpc_record_transaction_settlement` e `_recalculate_customer_total_billed`).
- Testes reais de RLS/isolamento multi-tenant com 2 usuários autenticados independentes (`v_user_a` vs `v_user_b`) e usuário suspenso via JWT real/PostgREST.
- Testes reais de `PostgREST UPSERT` (`resolution=merge-duplicates`) em `company_fiscal_references_by_year` e `irpf_year_records`.
- Testes reais do trigger `on_auth_user_updated_neo_mei` sobre `auth.users` e de rollback completo (`002_rollback.sql`).
- Reexecução E2E no navegador do cenário financeiro de 9 etapas contra banco isolado.

---

## 5. Requisitos para Configurar Ambiente PostgreSQL / Supabase Isolado

Para destravar os testes bloqueados sem risco à produção, escolha **uma** das duas opções:

### Opção A — Projeto Supabase Isolado (Homologação / Staging gratuito)
1. Criar um segundo projeto Supabase gratuito dedicado exclusivamente a `neo-mei-staging` (nunca apontar para o projeto de produção).
2. Aplicar `001_neo_mei_initial_schema.sql` e (após correção dos defeitos P0/P1/P2) a versão corrigida da `002`.
3. Criar 3 contas de teste (`cliente_a`, `cliente_b` e `master`) e executar a suíte de verificação SQL + testes de integração Node/HTTP com `SUPABASE_STAGING_URL` e chaves de staging.

### Opção B — Supabase Local via Docker + Supabase CLI (máquina do desenvolvedor ou CI)
1. Requisitos: Docker Engine / Docker Desktop + `supabase` CLI (`>= 1.200`) + `psql` (`postgresql-client 15+`).
2. Comandos:
   ```bash
   supabase start
   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/001_neo_mei_initial_schema.sql
   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/002_qa2_phase1_security_integrity.sql
   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/verification/002_phase1_post_install_checks.sql
   ```
3. Rodar teste de concorrência real com 2 conexões `psql` (ou pool `pg`) disparando receitas concorrentes no mesmo cliente e replays simultâneos nas 9 RPCs.

---

## 6. Riscos de Implantação no Estado Atual

1. **Risco Crítico Imediato (P0)**: Publicar a Fase A agora quebrará **100% dos estornos de baixas** no ambiente de produção (`DEFECT-01`).
2. **Risco Bloqueador de Verificação (P1)**: Executar a Fase C (`002_phase1_post_install_checks.sql`) falhará imediatamente em `T6` (`DEFECT-02`), e falhas com `NULL` podem passar despercebidas (`DEFECT-04`).
3. **Risco de Corrupção Silenciosa de Saldo de Cliente (P1)**: Receitas simultâneas para o mesmo cliente podem gerar *lost update* permanente em `customers.total_billed_cents` (`DEFECT-03`).
4. **Risco de Rollback Falho (P2)**: Reverter para `a88fa54` seguindo `DATABASE_MIGRATIONS.md` deixará 8 triggers ativos bloqueando gravações antigas (`DEFECT-08`).
5. **Risco de Duplicidade/Desvio de Estoque (P2)**: Perda de resposta > 5 min duplica lançamentos (`DEFECT-07`); cancelamento/exclusão/edição não recompõem estoque (`DEFECT-06`).

---

## 7. Parecer Final

**PARECER: `NÃO APTO`**

**NÃO autorizar** a execução da migração `002` em produção, o push para `main` ou o deploy no Cloudflare Pages neste estado. A aprovação depende de:
1. Corrigir **DEFECT-01 (P0)**, **DEFECT-02 (P1)**, **DEFECT-03 (P1)**, **DEFECT-04 (P1)** e os itens P2 (**DEFECT-05**, **DEFECT-06**, **DEFECT-07**, **DEFECT-08**) + opcionalmente **DEFECT-09 (P3)**.
2. Executar integralmente a instalação, concorrência, RLS cross-tenant e rollback em um ambiente PostgreSQL/Supabase isolado.

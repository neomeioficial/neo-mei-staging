# NEO MEI — Guia de Migrações de Banco de Dados (QA 2.0.3)

## Política de Migrações
- A migração inicial `supabase/migrations/001_neo_mei_initial_schema.sql` **não foi modificada** e permanece preservada como baseline histórico imutável.
- Todas as alterações da Etapa 1 (revisadas após a Homologação Independente QA 2.0.2) estão encapsuladas nos seguintes artefatos:
  - **Migração incremental**: `supabase/migrations/002_qa2_phase1_security_integrity.sql`
  - **Verificação pós-instalação**: `supabase/verification/002_phase1_post_install_checks.sql`
  - **Rollback não destrutivo completo**: `supabase/rollbacks/002_rollback.sql` *(mantido fora de `supabase/migrations/` para nunca ser executado automaticamente pelo Supabase CLI)*
  - **Testes reais de concorrência e HTTP em staging**: `supabase/verification/002_staging_concurrency_and_http_tests.mjs`
  - **Guia de staging e roteiro Antigravity**: `docs/quality-assurance-2.0/STAGING_SETUP_AND_HOMOLOGATION.md`
- Compatibilidade com Supabase (plano gratuito, PostgreSQL 15+): zero ocorrências de `pg_catalog.current_user` (usa exclusivamente `CURRENT_USER` / `SESSION_USER`), `SET search_path = ''` em 100% das funções `SECURITY DEFINER` (gravado pelo PostgreSQL em `pg_proc.proconfig` como `'search_path=""'`), validação individual das 30/37 funções do NEO MEI nos scripts de verificação com reconhecimento condicional estrito de `public.rls_auto_enable()` (`event_trigger`, 0 argumentos, `search_path=pg_catalog`) sem liberar funções desconhecidas, RLS preservado em todas as 18 tabelas e `notify pgrst, 'reload schema';` ao final da migração e do rollback.

---

## Hierarquia Canônica de Locks (Prevenção de Lost Update e Deadlocks)
Para evitar tanto *lost update* (DEFECT-03) quanto *deadlocks* sob operações concorrentes (DEFECT-06), todas as RPCs críticas da migração `002` seguem rigorosamente a mesma ordem de aquisição de locks:
1. `pg_advisory_xact_lock` (dentro de `_idempotency_lookup`).
2. `public.transactions FOR UPDATE` (em `update`, `cancel` e `delete`).
3. `public.catalog_items FOR UPDATE` ordenados por `id::text ASC` (em `_apply_atomic_stock_transition`, **antes** de mutar `public.transactions`).
4. `public.customers FOR UPDATE` ordenados por `(company_id::text, customer_id::text) ASC` (no trigger `AFTER` `trg_sync_customer_total_billed`, **antes** da agregação `SUM(amount_cents)`).

---

## Estratégia de Implantação em Janela Controlada (Pré-Requisito: Staging Homologado)

> **Pré-requisito obrigatório (DEFECT-08)**: A migração `002` **NÃO promete zero-downtime absoluto** sem validação prévia. Ela deve ser executada **primeiro** no projeto gratuito isolado `neo-mei-staging`, validando `001` -> `002` -> `002_phase1_post_install_checks.sql` -> `002_staging_concurrency_and_http_tests.mjs` -> `002_rollback.sql` -> reaplicação da `002`, antes de qualquer autorização para produção.

### Análise de Compatibilidade com o Frontend Publicado (`a88fa54`)
O frontend atualmente publicado em produção (`a88fa54`) **NÃO é compatível** com a migração `002` aplicada antes da atualização do frontend, por 3 motivos objetivos:
1. `a88fa54` chama `rpc_delete_transaction(p_company_id, p_transaction_id)` com 2 argumentos, mas a `002` exige `p_idempotency_key` obrigatório (sem `default null`).
2. `a88fa54` ainda permite gravar `supportChannelLabel`/`supportChannelContact` em `companies.preferences`, o que retorna erro `42501` no trigger `guard_company_protected_columns()`.
3. `a88fa54` ainda envia `total_billed_cents` em operações de `customers`, o que retorna `42501 permission denied` após o `REVOKE INSERT, UPDATE` por coluna.

### Comportamento do Frontend QA 2.0.3 durante a Janela Controlada de Transição (Fase A -> Fase B)
Durante o intervalo curto entre publicar o frontend QA 2.0.3 (Fase A) e executar a migração `002` no banco (Fase B):
- **Fluxos de cliente preservados sobre a `001`**:
  - `getPlatformSupportSettings()` captura `42P01`/`PGRST205` antes da criação de `platform_settings` e usa `DEFAULT_PLATFORM_SUPPORT_SETTINGS`.
  - `deleteTransaction()` tenta a assinatura de 3 argumentos (`p_idempotency_key`) e, se receber `PGRST202` sobre a `001`, faz fallback explícito para 2 argumentos.
  - `addTransaction()` só pula a baixa local de estoque quando `rpc_create_transaction` retorna `stock_adjusted_atomically: true` (migração `002`).
  - `checkIdempotencyStatus()` retorna `{ found: false, status: 'unknown' }` em `PGRST202` antes da `002`, mantendo a chave pendente intacta sem rotacionar silenciosamente.
- **Congelamento administrativo temporário durante a Fase A (sem falha silenciosa)**:
  - As ações exclusivas de MASTER que dependem das novas RPCs (`rpc_master_update_platform_support_settings` e `rpc_master_update_company_status`) **NÃO devem ser executadas durante a janela transitória**. Caso acionadas antes da Fase B, retornam erro claro e orientativo informando que a migração `002` ainda não foi aplicada (nunca falham silenciosamente).

### Sequência Obrigatória — Executar em Produção SOMENTE após Homologação em Staging e Autorização Formal
1. **Pré-etapa (Staging)**: Validar `001`, `002`, verificação pós-instalação, testes concorrentes HTTP, `002_rollback.sql` e homologação Antigravity em `neo-mei-staging`.
2. **Fase A — Publicar o frontend QA 2.0.3** (janela controlada, sem ações administrativas MASTER de suporte/status de empresa durante a transição) e confirmar o novo bundle ativo.
3. **Fase B — Executar a migração `002` no SQL Editor do Supabase**: executar integralmente `supabase/migrations/002_qa2_phase1_security_integrity.sql` (`BEGIN ... COMMIT` + `notify pgrst, 'reload schema';`).
4. **Fase C — Executar a verificação pós-instalação `002`**: executar integralmente `supabase/verification/002_phase1_post_install_checks.sql` (`BEGIN ... ROLLBACK`, sem deixar registros de teste). Deve emitir `OK 1.1`..`OK 1.8`, `OK T1`..`OK T7` e `SUCESSO TOTAL (002 / QA 2.0.3)`.
5. **Fase D — Validação E2E pós-implantação**: validar com conta Google OAuth comum e conta MASTER.

> **Nota sobre `001_post_install_checks.sql`**: Após a execução da migração `002`, as RPCs financeiras exigem `p_idempotency_key` não vazia (`BUG-001`). Utilize sempre `002_phase1_post_install_checks.sql` como suíte oficial pós-`002`.

---

## Resumo dos Objetos Alterados/Criados na Migração `002` (QA 2.0.3)

| Área | Objeto PostgreSQL | Alteração |
|---|---|---|
| BUG-003 | `public.platform_settings` | Nova tabela singleton com RLS (`is_active_authenticated_user()`), somente `SELECT` para `authenticated` e default `neomeioficial@gmail.com`. |
| BUG-003 | `public.rpc_master_update_platform_support_settings` | Nova RPC `SECURITY DEFINER` exclusiva de MASTER com validação de e-mail, URL `https://` e auditoria em `audit_logs`. |
| BUG-003 | `public.companies.preferences` | Limpeza de chaves institucionais no default e nas linhas existentes; bloqueio via `guard_company_protected_columns()`. |
| BUG-006 / DEFECT-03 | `_recalculate_customer_total_billed` + `trg_sync_customer_total_billed` | Lock exclusivo `FOR UPDATE` em `public.customers` **antes** do `SUM(amount_cents)` + ordenação determinística `(company_id, customer_id) ASC` para eliminar *lost update* e *deadlocks*. |
| BUG-006 | `GRANT INSERT` e `GRANT UPDATE` por coluna + guards de identidade | Restrição explícita de colunas graváveis para `authenticated` em 8 tabelas editáveis + triggers de imutabilidade compatíveis com PostgREST `UPSERT`. |
| BUG-006 | `handle_auth_user_email_updated` + `on_auth_user_updated_neo_mei` | Sincronização automática de alterações autorizadas de `auth.users.email` para `public.user_profiles.email`. |
| BUG-006 | `public.rpc_master_update_company_status` | Nova RPC `SECURITY DEFINER` exclusiva de MASTER para alterar `companies.status` com auditoria. |
| BUG-001 / DEFECT-05 | `public._idempotency_lookup` + `rpc_create_transaction` | Exige `p_idempotency_key` (8–160 chars) nas **9 operações críticas** (incluindo `delete_transaction`) e inclui 100% dos parâmetros persistidos no hash SHA-256 (adicionados `catalog_item_name`, `customer_name` e `initial_settlement_notes`). |
| BUG-001 / DEFECT-06 | `_apply_atomic_stock_transition` + `rpc_create/update/cancel/delete_transaction` | Ciclo de vida completo e atômico de estoque para produtos com `track_stock = true`: bloqueio de estoque insuficiente (`22023`, sem clamp silencioso), delta em edição, troca de produto ordenada por `id ASC`, mudança receita↔despesa e devolução única em cancelamento/exclusão. |
| BUG-001 / DEFECT-07 | `public.rpc_check_idempotency_status` | Nova RPC `SECURITY DEFINER` (escopo estrito `actor_user_id = auth.uid()` + `is_active_authenticated_user()`) para reconciliação de operações com resposta perdida sem rotacionar chaves pendentes. |
| Operação | `notify pgrst, 'reload schema';` | Recarrega imediatamente o cache de schema do PostgREST após o commit. |

---

## Procedimento Completo de Rollback (`supabase/rollbacks/002_rollback.sql`)

### Cenário 1 — Falha durante a execução da migração `002`
Como a `002` executa dentro de `BEGIN ... COMMIT`, qualquer erro causa `ROLLBACK` automático e atômico no PostgreSQL: nenhuma alteração parcial é persistida.

### Cenário 2 — Necessidade de reversão pós-commit
1. **Ordem obrigatória**: Executar integralmente `supabase/rollbacks/002_rollback.sql` no SQL Editor **ANTES** de reverter o deploy do frontend no Cloudflare Pages para `a88fa54`. *(Por residir em `supabase/rollbacks/`, o script jamais será disparado por `supabase db push` ou `supabase migration up`.)*
2. **O que o script reverte**:
   - Remove os 8 triggers novos da `002` (incluindo `on_auth_user_updated_neo_mei` em `auth.users`).
   - Remove todas as 12 funções novas/assinaturas novas da `002` (inclusive `rpc_delete_transaction(uuid, uuid, text)`, `rpc_check_idempotency_status`, `_apply_atomic_stock_transition` e RPCs MASTER novas).
   - Restaura exatamente as funções da `001` (`_idempotency_lookup`, `guard_company_protected_columns`, `guard_user_profile_protected_columns`, `rpc_create_transaction`, `rpc_update_transaction`, `rpc_cancel_transaction`, `rpc_delete_transaction(uuid, uuid)`).
   - Restaura o `DEFAULT` de `public.companies.preferences` e os `GRANT`s de tabela da `001`.
   - Emite `notify pgrst, 'reload schema';`.
3. **Impacto em dados (transparência)**:
   - **Zero perda de dados financeiros**: nenhuma tabela é removida (`DROP TABLE` nunca é executado); empresas, lançamentos, baixas, clientes, catálogo, obrigações fiscais, IRPF, auditoria e `public.platform_settings` permanecem intactos.
   - Chaves legadas de suporte já removidas de `companies.preferences` pela `002` não são reinseridas em empresas antigas (o default restaurado passa a valer para novas empresas).
   - Recomenda-se validar o ciclo completo (`002` -> `002_rollback.sql` -> `001_post_install_checks.sql` -> reaplicação `002`) no ambiente `neo-mei-staging`.

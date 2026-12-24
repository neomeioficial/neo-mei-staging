# NEO MEI — Changelog QA 2.0

## [QA 2.0.1 — Revisão Complementar da Etapa 1] — 2026-12-21

### Correções Complementares de Segurança, Idempotência e Compatibilidade PostgreSQL
- **[BUG-001 / SQL 002]** Adicionada a operação `'delete_transaction'` à lista obrigatória `v_requires_key` em `public._idempotency_lookup` e removido `default null` da assinatura de `public.rpc_delete_transaction(uuid, uuid, text)`.
- **[BUG-001 / Estoque Atômico]** Atualizada `public.rpc_create_transaction` na migração `002` para executar a baixa de estoque (`SELECT ... FOR UPDATE`) atomicamente dentro do mesmo bloco idempotente, retornando `stock_adjusted_atomically: true`; sincronizado `DemoStorageRepository`, `SupabaseRepository` e `AppContext` via `src/services/financial/atomicStockTracker.ts` (com fallback transitório para `001` durante a Fase A).
- **[BUG-001 / Cross-Reload e Cross-Tab]** Evoluído `IdempotentSubmissionController` (`src/services/financial/idempotencyController.ts`) com persistência temporária de chaves pendentes em `localStorage` (TTL de 5 min), protegendo contra recarregamento durante submissão em andamento, perda de resposta seguida de reabertura do modal e envios simultâneos em duas abas, mantendo rotação imediata após sucesso confirmado.
- **[BUG-006 / Correção Crítica PostgREST UPSERT]** Incluídas as colunas de chave composta (`company_id, reference_year` e `company_id, year`) nos privilégios `GRANT UPDATE` de `company_fiscal_references_by_year` e `irpf_year_records` (evitando erro `42501` no `ON CONFLICT DO UPDATE` do PostgREST), protegidas contra mutação real pelos triggers `guard_company_fiscal_ref_identity()` e `guard_irpf_record_identity()`.
- **[BUG-006 / INSERT por Coluna]** Adicionados `REVOKE INSERT` + `GRANT INSERT (<colunas_seguras>)` em `customers`, `catalog_items`, `pricing_simulations`, `fiscal_obligations`, `company_fiscal_references_by_year` e `irpf_year_records` (impedindo forjamento de `id`, `total_billed_cents`, `created_at` e `updated_at` via Data API).
- **[BUG-006 / Integridade de Dados Derivados e E-mail]** Adicionado recálculo automático + backfill de `customers.total_billed_cents` via trigger `trg_transactions_sync_customer_billed` (e em `DemoStorageRepository`) e sincronização automática de alteração autorizada de e-mail (`auth.users` -> `user_profiles`) via trigger `on_auth_user_updated_neo_mei`.
- **[BUG-005 / CSV Edge Cases]** Reforçada `sanitizeCsvCell` em `src/services/export/exportService.ts` contra todos os caracteres de controle C0/DEL (`\u0000-\u001F`, `\u007F`) e prefixos invisíveis Unicode, mantendo números puros com sinal intactos.
- **[Operação / Deploy]** Adicionado `notify pgrst, 'reload schema';` após o `commit;` da migração `002`, expandido `002_phase1_post_install_checks.sql` e documentada a estratégia obrigatória de deploy coordenado (Fase A Frontend → Fase B SQL `002`).
- **[Testes]** Adicionados 3 novos testes de regressão (36/36 aprovados em `npm test`), cobrindo cross-reload/cross-tab, estoque atômico + `totalBilled` e caracteres de controle C0/DEL em CSV.

---

## [QA 2.0 — Etapa 1: Segurança e Integridade] — 2026-12-21

### Segurança e Integridade de Dados
- **[BUG-001]** Criados `src/services/financial/idempotencyController.ts` e `src/hooks/useIdempotentSubmission.ts` com trava síncrona de submissão e chaves de idempotência estáveis por tentativa lógica.
- **[BUG-001]** Aplicada trava síncrona, estado `loading` em botões e preservação de dados em erro em `TransactionsLedgerPage.tsx`, `DashboardPage.tsx`, `SettingsPage.tsx`, `OnboardingPage.tsx` e `ConfirmModal`/`Button` (`Primitives.tsx`).
- **[BUG-003]** Criada tabela singleton `public.platform_settings` com RLS somente leitura para usuários ativos autenticados e mutação auditável exclusiva do MASTER (`rpc_master_update_platform_support_settings`).
- **[BUG-003]** Removidos os campos editáveis de suporte institucional da aba Preferências do cliente (`SettingsPage.tsx`), atualizado `HelpPage.tsx` e adicionado painel de gestão de canais oficiais no `MasterConsolePage.tsx`.
- **[BUG-005]** Implementada neutralização contra CSV Formula Injection em `src/services/export/exportService.ts`, cobrindo todos os 8 módulos exportadores CSV.
- **[BUG-006]** Aplicados privilégios por coluna, triggers de proteção e `rpc_master_update_company_status` na migração `002`, além do alinhamento dos repositórios.

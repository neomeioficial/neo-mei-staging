# NEO MEI — Relatório Técnico da Etapa 1: Segurança e Integridade (Revisado QA 2.0.1)

Data: 21/12/2026  
Escopo: `BUG-001`, `BUG-003`, `BUG-005`, `BUG-006` (incluindo correções complementares da Revisão QA 2.0.1)

---

## 1. BUG-001 — Prevenção de Duplicidade Financeira e Consistência de Estoque

### Arquitetura da Solução (Defesa em 3 Camadas)
1. **Camada de Interface (Trava síncrona no mesmo tick + persistência cross-tab/cross-reload + feedback visual)**:
   - `src/services/financial/idempotencyController.ts` (`IdempotentSubmissionController`, `createIdempotencyKey`, `canonicalStringify`) e `src/hooks/useIdempotentSubmission.ts`.
   - O mutex síncrono (`inFlight`) bloqueia cliques duplos, cliques repetidos e Enter repetido no mesmo ciclo de evento.
   - **Revisão QA 2.0.1 — Recuperação cross-reload e cross-tab**: antes de disparar o request, a chave pendente e o hash determinístico do payload são registrados em `localStorage` com TTL curto (5 minutos). Se o usuário recarregar a página durante uma operação em andamento, perder a resposta de rede, fechar/reabrir o formulário após erro de rede ou enviar o mesmo payload simultaneamente em duas abas, a **mesma `idempotencyKey`** é reutilizada, deixando o `pg_advisory_xact_lock` + `idempotency_requests` no PostgreSQL garantirem execução no máximo uma vez.
   - Assim que o sucesso é confirmado, a pendência é imediatamente removida da memória e do storage — permitindo que uma nova operação intencionalmente idêntica gere chave nova e conclua normalmente. Se o payload for editado após falha, a assinatura muda e a chave rotaciona sem conflito de hash.
   - Aplicado em todos os fluxos críticos (`TransactionsLedgerPage.tsx`, `DashboardPage.tsx`, `SettingsPage.tsx`, `OnboardingPage.tsx`, `Button` e `ConfirmModal`).
2. **Camada de Aplicação e Repositórios (Baixa de estoque atômica + compatibilidade transitória)**:
   - Criado `src/services/financial/atomicStockTracker.ts` para coordenar a baixa atômica de estoque entre o banco (`002`) / `DemoStorageRepository` e o `AppContext.tsx` sem poluir o contrato de domínio `FinancialTransaction`.
   - Quando `rpc_create_transaction` retorna `stock_adjusted_atomically: true` (migração `002`) ou o lançamento passa pelo `DemoStorageRepository`, `AppContext.tsx` não executa mais `updateCatalogItem` separado — eliminando definitivamente o risco de baixa dupla ou inconsistência parcial em retries após perda de resposta.
   - Durante a janela transitória da Fase A (frontend QA 2.0.1 publicado sobre a migração `001` antes da execução da `002`), o fallback local continua operacional.
3. **Camada de Banco de Dados (`002_qa2_phase1_security_integrity.sql` — Revisão QA 2.0.1)**:
   - `_idempotency_lookup(...)` exige `p_idempotency_key` não vazia (8 a 160 caracteres) em **todas as 9 operações críticas**: `complete_company_onboarding`, `update_opening_balance`, `create_transaction`, `create_recurring_transactions`, `update_transaction`, `record_settlement`, `reverse_settlement`, `cancel_transaction` e **`delete_transaction`**.
   - `rpc_delete_transaction(p_company_id uuid, p_transaction_id uuid, p_idempotency_key text)` teve o `default null` removido, tornando a chave obrigatória na assinatura SQL e na verificação interna.
   - `rpc_create_transaction(...)` mantém exatamente os 24 parâmetros da `001` e executa a baixa de estoque (`SELECT ... FOR UPDATE` + `stock_quantity = greatest(0, coalesce(stock_quantity, 0) - qty)`) **atomicamente dentro da mesma transação** após a verificação de idempotência, retornando `stock_adjusted_atomically: true` no JSONB salvo em `idempotency_requests`. Em qualquer replay/retry, o bloco de estoque jamais roda uma segunda vez.

---

## 2. BUG-003 — Isolamento do Suporte Institucional (Exclusivo MASTER)

### Mudanças Implementadas
- **Banco de Dados (`002`)**:
  - Tabela singleton `public.platform_settings` (`id boolean primary key default true check (id = true)`) com registro inicial `Suporte NEO MEI` / `neomeioficial@gmail.com`.
  - RLS habilitado com política `SELECT` condicionada a `public.is_active_authenticated_user()` (usuários suspensos perdem inclusive leitura). Role `authenticated` recebe apenas `SELECT`; role `anon` permanece com 0 privilégios.
  - RPC `public.rpc_master_update_platform_support_settings(...)` (`SECURITY DEFINER`, `SET search_path = ''`): exige MASTER ativo, valida e-mail, comprimento de campos, exige URL `https://` quando informada e grava trilha completa em `public.audit_logs`.
  - Remoção das chaves legadas (`supportChannelLabel`, `supportChannelContact`, `supportEmail`, `supportWhatsapp`, `supportUrl`, `supportHours`, `supportLinks`) do default e dos registros existentes de `public.companies.preferences`, além de bloqueio no trigger `guard_company_protected_columns()`.
- **Frontend e Repositórios**:
  - `CompanyPreferences` contém apenas `defaultPeriod` e `welcomeNoticeDismissed`.
  - `SettingsPage.tsx` (Preferências) exibe o suporte oficial em modo somente leitura; `HelpPage.tsx` consome exclusivamente `platformSupportSettings` (com fallback seguro `DEFAULT_PLATFORM_SUPPORT_SETTINGS` antes da `002`); `MasterConsolePage.tsx` oferece edição dedicada ao MASTER.

---

## 3. BUG-005 — Proteção contra CSV Formula Injection

### Mudanças Implementadas (Revisão QA 2.0.1)
- `src/services/export/exportService.ts`:
  - `isSafeSignedNumberString(value)`: aceita apenas strings puramente numéricas com sinal sem espaços iniciais (`-150,00`, `-1.250,50`, `-150.00`, `+42`), rejeitando expressões aritméticas (`-1+1`, `+2*5`), referências (`-A1`) e textos/moedas iniciadas por sinal (`-R$ 150,00`, `-Desconto`).
  - `sanitizeCsvCell(value)`: neutraliza com apóstrofo inicial (`'`) qualquer célula iniciada por `=`, `@`, qualquer caractere de controle C0/DEL (`\u0000-\u001F`, `\u007F`, cobrindo `\t`, `\r`, `\n`, `\u0000`, `\u0007`, `\u001B`), sinais `+`/`-` não-numéricos, ou qualquer sequência de espaços/NBSP/invisíveis Unicode/caracteres de controle seguida de `=`, `+`, `-` ou `@`.
  - `escapeCsvCell(value)` e `buildCsvContent(headers, rows)`: aplicam sanitização em **cabeçalhos e células**, escape RFC 4180 para `;`, `"`, `\n`, `\r`, BOM UTF-8 (`\uFEFF`) e CRLF (`\r\n`).
- Cobertura confirmada em 100% dos 8 pontos de exportação CSV do sistema (`SettingsPage`, `CashFlowPage`, `ClientsPage`, `CatalogPage`, `FiscalPage`, `ReportsPage`, `TransactionsLedgerPage`, `AnnualRevenuePage`).

---

## 4. BUG-006 — Proteção em Profundidade de Colunas Sensíveis (INSERT, UPDATE, UPSERT)

### Mudanças Implementadas (Revisão QA 2.0.1)
- **Privilégios granulares de `INSERT` e `UPDATE` por coluna (`002`)**:
  - `public.companies`: `UPDATE` restrito às 18 colunas comerciais/operacionais editáveis pelo titular (exclui `id`, `owner_user_id`, `opening_balance_cents`, `opening_balance_date`, `status`, `onboarding_completed`, `created_at`, `updated_at`; sem `INSERT`/`DELETE` direto).
  - `public.customers`: `INSERT` e `UPDATE` por coluna explícita excluindo `id`, `total_billed_cents`, `created_at` e `updated_at` (e `company_id` no `UPDATE`).
  - `public.user_profiles`: `UPDATE` restrito a `full_name`, `avatar_url` e `last_active_at` (exclui `user_id`, `access_status`, `email`, `created_at`, `updated_at`).
  - `public.catalog_items` e `public.fiscal_obligations`: `INSERT` e `UPDATE` por coluna explícita excluindo `id`, `created_at`, `updated_at` (e `company_id` no `UPDATE`).
  - `public.pricing_simulations`: `INSERT` por coluna explícita excluindo `id` e `created_at` (sem `UPDATE`).
  - `public.company_fiscal_references_by_year` e `public.irpf_year_records`: **correção crítica QA 2.0.1 para PostgREST `UPSERT`** — `INSERT` e `UPDATE` incluem explicitamente as colunas da chave composta (`company_id, reference_year` e `company_id, year`) para permitir `ON CONFLICT (...) DO UPDATE`, enquanto excluem `updated_at`, e os novos triggers `guard_company_fiscal_ref_identity()` e `guard_irpf_record_identity()` impedem qualquer alteração real dessas colunas de chave!
- **Manutenção automática e sincronização legítima (QA 2.0.1)**:
  - `_recalculate_customer_total_billed(company_id, customer_id)` + trigger `trg_transactions_sync_customer_billed` em `public.transactions` (mais backfill inicial na `002`) mantêm `customers.total_billed_cents` sempre atualizado automaticamente em criações, edições, cancelamentos e exclusões de receitas.
  - `handle_auth_user_email_updated()` + trigger `on_auth_user_updated_neo_mei` em `auth.users` sincronizam automaticamente alterações autorizadas de e-mail do Supabase Auth para `public.user_profiles.email`.
  - `public.rpc_master_update_company_status(p_company_id uuid, p_status text, p_reason text default '')` permite ao MASTER alterar `companies.status` com validação e trilha em `audit_logs`.
- **Recarga de cache PostgREST**: `notify pgrst, 'reload schema';` incluído imediatamente após o `commit;` da migração `002`.

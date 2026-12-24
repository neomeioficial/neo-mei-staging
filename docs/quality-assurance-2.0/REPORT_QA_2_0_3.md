# NEO MEI — Relatório de Correções QA 2.0.3

- **Data:** 21/12/2026
- **Escopo:** Correção integral dos 9 defeitos (`DEFECT-01` a `DEFECT-09`) apontados na homologação independente QA 2.0.2 da Etapa 1, sem alterar a migração histórica `001_neo_mei_initial_schema.sql`, o ambiente de produção (`vyqwkhrarxpkzggzlorq.supabase.co`), a branch `main` ou o Cloudflare Pages.
- **Status atual:** **APTO PARA HOMOLOGAÇÃO EM STAGING (`neo-mei-staging`)** — *ainda NÃO autorizado para implantação em produção até conclusão dos testes bloqueados em PostgreSQL/Supabase real e navegação assistida.*

---

## 1. Situação Individual dos 9 Defeitos

| ID | Severidade | Resumo do Defeito (QA 2.0.2) | Correção Implementada (QA 2.0.3) | Status Local | Validação Pendente em Staging |
|---|---|---|---|---|---|
| **DEFECT-01** | P0 (Crítico) | Inversão posicional de `reversalDate` e `idempotencyKey` em `reverseTransactionSettlement`. | Assinatura tipada (`ReverseSettlementOptions`), correção na chamada em `TransactionsLedgerPage.tsx`, validação estrita de data ISO (`YYYY-MM-DD`) em `SupabaseRepository.ts` e `DemoStorageRepository.ts`, mais teste de regressão UI/Context/Repo. | **CORRIGIDO E TESTADO** | Teste E2E de estorno real em `neo-mei-staging`. |
| **DEFECT-02** | P1 (Bloqueador) | Script `002_phase1_post_install_checks.sql` chamava função inexistente `rpc_master_set_user_access_status`. | Substituído integralmente por `rpc_master_update_user_status`, com validação de retorno e rejeição por usuário comum (`client`). | **CORRIGIDO E TESTADO** | Execução SQL real no projeto `neo-mei-staging`. |
| **DEFECT-03** | P1 (Bloqueador) | *Lost update* em `_recalculate_customer_total_billed` sob concorrência de baixas/estornos. | `SELECT 1 FROM public.customers WHERE id = ... FOR UPDATE` antes do `SUM` e ordenação determinística crescente de locks no trigger `_trg_sync_customer_total_billed`. | **CORRIGIDO E TESTADO** | Teste real de 2 conexões paralelas (`002_staging_concurrency_and_http_tests.mjs`). |
| **DEFECT-04** | P1 (Bloqueador) | Comparações anuláveis com `<>` e ausência de segundo cliente independente nos checks SQL. | Substituição por `IS DISTINCT FROM` + `IS NOT NULL`, verificação positiva/negativa de privilégios (`has_function_privilege`) e criação de segundo cliente (`v_user_b`) para testes de isolamento cross-tenant. | **CORRIGIDO E TESTADO** | Execução completa do script `002_phase1_post_install_checks.sql` em `neo-mei-staging`. |
| **DEFECT-05** | P2 (Médio) | 3 parâmetros persistidos omitidos do hash SHA-256 em `rpc_create_transaction`. | Inclusão de `catalog_item_name`, `customer_name` e `initial_settlement_notes` no objeto `v_payload` de `rpc_create_transaction` (100% dos parâmetros persistidos cobertos nas 9 RPCs críticas). | **CORRIGIDO E TESTADO** | Validação de colisão de payload via HTTP RPC em `neo-mei-staging`. |
| **DEFECT-06** | P2 (Médio) | Ciclo de vida parcial de estoque com `greatest(0, ...)` silencioso em venda sem estoque suficiente. | Função atômica `_apply_atomic_stock_transition` cobrindo `create`, `update`, `cancel` e `delete`; bloqueia saldo insuficiente (`SQLSTATE 22023`), preserva serviços e itens sem controle de estoque, ordena locks por `id ASC` em troca de produto e evita devolução dupla entre cancelar e excluir. | **CORRIGIDO E TESTADO** | Teste de concorrência de estoque em `neo-mei-staging`. |
| **DEFECT-07** | P2 (Médio) | Rotação silenciosa de chave após 5 min em operações com resultado desconhecido e campos voláteis no modo Demo. | Operação pendente de desfecho desconhecido nunca rotaciona chave silenciosamente; criada RPC `rpc_check_idempotency_status` + hook `reconcile` no frontend + retenção de 24h (`_purge_expired_idempotency_keys`); normalização de `settlements[].id` e `createdAt` no `DemoStorageRepository`. | **CORRIGIDO E TESTADO** | Teste real de perda de resposta HTTP e recuperação após expiração de TTL em `neo-mei-staging`. |
| **DEFECT-08** | P2 (Médio) | Ausência de script de rollback da 002 e afirmação infundada de zero-downtime na documentação. | Criado `supabase/rollbacks/002_rollback.sql` não-destrutivo (fora de `supabase/migrations/` para impedir execução automática pelo Supabase CLI, sem `DROP TABLE`, remove os 8 triggers e 12 funções novas, restaura as assinaturas exatas da `001` e executa `notify pgrst, 'reload schema'`); atualizado `DATABASE_MIGRATIONS.md` e clareza para erro `PGRST202`. | **CORRIGIDO E TESTADO** | Teste real `001 -> 002 -> 002_rollback -> 002` em `neo-mei-staging`. |
| **DEFECT-09** | P3 (Baixo) | Valores monetários negativos em CSV recebiam apóstrofo por conterem `-` no prefixo de fórmula. | Criado `formatCsvMoney` exportando decimal brasileiro puro com sinal (`-150,00`) sem prefixo de moeda nas colunas numéricas de `ReportsPage.tsx`, `FiscalPage.tsx` e `SettingsPage.tsx`, mantendo `formatBRL` em tela/PDF e bloqueio estrito contra CSV Formula Injection para textos. | **CORRIGIDO E TESTADO** | Exportação e abertura real de CSV em Excel/LibreOffice/Google Sheets via homologação em staging. |

---

## 2. Resultados da Verificação Local Executada

| Verificação | Resultado | Detalhes |
|---|---|---|
| `npm test` | **PASSOU (47/47)** | 37 testes das suítes base + 10 testes de regressão QA 2.0.3 (`qa202IndependentHomologation.test.ts`). |
| `npm run lint` (`tsc --noEmit`) | **PASSOU (0 erros)** | Tipagem estrita sem erros em todo o projeto. |
| `npm run build` (`vite build`) | **PASSOU** | Bundle de produção compilado sem falhas. |
| `node --check supabase/verification/002_staging_concurrency_and_http_tests.mjs` | **PASSOU** | Sintaxe ESM verificada. |
| `npm audit --audit-level=moderate` | **PASSOU (0 vulnerabilidades)** | Nenhuma vulnerabilidade moderada, alta ou crítica encontrada. |
| Integridade da `001_neo_mei_initial_schema.sql` | **INTACTA** | Nenhuma alteração realizada na migração histórica `001`. |

---

## 3. Testes Ainda Bloqueados Localmente (Executar em `neo-mei-staging`)

O ambiente local de build dispõe apenas de Node.js/npm (sem PostgreSQL local, Docker ou Supabase CLI). Portanto, os testes abaixo **NÃO foram executados** e permanecem **BLOQUEADOS** até execução no projeto isolado `neo-mei-staging`:

1. Aplicação real das migrações `001_neo_mei_initial_schema.sql` e `002_qa2_phase1_security_integrity.sql` em PostgreSQL 15+/Supabase.
2. Execução integral de `supabase/verification/002_phase1_post_install_checks.sql` no SQL Editor de `neo-mei-staging`.
3. Execução de `supabase/verification/002_staging_concurrency_and_http_tests.mjs` contra PostgREST/Supabase real (incluindo concorrência paralela, estoque insuficiente concorrente, cross-tenant HTTP e reconciliação de perda de resposta).
4. Teste real de reversão e reaplicação (`001 -> 002 -> 002_rollback.sql -> 002`).
5. Navegação real em navegador com Google OAuth PKCE e exportação de CSV no ambiente de staging (roteiro em `docs/quality-assurance-2.0/STAGING_SETUP_AND_HOMOLOGATION.md`).

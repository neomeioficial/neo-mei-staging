# NEO MEI — Roadmap de Correções (QA 2.0)

Este roteiro organiza a correção dos 16 achados da auditoria Antigravity QA 1.0 em **4 etapas sequenciais**, com validação e aprovação obrigatória entre cada etapa.

---

## Etapa 1 — Segurança e Integridade *(CONCLUÍDA NO CÓDIGO — AGUARDANDO INTEGRAÇÃO SQL 002)*
**Objetivo**: Eliminar todos os riscos bloqueantes de integridade financeira, vazamento/alteração indevida de dados e segurança de exportação.

- **BUG-001 (P1)**: Prevenção de duplicidade financeira (trava síncrona no frontend + chave idempotente estável por tentativa + idempotência obrigatória no banco + `rpc_delete_transaction` idempotente).
- **BUG-003 (P1)**: Separação entre preferências do cliente e suporte institucional da plataforma (`platform_settings`), editável exclusivamente pelo MASTER com auditoria.
- **BUG-005 (P1)**: Proteção centralizada contra CSV Formula Injection em `exportService.ts`, cobrindo todos os 8 módulos exportadores.
- **BUG-006 (P2 -> P1/P2)**: Restrição de permissões `UPDATE` por coluna (`REVOKE/GRANT UPDATE`) e triggers de proteção de colunas sensíveis em `companies`, `customers`, `user_profiles` e tabelas multi-tenant + `rpc_master_update_company_status`.
- **Artefatos entregues**: Migração incremental `002_qa2_phase1_security_integrity.sql`, verificação `002_phase1_post_install_checks.sql`, 12 novos testes automatizados (incluindo cenário financeiro de 9 etapas) e documentação QA 2.0.

---

## Etapa 2 — Performance e Estabilidade *(PLANEJADA — AGUARDANDO APROVAÇÃO)*
**Objetivo**: Reduzir drasticamente requisições redundantes ao Supabase e eliminar falhas operacionais em ações de cancelamento e exportação PDF.

- **BUG-004 (P1)**: Otimizar `AppContext.tsx` e `SupabaseRepository.ts` para eliminar refetch integral e consultas triplicadas a `official_fiscal_parameters_by_year`.
- **BUG-002 (P2)**: Alinhar a UI de `TransactionsLedgerPage.tsx` para não oferecer cancelamento direto em lançamentos já liquidados/parciais sem estorno prévio.
- **BUG-008 (P2)**: Tornar `exportStructuredReportToPdf` resiliente usando ciclo de impressão (`afterprint` + fallback seguro) sem remoção prematura de iframe.

---

## Etapa 3 — Usabilidade, Acessibilidade e Consistência Visual *(PLANEJADA)*
**Objetivo**: Garantir experiência impecável em todas as resoluções (375px a 1440px), acessibilidade por teclado e datas/moedas consistentes no fuso brasileiro.

- **BUG-007 (P2)**: Eliminar overflow horizontal em `1024px` ajustando `min-w-0` em `<main>` e containers responsivos.
- **BUG-009 (P2)**: Validação inline por campo com foco automático e atributos `aria-invalid`/`aria-describedby`.
- **BUG-010 (P2)**: Reposicionamento seguro do `ToastContainer` sem sobrepor botões em mobile.
- **BUG-011 (P3)**: Corrigir recorte do eixo Y nos gráficos do Dashboard (`margin.left`).
- **BUG-012 (P3)**: Fechamento de modais/dropdowns via `Escape`, IDs únicos via `useId()`, reset de scroll entre módulos e área de toque adequada em tabelas.
- **BUG-013 (P3)**: Centralizar helper de data local (substituindo `toISOString().slice(0, 10)` UTC) e padronizar `formatBRL` em toasts.

---

## Etapa 4 — Hardening, Arquitetura e QA Contínuo *(PLANEJADA)*
**Objetivo**: Elevar segurança defensiva, performance de banco e manutenibilidade para escala comercial.

- **BUG-014 (P3)**: Migração `003` com `FORCE ROW LEVEL SECURITY`, índices compostos de FK, auditoria em `rpc_set_platform_master_status` e headers CSP/HSTS em `public/_headers`.
- **BUG-015 (P4)**: Modularização segura de `AppContext`/`TransactionsLedgerPage`, remoção de `any` no `SupabaseRepository` e remoção de anos fixos.
- **BUG-016 (P4)**: Rotina TTL para limpeza de `idempotency_requests` e ampliação da suíte de testes de regressão.

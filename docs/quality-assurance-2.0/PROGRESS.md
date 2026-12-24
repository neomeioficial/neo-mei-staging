# NEO MEI — Acompanhamento de Progresso (QA 2.0)

Última atualização: 21/12/2026 (Revisão Complementar QA 2.0.1)  
Etapa ativa: **Etapa 1 — Segurança e Integridade (Revisada em QA 2.0.1)** — aguardando revisão e autorização do responsável antes de publicar o frontend (Fase A), executar a migração `002` (Fase B) ou iniciar a Etapa 2.

## Status Geral das Etapas

| Etapa | Foco | Itens | Status da Etapa |
|---|---|---|---|
| Etapa 1 | Segurança e Integridade | BUG-001, BUG-003, BUG-005, BUG-006 | **Revisão QA 2.0.1 concluída — aguardando autorização para Fase A/B** |
| Etapa 2 | Performance e Estabilidade | BUG-004, BUG-002, BUG-008 | **Pendente (aguardando aprovação)** |
| Etapa 3 | Usabilidade e Consistência Visual | BUG-007, BUG-009, BUG-010, BUG-011, BUG-012, BUG-013 | **Pendente** |
| Etapa 4 | Hardening, Arquitetura e QA | BUG-014, BUG-015, BUG-016 | **Pendente** |

---

## Classificação Individual dos 16 Problemas

| ID | Severidade | Etapa | Resumo | Status Atual |
|---|---|---|---|---|
| `BUG-001` | P1 | Etapa 1 | Duplicidade financeira (trava síncrona + cross-tab/reload + idempotência obrigatória nas 9 RPCs + estoque atômico) | **Corrigido e revisado (QA 2.0.1), aguardando homologação SQL/Deploy** |
| `BUG-002` | P2 | Etapa 2 | Cancelamento visível em lançamentos já liquidados | **Pendente** |
| `BUG-003` | P1 | Etapa 1 | Edição indevida do canal institucional de suporte | **Corrigido e revisado (QA 2.0.1), aguardando homologação SQL/Deploy** |
| `BUG-004` | P1 | Etapa 2 | Refetch integral e consultas duplicadas no `AppContext` | **Pendente** |
| `BUG-005` | P1 | Etapa 1 | CSV Formula Injection em exportações (incl. controle C0/DEL) | **Corrigido e validado** |
| `BUG-006` | P2 (reav. P1/P2) | Etapa 1 | Proteção de colunas sensíveis (INSERT/UPDATE/UPSERT + recálculo `total_billed_cents` + sync e-mail auth) | **Corrigido e revisado (QA 2.0.1), aguardando homologação SQL/Deploy** |
| `BUG-007` | P2 | Etapa 3 | Overflow horizontal em 1024px com sidebar expandida | **Pendente** |
| `BUG-008` | P2 | Etapa 2 | PDF via iframe oculto com timeout fixo de 1500ms | **Pendente** |
| `BUG-009` | P2 | Etapa 3 | Validação visual por campo e acessibilidade em formulários | **Pendente** |
| `BUG-010` | P2 | Etapa 3 | Posicionamento de Toasts em mobile | **Pendente** |
| `BUG-011` | P3 | Etapa 3 | Recorte do eixo Y nos gráficos do Dashboard | **Pendente** |
| `BUG-012` | P3 | Etapa 3 | Escape em modais/dropdowns, IDs únicos, scroll e área de toque | **Pendente** |
| `BUG-013` | P3 | Etapa 3 | Formatação monetária em toasts e uso de data local vs UTC | **Pendente** |
| `BUG-014` | P3 | Etapa 4 | `FORCE RLS`, índices compostos, auditoria e headers CSP/HSTS | **Pendente** |
| `BUG-015` | P4 | Etapa 4 | Modularização, remoção de `any` e anos dinâmicos | **Pendente** |
| `BUG-016` | P4 | Etapa 4 | Cobertura de testes (+15 já feitos na Etapa 1 / QA 2.0.1) e TTL de idempotência | **Pendente** |

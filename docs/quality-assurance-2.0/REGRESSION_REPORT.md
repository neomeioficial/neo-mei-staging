# NEO MEI — Relatório de Regressão (QA 2.0 — Etapa 1)

Data: 21/12/2026  
Escopo validado: Preservação integral de módulos, regras financeiras, layout e compatibilidade após correções de `BUG-001`, `BUG-003`, `BUG-005` e `BUG-006`.

---

## 1. Cenário Financeiro Obrigatório (9 Etapas)

Executado de ponta a ponta contra o `DemoStorageRepository` (com idempotência real ativa) + `calculatePeriodFinancialSummary` em `src/services/financial/idempotencySecurity.test.ts`:

| Etapa | Operação executada | Resultado esperado | Resultado obtido |
|---|---|---|---|
| 0 | Onboarding idempotente (replay incluído) com saldo inicial `R$ 10.000,00` | 1 empresa criada sem duplicidade | **OK** |
| 1 | Receita imediata `+R$ 1.500,00` | Caixa `R$ 11.500,00`, Faturamento `R$ 1.500,00` | **OK** |
| 2 | Despesa imediata `-R$ 350,00` | Caixa `R$ 11.150,00` | **OK** |
| 3 | Receita pendente `R$ 2.000,00` | Contas a receber `R$ 2.000,00`, Faturamento `R$ 3.500,00` | **OK** |
| 4 | Despesa pendente `R$ 800,00` | Contas a pagar `R$ 800,00` | **OK** |
| 5 | Baixa parcial `+R$ 500,00` na receita pendente (com replay da mesma chave) | Status `parcial`, apenas 1 baixa registrada, Caixa `R$ 11.650,00` | **OK** |
| 6 | Tentativa de baixa excedente `+R$ 1.600,00` (saldo pendente `R$ 1.500,00`) | Rejeitada com erro claro | **OK** |
| 7 | Quitação restante `+R$ 1.500,00` na receita | Status `pago`, Contas a receber `R$ 0,00`, Caixa `R$ 13.150,00` | **OK** |
| 8 | Pagamento total `-R$ 800,00` na despesa pendente | Status `pago`, Contas a pagar `R$ 0,00`, Caixa `R$ 12.350,00` | **OK** |
| 9 | Estorno auditável da baixa de `R$ 800,00` com justificativa | Status reaberto `pendente`, Contas a pagar `R$ 800,00`, Caixa `R$ 13.150,00` | **OK** |

### Conferência Final Consolidada
- **Saldo em caixa**: `R$ 13.150,00` (esperado: `R$ 13.150,00`) — **APROVADO**
- **Faturamento anual (competência)**: `R$ 3.500,00` (esperado: `R$ 3.500,00`) — **APROVADO**
- **Contas a receber em aberto**: `R$ 0,00` (esperado: `R$ 0,00`) — **APROVADO**
- **Contas a pagar em aberto**: `R$ 800,00` (esperado: `R$ 800,00`) — **APROVADO**

---

## 2. Verificação de Preservação de Funcionalidades

- **Autenticação Google OAuth + PKCE e fluxo de Onboarding**: Preservados integralmente (agora com trava síncrona e idempotência).
- **Dashboard executivo e KPIs**: Preservados, incluindo ações rápidas de receita/despesa/cliente e baixas inline (agora sem risco de clique duplo).
- **Receitas, Despesas, Contas a Receber e Contas a Pagar**: Todas as abas, filtros, recorrências, baixas parciais/totais, históricos, estornos, cancelamentos e exclusões preservados.
- **Clientes (`ClientsPage.tsx`)**: Perfil financeiro calculado dinamicamente via `calculateCustomerFinancialProfile`, sem qualquer dependência de escrita manual em `customers.total_billed_cents`.
- **Produtos/Serviços e baixa de estoque**: Preservados, com proteção adicional para impedir dupla dedução de estoque em replay idempotente.
- **Fiscal/Tributário (DAS, DASN-SIMEI, IRPF), Faturamento Anual e Relatórios PDF/CSV**: Todos os 8 exportadores CSV preservados com BOM UTF-8, acentuação PT-BR, separador `;` e proteção contra injeção de fórmulas; exportação PDF preservada sem alterações de contrato (`PrintableReportPayload`).
- **Configurações > Preferências**: Preferências individuais do cliente (`defaultPeriod` com os 5 presets oficiais e `welcomeNoticeDismissed`) preservadas; apenas a edição indevida do canal institucional foi movida para o Painel MASTER.
- **Painel MASTER**: Seção administrativa preservada, acrescida do formulário dedicado para gestão do suporte institucional e da RPC auditável de status de empresas.
- **Identidade visual e layout**: Nenhuma mudança de paleta, tipografia, menu lateral ou estrutura visual foi introduzida nesta etapa.

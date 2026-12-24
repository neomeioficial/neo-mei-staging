# NEO MEI — Resultados de Testes e Verificações (QA 2.0.1 — Etapa 1 Revisada)

Data da execução: 21/12/2026  
Ambiente de verificação automatizada: Sandbox local (Node.js + `tsx --test` + TypeScript `tsc --noEmit` + Vite `build` + `npm audit`)

---

## 1. Resumo dos Comandos Executados

| Verificação | Comando | Resultado | Observações |
|---|---|---|---|
| Testes automatizados | `npm test` | **PASSOU (36/36)** | 0 falhas, 0 ignorados (+3 novos testes na Revisão QA 2.0.1) |
| Verificação de tipos | `npm run lint` (`tsc --noEmit`) | **PASSOU (0 erros)** | Código TypeScript 100% íntegro |
| Build de produção | `npm run build` (`vite build`) | **PASSOU** | Bundle estático compilado sem erros |
| Auditoria de dependências | `npm audit --audit-level=moderate` | **PASSOU (0 vulnerabilidades)** | Nenhuma dependência vulnerável ou paga adicionada |

---

## 2. Detalhamento da Suíte `npm test` (36/36 Aprovados)

### `src/services/export/exportService.test.ts` (5 testes — BUG-005)
1. `BUG-005: neutraliza payloads clássicos de CSV Formula Injection (=, +, -, @, TAB, CR, LF)` — **OK**
2. `BUG-005 (QA 2.0.1): neutraliza caracteres de controle C0/DEL, invisíveis Unicode e textos iniciados por sinais matemáticos` — **OK**
3. `BUG-005: preserva números negativos e positivos legítimos sem quebrar fórmulas numéricas em planilhas` — **OK**
4. `BUG-005: preserva acentuação, delimitadores (;), aspas duplas e quebras de linha com escape RFC 4180` — **OK**
5. `BUG-005: buildCsvContent aplica BOM UTF-8, delimitador ponto-e-vírgula, CRLF e sanitiza cabeçalhos e células` — **OK**

### `src/services/financial/financialCalculationService.test.ts` (10 testes — Motor Financeiro)
6–15. Saldo inicial, baixa parcial/total, bloqueio de excesso, estorno, cancelamento, recorrências, precificação (margem vs markup), linha de receita, faturamento anual proporcional, fluxo de caixa realizado vs projetado, ficha de cliente e salvaguarda IRPF — **OK (10/10)**

### `src/services/financial/idempotencySecurity.test.ts` (10 testes — BUG-001, BUG-003, BUG-006, 9 Etapas, SQL 002)
16. `BUG-001: bloqueia 10 cliques concorrentes no mesmo ciclo de evento e executa apenas 1 vez` — **OK**
17. `BUG-001: retry após falha de rede reutiliza exatamente a mesma idempotencyKey; alteração de payload rotaciona a chave` — **OK**
18. `BUG-001 (QA 2.0.1): recarregamento durante operação pendente e envio simultâneo em duas abas reutilizam a mesma chave; após TTL ou sucesso rotaciona` — **OK**
19. `BUG-001: canonicalStringify normaliza ordem de chaves de objetos` — **OK**
20. `BUG-001 (QA 2.0.1): baixa de estoque é atômica com a idempotência (replay nunca desconta estoque 2x) e totalBilled do cliente sincroniza automaticamente` — **OK**
21. `BUG-001: repositório rejeita duplicidade no replay da mesma chave, bloqueia colisão de payload e permite 2 lançamentos intencionais iguais` — **OK**
22. `BUG-003: suporte institucional padrão é neomeioficial@gmail.com, cliente não altera via preferences e MASTER valida URL/email` — **OK**
23. `BUG-006: updateCompany/addCustomer/updateCustomer bloqueiam mutação indevida de status, onboardingCompleted, openingBalance e totalBilled` — **OK**
24. `Regressão financeira obrigatória (9 etapas): saldo inicial -> receitas/despesas -> baixa parcial -> bloqueio excesso -> quitação -> estorno` — **OK**
25. `Migração 002 (QA 2.0.1): garante ausência de pg_catalog.current_user e presença de todas as proteções estruturais, idempotência obrigatória, UPSERT e reload PostgREST` — **OK**

### `src/services/persistence/storageMigration.test.ts` (3 testes — Persistência Local)
26–28. Migração automática de chaves legadas `mei_pro_2027_*` para `neo_mei_*`, prioridade e limpeza — **OK (3/3)**

### `src/services/persistence/supabaseClient.test.ts` (8 testes — Configuração Supabase)
29–36. Validação de chave Publishable `sb_publishable_*`, bloqueio de `service_role`/`sb_secret_*`, bloqueio de fallback silencioso em produção e tradução de erros — **OK (8/8)**

---

## 3. Limitações Explícitas do Ambiente Sandbox (Transparência Obrigatória)

As verificações abaixo **NÃO podem ser executadas neste sandbox isolado** e, portanto, a migração `002` **NÃO é declarada homologada** apenas com base em validação estática e testes unitários:

1. **Execução real em PostgreSQL/Supabase da migração `002` e do script `002_phase1_post_install_checks.sql`**:
   - Este sandbox não dispõe de instância PostgreSQL do Supabase nem de acesso privilegiado (`service_role` / SQL Editor) ao banco real.
   - A homologação da migração `002` depende obrigatoriamente da execução manual no SQL Editor do Supabase (após a Fase A do deploy coordenado) e da aprovação integral do script `002_phase1_post_install_checks.sql`.
2. **Validação E2E em navegador real no ambiente publicado (`https://neo-mei.pages.dev`)**:
   - Requer autenticação Google OAuth real, conta cliente e conta MASTER sobre o banco atualizado com a `002`.

Classificação rigorosa atual:
- `BUG-005`: **Corrigido e validado** (100% client-side, 5 testes dedicados aprovados).
- `BUG-001`, `BUG-003`, `BUG-006`: **Corrigido e revisado (QA 2.0.1), aguardando autorização e homologação no Supabase/Cloudflare**.

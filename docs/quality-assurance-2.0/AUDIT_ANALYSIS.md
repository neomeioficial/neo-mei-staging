# NEO MEI — Análise e Inventário Completo da Auditoria QA 1.0 (QA 2.0)

- **Baseline auditado**: Commit `a88fa54` (`docs: fix Supabase project URL typo in deployment guide`) · Ambiente `https://neo-mei.pages.dev`
- **Auditoria original**: Antigravity QA 1.0 (21/12/2026) — 17 rotas, 330 interações reais, 6 resoluções, 9 etapas financeiras aprovadas, 16 achados (0 P0, 4 P1, 6 P2, 4 P3, 2 P4).
- **Escopo implementado até o momento**: Exclusivamente **Etapa 1 — Segurança e Integridade** (`BUG-001`, `BUG-003`, `BUG-005`, `BUG-006`). Os itens das Etapas 2, 3 e 4 foram inventariados, confirmados no código e mantidos intactos aguardando aprovação.

---

## Inventário Detalhado dos 16 Problemas

### BUG-001 — Duplicidade financeira em submissões concorrentes e retentativas
- **ID**: `BUG-001`
- **Título**: Ausência de trava síncrona de submissão e idempotência opcional em operações financeiras
- **Severidade original**: P1
- **Severidade reavaliada**: P1 (Crítico comercial — risco direto de duplicar receitas, despesas, baixas e estornos)
- **Módulo/Área**: Financeiro (`TransactionsLedgerPage`, `DashboardPage`, `SettingsPage`, `OnboardingPage`, `Primitives`, `AppContext`, `SupabaseRepository`, `DemoStorageRepository`, PostgreSQL RPCs)
- **Causa raiz técnica confirmada no código**:
  1. Os formulários e modais financeiros não possuíam trava síncrona (`useRef` / mutex no mesmo tick) nem estado visual de carregamento durante a requisição, permitindo disparos simultâneos por duplo clique ou tecla Enter repetida.
  2. Em caso de falha de rede ou timeout com resposta perdida, novas chaves de idempotência eram geradas a cada chamada dentro do repositório em vez de preservar a mesma chave por intenção lógica do usuário.
  3. No banco (`001_neo_mei_initial_schema.sql`), `_idempotency_lookup` permitia `p_idempotency_key IS NULL`, e `rpc_delete_transaction` não aceitava chave de idempotência.
- **Arquivos envolvidos**: `src/services/financial/idempotencyController.ts`, `src/hooks/useIdempotentSubmission.ts`, `src/components/ui/Primitives.tsx`, `src/contexts/AppContext.tsx`, `src/services/persistence/DataRepository.ts`, `src/services/persistence/SupabaseRepository.ts`, `src/services/persistence/DemoStorageRepository.ts`, `src/pages/client/TransactionsLedgerPage.tsx`, `src/pages/client/DashboardPage.tsx`, `src/pages/client/SettingsPage.tsx`, `src/pages/auth/OnboardingPage.tsx`, `supabase/migrations/002_qa2_phase1_security_integrity.sql`
- **Impacto para o usuário/negócio**: Lançamentos duplicados distorcem caixa, faturamento anual MEI e limites fiscais, exigindo estorno manual.
- **Estratégia de correção**: Trava síncrona no frontend + chave de idempotência estável por tentativa lógica (reutilizada em retry após erro, rotacionada em sucesso/reset/alteração de conteúdo) + preservação dos campos em erro + idempotência obrigatória no banco via migração `002` + `rpc_delete_transaction` idempotente.
- **Critério de validação**: 10 cliques simultâneos geram apenas 1 execução; retry após erro reutiliza a mesma chave sem duplicar; mesma chave com payload diferente é rejeitada; dois lançamentos intencionalmente iguais com chaves distintas funcionam normalmente; script SQL `002_phase1_post_install_checks.sql` aprovado no Supabase.
- **Etapa / Status**: Etapa 1 — **Corrigido, aguardando integração** (código e testes unitários validados; aguarda execução manual da migração `002` no Supabase).

---

### BUG-002 — Botão "Cancelar lançamento" exibido para lançamentos já liquidados
- **ID**: `BUG-002`
- **Título**: Ação de cancelamento visível na tabela quando o lançamento já possui baixas ativas
- **Severidade original**: P2
- **Severidade reavaliada**: P2 (UX inconsistente; o banco já bloqueia o cancelamento, gerando erro evitável)
- **Módulo/Área**: Financeiro (`TransactionsLedgerPage`)
- **Causa raiz técnica confirmada no código**: Em `src/pages/client/TransactionsLedgerPage.tsx` (linhas ~990–1000), o botão de cancelamento é renderizado sempre que `!isCancelled`, sem verificar `paidAmount === 0`.
- **Arquivos envolvidos**: `src/pages/client/TransactionsLedgerPage.tsx`
- **Impacto para o usuário/negócio**: O usuário clica em cancelar um lançamento pago ou parcial, preenche motivo e recebe erro exigindo estorno prévio.
- **Estratégia de correção**: Exibir cancelamento apenas quando `paidAmount === 0`, ou desabilitar com tooltip explicativo orientando o estorno prévio no histórico de baixas.
- **Critério de validação**: Lançamentos `pago`/`parcial` não permitem acionar cancelamento direto sem estorno; lançamentos sem baixa mantêm cancelamento auditável.
- **Etapa / Status**: Etapa 2 — **Pendente**.

---

### BUG-003 — Edição indevida do canal institucional de suporte pelo cliente
- **ID**: `BUG-003`
- **Título**: Cliente conseguia sobrescrever o canal de suporte institucional da plataforma em Configurações > Preferências
- **Severidade original**: P1
- **Severidade reavaliada**: P1 (Segurança e integridade de marca/suporte — risco de phishing ou perda do canal oficial `neomeioficial@gmail.com`)
- **Módulo/Área**: Configurações, Ajuda, Painel MASTER, Banco de Dados (`companies.preferences` vs `platform_settings`)
- **Causa raiz técnica confirmada no código**: `CompanyPreferences` armazenava `supportChannelLabel` e `supportChannelContact` por empresa, com inputs editáveis em `SettingsPage.tsx` (Aba Preferências) lidos diretamente em `HelpPage.tsx`.
- **Arquivos envolvidos**: `src/types/domain.ts`, `src/pages/client/SettingsPage.tsx`, `src/pages/client/HelpPage.tsx`, `src/pages/master/MasterConsolePage.tsx`, `src/contexts/AppContext.tsx`, `src/services/persistence/DataRepository.ts`, `src/services/persistence/SupabaseRepository.ts`, `src/services/persistence/DemoStorageRepository.ts`, `supabase/migrations/002_qa2_phase1_security_integrity.sql`
- **Impacto para o usuário/negócio**: Clientes podiam adulterar o e-mail de suporte oficial exibido na Central de Ajuda; falta de governança centralizada pelo MASTER.
- **Estratégia de correção**: Criar tabela singleton `public.platform_settings` (default `Suporte NEO MEI` / `neomeioficial@gmail.com`) com RLS somente leitura para usuários ativos autenticados e mutação exclusiva via `rpc_master_update_platform_support_settings` (validando e-mail e URL `https://` com log em `audit_logs`); remover inputs do cliente em `SettingsPage.tsx`; atualizar `HelpPage.tsx` para leitura institucional; adicionar painel dedicado no `MasterConsolePage.tsx`; bloquear gravação de chaves institucionais em `companies.preferences` por trigger no PostgreSQL.
- **Critério de validação**: Cliente visualiza o suporte institucional apenas em modo leitura; tentativa direta de gravar `supportChannelContact` em `companies.preferences` é rejeitada/ignorada; MASTER atualiza o canal com validação e auditoria.
- **Etapa / Status**: Etapa 1 — **Corrigido, aguardando integração** (aguarda execução manual da migração `002` no Supabase).

---

### BUG-004 — Refetch excessivo e duplicado no AppContext após cada mutação
- **ID**: `BUG-004`
- **Título**: Recarga integral do workspace e consultas redundantes a cada operação
- **Severidade original**: P1
- **Severidade reavaliada**: P1 (Performance e escalabilidade — alto consumo de cota no plano gratuito Supabase e latência percebida)
- **Módulo/Área**: Estado global / Persistência (`AppContext.tsx`, `SupabaseRepository.ts`)
- **Causa raiz técnica confirmada no código**: Em `src/contexts/AppContext.tsx` (linhas ~343–388), `refreshWorkspace` recarrega lista de empresas, parâmetros fiscais globais, suporte institucional, comunicados e todo o workspace completo a cada mutação. Adicionalmente, `official_fiscal_parameters_by_year` é consultada múltiplas vezes no carregamento inicial.
- **Arquivos envolvidos**: `src/contexts/AppContext.tsx`, `src/services/persistence/SupabaseRepository.ts`
- **Impacto para o usuário/negócio**: Lentidão em cada ação financeira e multiplicação desnecessária de requisições HTTP ao Supabase.
- **Estratégia de correção**: Separar recarga de metadados globais da atualização incremental do workspace, eliminar consultas duplicadas e atualizar estado local de forma consistente a partir do retorno das RPCs.
- **Critério de validação**: Redução mensurável (>60%) de chamadas de rede após mutações financeiras sem divergência de saldo ou status.
- **Etapa / Status**: Etapa 2 — **Pendente**.

---

### BUG-005 — CSV Formula Injection em exportações
- **ID**: `BUG-005`
- **Título**: Células iniciadas por `=`, `+`, `-`, `@`, TAB ou CR eram exportadas sem neutralização em arquivos CSV
- **Severidade original**: P1
- **Severidade reavaliada**: P1 (Segurança — execução de fórmulas maliciosas ao abrir relatórios CSV no Excel/LibreOffice/Calc)
- **Módulo/Área**: Serviço de exportação (`exportService.ts`) e todos os 8 módulos exportadores (`SettingsPage`, `CashFlowPage`, `ClientsPage`, `CatalogPage`, `FiscalPage`, `ReportsPage`, `TransactionsLedgerPage`, `AnnualRevenuePage`)
- **Causa raiz técnica confirmada no código**: `exportRowsToCsv` em `src/services/export/exportService.ts` apenas aplicava escape de aspas/delimitadores sem neutralizar caracteres gatilho de fórmula. Verificado via `grep` que todos os 8 chamadores CSV do aplicativo utilizam centralmente `exportRowsToCsv`.
- **Arquivos envolvidos**: `src/services/export/exportService.ts`, `src/services/export/exportService.test.ts`
- **Impacto para o usuário/negócio**: Descrições ou nomes de clientes/produtos contendo `=HYPERLINK(...)`, `+CMD|...` ou `@SUM(...)` poderiam executar comandos ou phishing ao abrir o CSV em planilhas.
- **Estratégia de correção**: Implementar `sanitizeCsvCell`, `isSafeSignedNumberString`, `escapeCsvCell` e `buildCsvContent` neutralizando gatilhos de fórmula (incluindo precedidos por espaços em branco/TAB/CR/LF) com apóstrofo prefixado `'`, preservando números negativos/positivos legítimos (`-150,00`, `-1.250,50`, `+42`), tipos `number`, acentuação PT-BR, `;`, `"`, quebras de linha, UTF-8 BOM `\uFEFF` e CRLF `\r\n`.
- **Critério de validação**: Suíte automatizada `exportService.test.ts` validando todos os vetores de injeção, números legítimos e escape RFC 4180.
- **Etapa / Status**: Etapa 1 — **Corrigido e validado**.

---

### BUG-006 — Permissões amplas de UPDATE em colunas sensíveis no PostgreSQL
- **ID**: `BUG-006`
- **Título**: Papel `authenticated` possuía GRANT UPDATE amplo em colunas sensíveis de `companies`, `customers` e `user_profiles`
- **Severidade original**: P2
- **Severidade reavaliada**: P1/P2 (Segurança de dados no banco — defesa em profundidade contra chamadas diretas à PostgREST Data API)
- **Módulo/Área**: Banco de dados PostgreSQL / RLS / Repositórios (`002`, `SupabaseRepository`, `DemoStorageRepository`, `AppContext`)
- **Causa raiz técnica confirmada no código**: Na migração `001`, `GRANT UPDATE` em `companies`, `customers` e `user_profiles` abrangia a tabela inteira; `guard_company_protected_columns()` protegia `opening_balance_cents` e `opening_balance_date`, mas não bloqueava `status`, `onboarding_completed`, `owner_user_id`, `created_at` ou chaves institucionais em `preferences`; `customers.total_billed_cents` podia ser forjado em INSERT/UPDATE direto pelo cliente.
- **Arquivos envolvidos**: `supabase/migrations/002_qa2_phase1_security_integrity.sql`, `supabase/verification/002_phase1_post_install_checks.sql`, `src/services/persistence/SupabaseRepository.ts`, `src/services/persistence/DemoStorageRepository.ts`, `src/services/persistence/DataRepository.ts`, `src/contexts/AppContext.tsx`
- **Impacto para o usuário/negócio**: Usuário autenticado usando a Data API diretamente poderia tentar manipular `companies.status`, `onboarding_completed`, `customers.total_billed_cents` ou metadados imutáveis.
- **Estratégia de correção**: `REVOKE UPDATE` amplo + `GRANT UPDATE (<colunas_permitidas>)` explícito em 7 tabelas multi-tenant; reforço da trigger `guard_company_protected_columns()`; novas triggers `guard_customer_protected_columns()` e `guard_tenant_row_identity()`; criação da RPC exclusiva de MASTER `rpc_master_update_company_status(uuid, text, text)`; remoção de `status`/`total_billed_cents` das mutações comuns de cliente no `SupabaseRepository` e `DemoStorageRepository`.
- **Critério de validação**: Tentativas diretas de UPDATE em `companies.status`, `companies.onboarding_completed`, `companies.preferences` (chaves institucionais) e `customers.total_billed_cents` bloqueadas por privilégio e trigger; verificação transacional em `002_phase1_post_install_checks.sql` e testes unitários em `idempotencySecurity.test.ts`.
- **Etapa / Status**: Etapa 1 — **Corrigido, aguardando integração** (aguarda execução manual da migração `002` no Supabase).

---

### BUG-007 — Overflow horizontal em largura de 1024px com sidebar expandida
- **ID**: `BUG-007`
- **Título**: Quebra/overflow horizontal em telas `1024px` quando o menu lateral está expandido
- **Severidade original**: P2
- **Severidade reavaliada**: P2
- **Módulo/Área**: Layout (`ClientLayout.tsx`, tabelas e grids internos)
- **Causa raiz técnica confirmada no código (com nuance frente à auditoria QA 1.0)**: Divergência pontual verificada no código — o wrapper flex em `src/components/layout/ClientLayout.tsx:385` já possui `min-w-0`, porém o elemento `<main>` (linha 592) não possui `min-w-0` nem contenção `overflow-x-hidden`, permitindo que tabelas largas e barras de filtros ultrapassem o viewport a `1024px` (com sidebar de `252px`, sobram `772px` úteis).
- **Arquivos envolvidos**: `src/components/layout/ClientLayout.tsx`, páginas com tabelas amplas
- **Impacto para o usuário/negócio**: Barra de rolagem horizontal indesejada em notebooks compactos e tablets em paisagem.
- **Estratégia de correção**: Aplicar `min-w-0` e contenção horizontal adequada em `<main>` e containers de tabela, revisando breakpoints de filtros e cards em `1024px`.
- **Critério de validação**: Zero overflow horizontal (`scrollWidth <= clientWidth`) em 1024px, 1280px, 1440px, 768px e 390px.
- **Etapa / Status**: Etapa 3 — **Pendente**.

---

### BUG-008 — Impressão/PDF dependente de iframe oculto com timeout fixo de 1500ms
- **ID**: `BUG-008`
- **Título**: Exportação em PDF via iframe oculto pode remover o documento antes de o usuário concluir a impressão
- **Severidade original**: P2
- **Severidade reavaliada**: P2
- **Módulo/Área**: Exportação PDF (`exportService.ts`)
- **Causa raiz técnica confirmada no código**: `exportStructuredReportToPdf` (`src/services/export/exportService.ts`) agenda `window.setTimeout(..., 1500)` para remover o `iframe` logo após `print()`, podendo falhar em navegadores onde `print()` é assíncrono ou em dispositivos mais lentos.
- **Arquivos envolvidos**: `src/services/export/exportService.ts`
- **Impacto para o usuário/negócio**: PDF em branco ou diálogo de impressão abortado em determinados navegadores.
- **Estratégia de correção**: Aguardar carregamento completo do documento no iframe, usar evento `afterprint` com fallback seguro prolongado e limpeza robusta sem vazamento de nós no DOM.
- **Critério de validação**: Impressão/salvamento de PDF estável em Chrome, Edge, Firefox e Safari sem remoção prematura do iframe.
- **Etapa / Status**: Etapa 2 — **Pendente**.

---

### BUG-009 — Validação de formulários sem indicação visual por campo
- **ID**: `BUG-009`
- **Título**: Campos obrigatórios sem atributos `required`/`aria-invalid` e erro apenas em banner genérico
- **Severidade original**: P2
- **Severidade reavaliada**: P2
- **Módulo/Área**: Formulários financeiros e cadastros (`TransactionsLedgerPage.tsx`, `Primitives.tsx`, demais modais)
- **Causa raiz técnica confirmada no código**: Em `src/pages/client/TransactionsLedgerPage.tsx` (linhas ~1104–1140), inputs obrigatórios não possuem destaque visual de erro inline nem associação `aria-describedby` com mensagens específicas por campo.
- **Arquivos envolvidos**: `src/pages/client/TransactionsLedgerPage.tsx`, `src/components/ui/Primitives.tsx`
- **Impacto para o usuário/negócio**: Menor clareza ao corrigir formulários extensos com erro de preenchimento.
- **Estratégia de correção**: Adicionar destaque de borda/erro inline por campo, foco automático no primeiro campo inválido e atributos de acessibilidade (`aria-invalid`, `aria-describedby`).
- **Critério de validação**: Submissão inválida destaca visualmente os campos faltantes e posiciona o foco no primeiro campo com erro.
- **Etapa / Status**: Etapa 3 — **Pendente**.

---

### BUG-010 — Posicionamento de Toasts sobrepondo barra/botões em mobile
- **ID**: `BUG-010`
- **Título**: `ToastContainer` posicionado em `bottom-20` pode sobrepor ações inferiores em viewports mobile
- **Severidade original**: P2
- **Severidade reavaliada**: P2
- **Módulo/Área**: Feedback visual (`ToastContainer.tsx`)
- **Causa raiz técnica confirmada no código**: `src/components/ui/ToastContainer.tsx:12` usa `fixed bottom-20 sm:bottom-5 right-4 z-50`.
- **Arquivos envolvidos**: `src/components/ui/ToastContainer.tsx`
- **Impacto para o usuário/negócio**: Notificações podem cobrir botões de ação ou navegação em telas pequenas.
- **Estratégia de correção**: Reposicionar toasts com área segura (`top-4 right-4` em mobile ou `safe-area-inset`) com `pointer-events-none` no container e `pointer-events-auto` no card.
- **Critério de validação**: Toasts não bloqueiam botões de modal nem navegação inferior em 375px/390px.
- **Etapa / Status**: Etapa 3 — **Pendente**.

---

### BUG-011 — Recorte de rótulos do eixo Y nos gráficos do Dashboard
- **ID**: `BUG-011`
- **Título**: `margin={{ left: -12 }}` nos gráficos Recharts do Dashboard corta rótulos numéricos longos
- **Severidade original**: P3
- **Severidade reavaliada**: P3
- **Módulo/Área**: Dashboard (`DashboardPage.tsx`)
- **Causa raiz técnica confirmada no código**: `src/pages/client/DashboardPage.tsx` (linhas 554 e 637) define margem esquerda negativa `-12` em gráficos Recharts.
- **Arquivos envolvidos**: `src/pages/client/DashboardPage.tsx`
- **Impacto para o usuário/negócio**: Valores monetários no eixo Y aparecem parcialmente cortados à esquerda.
- **Estratégia de correção**: Ajustar `margin={{ left: 4 }}` e `width` adequado no `<YAxis>` com formatador compacto legível.
- **Critério de validação**: Rótulos do eixo Y 100% visíveis em todas as resoluções e faixas de valores (de R$ 100 a R$ 81.000).
- **Etapa / Status**: Etapa 3 — **Pendente**.

---

### BUG-012 — Acessibilidade de modais, dropdowns, scroll e área de toque em tabelas
- **ID**: `BUG-012`
- **Título**: Ausência de fechamento por `Escape` em modais/dropdowns, `id="modal-title"` duplicado, scroll não resetado ao trocar módulo e botões de tabela com 32px
- **Severidade original**: P3
- **Severidade reavaliada**: P3
- **Módulo/Área**: Primitivas de UI e Layout (`Primitives.tsx`, `ClientLayout.tsx`, tabelas)
- **Causa raiz técnica confirmada no código**: `Modal` em `src/components/ui/Primitives.tsx:245-278` não escuta tecla `Escape` e usa `id="modal-title"` estático; `ClientLayout.tsx` não fecha menus por `Escape` nem reseta o scroll ao mudar de módulo; botões de ação em linhas de tabela usam `h-8 w-8` (32px).
- **Arquivos envolvidos**: `src/components/ui/Primitives.tsx`, `src/components/layout/ClientLayout.tsx`, páginas com tabelas
- **Impacto para o usuário/negócio**: Usabilidade reduzida para navegação por teclado e toque em dispositivos móveis.
- **Estratégia de correção**: `useId()` para `aria-labelledby`, listener de `Escape` (respeitando bloqueio durante submit), reset de scroll em mudança de módulo e aumento de alvo de toque para mínimo 36–40px em mobile.
- **Critério de validação**: Navegação por teclado (`Tab`, `Escape`) funcional e zero IDs duplicados no DOM.
- **Etapa / Status**: Etapa 3 — **Pendente**.

---

### BUG-013 — Formatação monetária inconsistente em notificações e uso de data UTC
- **ID**: `BUG-013`
- **Título**: Valores sem separador de milhar em toasts e 25+ usos de `new Date().toISOString().slice(0, 10)` (UTC em vez de fuso local)
- **Severidade original**: P3
- **Severidade reavaliada**: P3 (Atenção especial para MEIs no Brasil entre 21h e 23h59 BRT, quando UTC já avançou para o dia seguinte)
- **Módulo/Área**: Formatadores, `AppContext.tsx` e páginas com data padrão "hoje"
- **Causa raiz técnica confirmada no código**: `src/contexts/AppContext.tsx:1217` formata valores com `toFixed(2).replace('.', ',')` sem separador de milhar (em vez de `formatBRL`), e há 25+ ocorrências de `new Date().toISOString().slice(0, 10)` espalhadas pelo frontend.
- **Arquivos envolvidos**: `src/domain/formatters.ts`, `src/contexts/AppContext.tsx` e páginas de módulos
- **Impacto para o usuário/negócio**: Lançamentos feitos após 21h (horário de Brasília) recebem data padrão do dia seguinte; notificações exibem `R$ 1500,00` em vez de `R$ 1.500,00`.
- **Estratégia de correção**: Criar helper central `getTodayLocalIsoDate()` baseado em data local e padronizar formatação de moeda com `formatBRL`.
- **Critério de validação**: Testes unitários validando data local após 21h BRT e formatação PT-BR consistente em 100% das mensagens.
- **Etapa / Status**: Etapa 3 — **Pendente**.

---

### BUG-014 — Hardening adicional de banco (`FORCE RLS`, índices compostos, auditoria) e headers HTTP
- **ID**: `BUG-014`
- **Título**: Ausência de `FORCE ROW LEVEL SECURITY`, índices compostos de FK, log em `rpc_set_platform_master_status` e cabeçalhos CSP/HSTS em `public/_headers`
- **Severidade original**: P3
- **Severidade reavaliada**: P3
- **Módulo/Área**: Banco de dados (migração futura `003`) e Cloudflare Pages (`public/_headers`)
- **Causa raiz técnica confirmada no código**: `001_neo_mei_initial_schema.sql` habilita RLS sem `FORCE ROW LEVEL SECURITY`, não possui índices compostos `(company_id, customer_id)`, `(company_id, catalog_item_id)` e `(company_id, reversed_settlement_id)`, e `rpc_set_platform_master_status` não registra em `audit_logs`. `public/_headers` não define `Content-Security-Policy` nem `Strict-Transport-Security`.
- **Arquivos envolvidos**: `supabase/migrations/003_qa2_phase4_hardening.sql` (planejado), `public/_headers`
- **Impacto para o usuário/negócio**: Hardening preventivo de segurança e performance em crescimento de base.
- **Estratégia de correção**: Aplicar migração incremental `003` dedicada na Etapa 4 e adicionar cabeçalhos CSP/HSTS compatíveis com Supabase e Google OAuth em `public/_headers`.
- **Critério de validação**: Headers validados em preview Cloudflare Pages sem bloquear OAuth/Supabase; índices e `FORCE RLS` confirmados em verificação pós-migração.
- **Etapa / Status**: Etapa 4 — **Pendente**.

---

### BUG-015 — Dívida técnica de manutenibilidade (`AppContext`, `TransactionsLedgerPage`, `any`, anos fixos)
- **ID**: `BUG-015`
- **Título**: Componentes monolíticos, contexto sem memoização, tipagens `any` no `SupabaseRepository` e lista estática de anos
- **Severidade original**: P4
- **Severidade reavaliada**: P4
- **Módulo/Área**: Arquitetura frontend (`AppContext.tsx`, `TransactionsLedgerPage.tsx`, `SupabaseRepository.ts`, `SettingsPage.tsx`)
- **Causa raiz técnica confirmada no código**: `AppContext.tsx` supera 1.800 linhas com valor de contexto não memoizado; `TransactionsLedgerPage.tsx` possui ~1.700 linhas; `SupabaseRepository.ts` usa `any` em mappers; anos `2025/2026/2027` estão fixos em `SettingsPage.tsx:837-839` e `2027` em `SupabaseRepository.ts:1204`.
- **Arquivos envolvidos**: `src/contexts/AppContext.tsx`, `src/pages/client/TransactionsLedgerPage.tsx`, `src/services/persistence/SupabaseRepository.ts`, `src/pages/client/SettingsPage.tsx`
- **Impacto para o usuário/negócio**: Maior custo de manutenção e re-renders desnecessários.
- **Estratégia de correção**: Refatoração cirúrgica na Etapa 4 sem alterar comportamento nem layout, substituindo `any` por tipos explícitos, memoizando contexto e derivando anos dinamicamente.
- **Critério de validação**: `tsc --noEmit`, `npm test` e `npm run build` verdes sem alteração visual.
- **Etapa / Status**: Etapa 4 — **Pendente**.

---

### BUG-016 — Cobertura de testes automatizados e limpeza periódica de `idempotency_requests`
- **ID**: `BUG-016`
- **Título**: Cobertura limitada de testes automatizados (21 testes na baseline) e ausência de rotina de limpeza TTL em `idempotency_requests`
- **Severidade original**: P4
- **Severidade reavaliada**: P4
- **Módulo/Área**: Qualidade / Testes / Manutenção de banco
- **Causa raiz técnica confirmada no código**: Na baseline `a88fa54`, havia apenas 21 testes unitários e nenhuma suíte E2E ou rotina documentada de expiração de `idempotency_requests`. Na Etapa 1, a suíte unitária já foi expandida para **33 testes** cobrindo BUG-001, BUG-003, BUG-005, BUG-006 e o cenário financeiro completo de 9 etapas.
- **Arquivos envolvidos**: `src/**/*.test.ts`, rotina TTL em migração futura `003`
- **Impacto para o usuário/negócio**: Risco de regressão silenciosa em futuras evoluções e crescimento contínuo da tabela `idempotency_requests`.
- **Estratégia de correção**: Expandir testes por etapa e adicionar função/política de expurgo TTL (>30 dias) na Etapa 4.
- **Critério de validação**: Cobertura contínua verde em `npm test` e limpeza segura sem afetar chaves recentes.
- **Etapa / Status**: Etapa 4 — **Pendente** (parcialmente endereçado com +12 testes na Etapa 1).

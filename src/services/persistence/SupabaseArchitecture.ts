/**
 * Arquitetura de integração futura com Supabase (PostgreSQL + Auth + RLS).
 *
 * Segurança obrigatória na etapa de integração real:
 * 1. Utilizar apenas `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (chave pública) no cliente.
 * 2. NUNCA expor `SUPABASE_SERVICE_ROLE_KEY` ou credenciais administrativas no front-end.
 * 3. Aplicar Row Level Security (RLS) em todas as tabelas filtrando por `company_id`
 *    vinculado a `company_memberships (user_id = auth.uid())`.
 * 4. Separar o acesso MASTER via JWT claims verificadas exclusivamente no back-end / Edge Functions.
 * 5. Não conceder ao MASTER acesso indiscriminado a lançamentos ou saldos financeiros dos clientes.
 */

export interface SupabaseIntegrationChecklistItem {
  id: string;
  area: string;
  requirement: string;
  status: 'preparado_arquitetura' | 'proxima_etapa';
  details: string;
}

export interface SupabaseTableBlueprint {
  tableName: string;
  tenantScope: 'company_id + RLS' | 'auth.uid()' | 'backend_master_only';
  purpose: string;
  keyColumns: string[];
}

export const SUPABASE_TABLE_BLUEPRINT: SupabaseTableBlueprint[] = [
  {
    tableName: 'companies',
    tenantScope: 'company_id + RLS',
    purpose: 'Cadastro multiempresa, cor principal, saldo inicial auditado e preferências.',
    keyColumns: ['id', 'owner_user_id', 'trade_name', 'cnpj', 'opening_balance_cents', 'opening_balance_date'],
  },
  {
    tableName: 'company_memberships',
    tenantScope: 'auth.uid()',
    purpose: 'Vínculo entre usuários autenticados e empresas (base de todas as políticas RLS).',
    keyColumns: ['company_id', 'user_id', 'role', 'created_at'],
  },
  {
    tableName: 'transactions',
    tenantScope: 'company_id + RLS',
    purpose: 'Receitas e despesas (competência, vencimento, recorrência e cancelamento).',
    keyColumns: ['id', 'company_id', 'type', 'amount_cents', 'competence_date', 'due_date', 'recurrence_key', 'status'],
  },
  {
    tableName: 'transaction_settlements',
    tenantScope: 'company_id + RLS',
    purpose: 'Baixas parciais/totais e estornos auditáveis com justificativa obrigatória.',
    keyColumns: ['id', 'company_id', 'transaction_id', 'amount_cents', 'settlement_date', 'is_reversal', 'reason'],
  },
  {
    tableName: 'customers',
    tenantScope: 'company_id + RLS',
    purpose: 'Cadastro de clientes e base para ficha financeira e inadimplência.',
    keyColumns: ['id', 'company_id', 'name', 'document_number', 'phone', 'email', 'status'],
  },
  {
    tableName: 'catalog_items',
    tenantScope: 'company_id + RLS',
    purpose: 'Produtos e serviços com controle de estoque opcional restrito a produtos.',
    keyColumns: ['id', 'company_id', 'type', 'sku', 'unit_cost_cents', 'sale_price_cents', 'track_stock'],
  },
  {
    tableName: 'pricing_simulations',
    tenantScope: 'company_id + RLS',
    purpose: 'Simulações salvas de margem de lucro, markup e cenários de preço.',
    keyColumns: ['id', 'company_id', 'catalog_item_id', 'suggested_price_cents', 'markup_percent'],
  },
  {
    tableName: 'fiscal_parameters_by_year',
    tenantScope: 'company_id + RLS',
    purpose: 'Parâmetros fiscais versionados por exercício (sem inventar regras de 2027).',
    keyColumns: ['company_id', 'reference_year', 'annual_limit_cents', 'is_officially_validated', 'official_source'],
  },
  {
    tableName: 'fiscal_obligations',
    tenantScope: 'company_id + RLS',
    purpose: 'Controle de guias DAS mensais e obrigações anuais DASN-SIMEI.',
    keyColumns: ['id', 'company_id', 'category', 'competence', 'due_date', 'estimated_amount_cents', 'status'],
  },
  {
    tableName: 'irpf_year_records',
    tenantScope: 'company_id + RLS',
    purpose: 'Retiradas do titular, distribuição de lucros, questionário e checklists do IRPF.',
    keyColumns: ['company_id', 'year', 'owner_withdrawals_cents', 'profit_distributions_cents', 'has_formal_accounting'],
  },
  {
    tableName: 'audit_logs',
    tenantScope: 'company_id + RLS',
    purpose: 'Trilha de auditoria para alterações de saldo inicial, estornos e cancelamentos.',
    keyColumns: ['id', 'company_id', 'actor_user_id', 'entity_type', 'action', 'reason', 'created_at'],
  },
  {
    tableName: 'platform_announcements',
    tenantScope: 'backend_master_only',
    purpose: 'Comunicados operacionais NeoDigital gerenciados exclusivamente via Edge Function MASTER.',
    keyColumns: ['id', 'title', 'audience', 'active', 'published_at'],
  },
];

export const SUPABASE_READINESS_CHECKLIST: SupabaseIntegrationChecklistItem[] = [
  {
    id: 'rls-company-isolation',
    area: 'Isolamento Multi-Tenant (RLS)',
    requirement: 'Todas as entidades de negócio possuem chave explícita companyId',
    status: 'preparado_arquitetura',
    details:
      'Transações, baixas, clientes, catálogo, simulações, obrigações fiscais e IRPF já trafegam escopados por companyId no contrato DataRepository.',
  },
  {
    id: 'repo-abstraction',
    area: 'Desacoplamento de Persistência',
    requirement: 'Interface DataRepository separada da camada de componentes React',
    status: 'preparado_arquitetura',
    details:
      'Substituir DemoStorageRepository por SupabaseRepository não exige reescrever páginas ou regras de cálculo financeiro.',
  },
  {
    id: 'cent-precision',
    area: 'Precisão Financeira',
    requirement: 'Aritmética centralizada em centavos inteiros no motor de cálculos',
    status: 'preparado_arquitetura',
    details:
      'Compatível com colunas INTEGER/BIGINT (*_cents) no PostgreSQL, eliminando imprecisões de ponto flutuante.',
  },
  {
    id: 'no-private-keys',
    area: 'Segurança e Segregação MASTER',
    requirement: 'Zero chaves administrativas no front-end e ausência de acesso a finanças de clientes',
    status: 'preparado_arquitetura',
    details:
      'O painel MASTER opera fora do menu do cliente e exibe apenas métricas operacionais; em produção exigirá JWT validado no back-end.',
  },
  {
    id: 'supabase-auth',
    area: 'Autenticação de Produção (NEO MEI)',
    requirement: 'Supabase Auth com Google OAuth oficial + fallback demonstrativo seguro',
    status: 'preparado_arquitetura',
    details:
      'Cliente Supabase e fluxo supabase.auth.signInWithOAuth({ provider: "google" }) já integrados; ativam automaticamente ao configurar VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.',
  },
  {
    id: 'sql-rls-migration',
    area: 'Migração SQL & RLS (neo-mei)',
    requirement: 'Schema PostgreSQL multi-tenant pronto em supabase/migrations/001_neo_mei_initial_schema.sql',
    status: 'preparado_arquitetura',
    details:
      'Inclui todas as tabelas com colunas *_cents, políticas RLS via company_memberships, índice único anti-duplicidade de recorrência e segregação MASTER.',
  },
  {
    id: 'atomic-tx',
    area: 'Edge Functions MASTER e Concorrência Avançada',
    requirement: 'Provisionamento do projeto Supabase e publicação das Edge Functions MASTER',
    status: 'proxima_etapa',
    details:
      'Aplicar a migração SQL no projeto Supabase, habilitar o provedor Google no Auth e configurar variáveis VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY no Cloudflare Pages.',
  },
];

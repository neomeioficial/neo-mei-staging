-- ============================================================================
-- NEO MEI (NeoDigital) — Migração Inicial Blindada para Supabase PostgreSQL
-- Arquivo: supabase/migrations/001_neo_mei_initial_schema.sql
-- Compatibilidade: Supabase Free Tier (PostgreSQL 15+)
--
-- Premissas de arquitetura e segurança:
--  1. Banco inicialmente vazio com concessão automática à Data API DESABILITADA.
--  2. Permissões explícitas: role `anon` sem acesso ao schema `public`.
--  3. Multi-tenancy rigoroso isolado por `company_id` via RLS e FKs compostas.
--  4. Sem limites artificiais de empresas, clientes, catálogo ou lançamentos.
--  5. Operações financeiras, onboarding, saldo inicial e exclusão de empresa
--     centralizados em RPCs transacionais (SECURITY DEFINER + search_path = '').
--  6. Idempotência com verificação de hash SHA-256 do payload nas RPCs críticas.
--  7. Fontes de verdade únicas e relacionais (sem duplicação divergente em JSONB):
--     - `transaction_settlements` para baixas e estornos;
--     - `opening_balance_audits` para histórico de saldo inicial;
--     - `official_fiscal_parameters_by_year` para parâmetros oficiais versionados;
--     - `company_fiscal_references_by_year` para referências editáveis do cliente.
--  8. Bloqueio efetivo de usuários suspensos em leituras e operações privadas,
--     preservando exportação autorizada via procedimento `service_role`.
--  9. Revogação imediata de privilégios MASTER (autoridade viva no banco, sem
--     depender de claims obsoletos no JWT).
-- 10. Zero dados fictícios de clientes, empresas ou movimentações financeiras.
-- ============================================================================

begin;

-- ============================================================================
-- 1. FUNÇÕES UTILITÁRIAS DE TIMESTAMPS, IMUTABILIDADE E HASH CANÔNICO
-- ============================================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

create or replace function public.prevent_immutable_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Registros de auditoria são imutáveis e não podem ser alterados.'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    if pg_catalog.current_setting('neo_mei.allow_company_delete_cascade', true) = 'on'
       or CURRENT_USER = 'service_role'
       or (CURRENT_USER in ('postgres', 'supabase_admin') and SESSION_USER in ('postgres', 'supabase_admin')) then
      return old;
    end if;

    raise exception 'Registros de auditoria não podem ser excluídos diretamente.'
      using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function public._payload_sha256(p_payload jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_payload, '{}'::jsonb)::text, 'UTF8')),
    'hex'
  );
$$;

-- ============================================================================
-- 2. TABELAS DE IDENTIDADE, CONTROLE DE ACESSO E ADMINISTRAÇÃO MASTER
-- ============================================================================

create table public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  avatar_url text,
  access_status text not null default 'ativo'
    check (access_status in ('ativo', 'suspenso', 'convidado')),
  last_active_at timestamptz not null default pg_catalog.now(),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index idx_user_profiles_access_status
  on public.user_profiles (access_status);

create trigger trg_user_profiles_updated_at
  before update on public.user_profiles
  for each row execute function public.set_updated_at();

create or replace function public.guard_user_profile_protected_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('neo_mei.allow_profile_status_update', true) = 'on'
     or CURRENT_USER = 'service_role'
     or (CURRENT_USER in ('postgres', 'supabase_admin') and SESSION_USER in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if new.user_id is distinct from old.user_id
     or new.access_status is distinct from old.access_status
     or new.email is distinct from old.email then
    raise exception 'Alteração direta de status de acesso ou identidade não é permitida.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger trg_user_profiles_guard_protected
  before update on public.user_profiles
  for each row execute function public.guard_user_profile_protected_columns();

-- Tabela exclusiva para administração MASTER com revogação imediata.
-- Nenhuma permissão de leitura ou escrita é concedida a `anon` ou `authenticated`.
create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active boolean not null default true,
  revoked_at timestamptz,
  note text not null default '',
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  check ((active = true and revoked_at is null) or (active = false))
);

create trigger trg_platform_admins_updated_at
  before update on public.platform_admins
  for each row execute function public.set_updated_at();

-- Sincronização automática de perfil quando um novo usuário é criado no Supabase Auth
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_avatar text;
begin
  v_name := coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
    split_part(coalesce(new.email, ''), '@', 1),
    'Usuário NEO MEI'
  );
  v_avatar := coalesce(
    nullif(btrim(new.raw_user_meta_data ->> 'avatar_url'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'picture'), '')
  );

  insert into public.user_profiles (user_id, full_name, email, avatar_url, access_status)
  values (new.id, v_name, coalesce(new.email, ''), v_avatar, 'ativo')
  on conflict (user_id) do update
    set full_name = case
          when btrim(public.user_profiles.full_name) = '' then excluded.full_name
          else public.user_profiles.full_name
        end,
        email = coalesce(nullif(excluded.email, ''), public.user_profiles.email),
        avatar_url = coalesce(excluded.avatar_url, public.user_profiles.avatar_url),
        updated_at = pg_catalog.now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_neo_mei on auth.users;
create trigger on_auth_user_created_neo_mei
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ============================================================================
-- 3. EMPRESAS (MULTI-TENANT SEM LIMITE ARTIFICIAL) E VÍNCULOS DE ACESSO
-- ============================================================================

create table public.companies (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  owner_name text not null default '',
  legal_name text not null default '',
  trade_name text not null check (length(btrim(trade_name)) between 1 and 180),
  cnpj text not null default '',
  business_segment text not null default '',
  activity_type text not null default 'servicos'
    check (activity_type in ('comercio', 'servicos', 'comercio_servicos')),
  cnae_description text not null default '',
  city text not null default '',
  state text not null default '',
  email text not null default '',
  phone text not null default '',
  -- Saldo inicial gerenciado EXCLUSIVAMENTE via rpc_complete_company_onboarding e rpc_update_opening_balance
  opening_balance_cents bigint not null default 0,
  opening_balance_date date not null default current_date,
  primary_color text not null default '#7C3AED'
    check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  additional_info text not null default '',
  custom_revenue_categories jsonb not null default '[]'::jsonb
    check (jsonb_typeof(custom_revenue_categories) = 'array'),
  custom_expense_categories jsonb not null default '[]'::jsonb
    check (jsonb_typeof(custom_expense_categories) = 'array'),
  custom_payment_methods jsonb not null default '[]'::jsonb
    check (jsonb_typeof(custom_payment_methods) = 'array'),
  preferences jsonb not null default jsonb_build_object(
    'defaultPeriod', 'current_month',
    'welcomeNoticeDismissed', false,
    'supportChannelLabel', 'Suporte NEO MEI',
    'supportChannelContact', 'neomeioficial@gmail.com'
  ) check (jsonb_typeof(preferences) = 'object'),
  active_fiscal_year integer not null default 2027
    check (active_fiscal_year between 2020 and 2100),
  status text not null default 'ativa'
    check (status in ('ativa', 'em_implantacao', 'inativa')),
  onboarding_completed boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index idx_companies_owner_user_id on public.companies (owner_user_id);
create index idx_companies_status on public.companies (status);

create trigger trg_companies_updated_at
  before update on public.companies
  for each row execute function public.set_updated_at();

create or replace function public.guard_company_protected_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('neo_mei.allow_protected_company_update', true) = 'on'
     or CURRENT_USER = 'service_role'
     or (CURRENT_USER in ('postgres', 'supabase_admin') and SESSION_USER in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if new.owner_user_id is distinct from old.owner_user_id then
    raise exception 'Não é permitido alterar o titular da empresa diretamente.'
      using errcode = '42501';
  end if;

  if new.opening_balance_cents is distinct from old.opening_balance_cents
     or new.opening_balance_date is distinct from old.opening_balance_date then
    raise exception 'O saldo inicial e sua data de referência devem ser alterados exclusivamente via rpc_update_opening_balance.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger trg_companies_guard_protected
  before update on public.companies
  for each row execute function public.guard_company_protected_columns();

create table public.company_memberships (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  active boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (company_id, user_id)
);

create index idx_company_memberships_user_active
  on public.company_memberships (user_id, company_id)
  where active = true;

create trigger trg_company_memberships_updated_at
  before update on public.company_memberships
  for each row execute function public.set_updated_at();

-- Histórico relacional imutável do saldo inicial (fonte única de verdade)
create table public.opening_balance_audits (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  previous_balance_cents bigint not null,
  new_balance_cents bigint not null,
  reference_date date not null,
  reason text not null check (length(btrim(reason)) >= 3),
  changed_at timestamptz not null default pg_catalog.now()
);

create index idx_opening_balance_audits_company_changed
  on public.opening_balance_audits (company_id, changed_at desc);

create trigger trg_opening_balance_audits_immutable
  before update or delete on public.opening_balance_audits
  for each row execute function public.prevent_immutable_audit_mutation();

-- ============================================================================
-- 4. PARÂMETROS FISCAIS VERSIONADOS (OFICIAIS VS REFERÊNCIAS DO CLIENTE)
-- ============================================================================

-- 4.1 Parâmetros oficiais/globais versionados por ano (geridos exclusivamente pelo MASTER)
-- Nunca marca um ano como validado oficialmente sem fonte normativa e carimbo de validação.
create table public.official_fiscal_parameters_by_year (
  reference_year integer primary key check (reference_year between 2020 and 2100),
  annual_revenue_limit_cents bigint not null check (annual_revenue_limit_cents > 0),
  alert_threshold_percent integer not null default 80
    check (alert_threshold_percent between 50 and 99),
  default_das_due_day integer not null default 20
    check (default_das_due_day between 1 and 28),
  estimated_das_comercio_cents bigint not null check (estimated_das_comercio_cents >= 0),
  estimated_das_servicos_cents bigint not null check (estimated_das_servicos_cents >= 0),
  estimated_das_misto_cents bigint not null check (estimated_das_misto_cents >= 0),
  is_officially_validated boolean not null default false,
  official_source text not null default '',
  validated_at timestamptz,
  disclaimer text not null default 'Referência configurável sujeita à validação normativa oficial para o exercício.',
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default pg_catalog.now(),
  check (
    (is_officially_validated = false)
    or (length(btrim(official_source)) >= 5 and validated_at is not null)
  )
);

create trigger trg_official_fiscal_parameters_updated_at
  before update on public.official_fiscal_parameters_by_year
  for each row execute function public.set_updated_at();

-- Referências iniciais NÃO validadas oficialmente (sem dados fictícios de clientes)
insert into public.official_fiscal_parameters_by_year (
  reference_year,
  annual_revenue_limit_cents,
  alert_threshold_percent,
  default_das_due_day,
  estimated_das_comercio_cents,
  estimated_das_servicos_cents,
  estimated_das_misto_cents,
  is_officially_validated,
  official_source,
  validated_at,
  disclaimer
)
values
  (
    2026,
    8100000,
    80,
    20,
    7690,
    8090,
    8190,
    false,
    '',
    null,
    'Valor de referência configurável. Confirme o limite anual e os valores do DAS junto ao Portal do Simples Nacional / Receita Federal.'
  ),
  (
    2027,
    8100000,
    80,
    20,
    7690,
    8090,
    8190,
    false,
    '',
    null,
    'Referência inicial configurável para 2027 — NÃO representa limite oficial validado para 2027 até publicação normativa oficial.'
  )
on conflict (reference_year) do nothing;

-- 4.2 Referências personalizadas do cliente por empresa e ano (fonte única de verdade por empresa)
-- Não possui colunas de validação oficial para impedir falsificação pelo cliente.
create table public.company_fiscal_references_by_year (
  company_id uuid not null references public.companies(id) on delete cascade,
  reference_year integer not null check (reference_year between 2020 and 2100),
  annual_revenue_limit_cents bigint not null check (annual_revenue_limit_cents > 0),
  alert_threshold_percent integer not null default 80
    check (alert_threshold_percent between 50 and 99),
  das_due_day integer not null default 20
    check (das_due_day between 1 and 28),
  estimated_monthly_das_cents bigint not null check (estimated_monthly_das_cents >= 0),
  proportional_start_month integer check (proportional_start_month between 1 and 12),
  custom_note text not null default '',
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (company_id, reference_year)
);

create trigger trg_company_fiscal_references_updated_at
  before update on public.company_fiscal_references_by_year
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 5. CADASTROS COMERCIAIS (CLIENTES, CATÁLOGO, PRECIFICAÇÃO)
-- ============================================================================

create table public.customers (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 180),
  document_type text not null default 'CPF' check (document_type in ('CPF', 'CNPJ')),
  document_number text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  city text not null default '',
  notes text not null default '',
  total_billed_cents bigint not null default 0 check (total_billed_cents >= 0),
  status text not null default 'ativo' check (status in ('ativo', 'inativo')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  unique (company_id, id)
);

create index idx_customers_company_name on public.customers (company_id, name);

create trigger trg_customers_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();

create table public.catalog_items (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  type text not null check (type in ('produto', 'servico')),
  sku text not null default '',
  name text not null check (length(btrim(name)) between 1 and 180),
  category text not null default '',
  unit text not null default 'un',
  unit_cost_cents bigint not null default 0 check (unit_cost_cents >= 0),
  sale_price_cents bigint not null default 0 check (sale_price_cents >= 0),
  track_stock boolean not null default false,
  stock_quantity numeric(14, 3) check (stock_quantity is null or stock_quantity >= 0),
  min_stock numeric(14, 3) check (min_stock is null or min_stock >= 0),
  description text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  unique (company_id, id)
);

create index idx_catalog_items_company_name on public.catalog_items (company_id, name);

create trigger trg_catalog_items_updated_at
  before update on public.catalog_items
  for each row execute function public.set_updated_at();

create table public.pricing_simulations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  catalog_item_id uuid,
  name text not null check (length(btrim(name)) between 1 and 180),
  unit_cost_cents bigint not null check (unit_cost_cents >= 0),
  additional_costs_cents bigint not null default 0 check (additional_costs_cents >= 0),
  proportional_expenses_percent numeric(6, 2) not null default 0
    check (proportional_expenses_percent >= 0 and proportional_expenses_percent < 100),
  sales_fees_percent numeric(6, 2) not null default 0
    check (sales_fees_percent >= 0 and sales_fees_percent < 100),
  commission_percent numeric(6, 2) not null default 0
    check (commission_percent >= 0 and commission_percent < 100),
  desired_profit_margin_percent numeric(6, 2) not null default 0
    check (desired_profit_margin_percent >= 0 and desired_profit_margin_percent < 100),
  suggested_price_cents bigint not null check (suggested_price_cents >= 0),
  estimated_unit_profit_cents bigint not null,
  markup_percent numeric(10, 2) not null default 0,
  created_at timestamptz not null default pg_catalog.now(),
  foreign key (company_id, catalog_item_id)
    references public.catalog_items (company_id, id)
    on delete set null (catalog_item_id),
  check (
    proportional_expenses_percent + sales_fees_percent + commission_percent + desired_profit_margin_percent < 100
  )
);

create index idx_pricing_simulations_company_created
  on public.pricing_simulations (company_id, created_at desc);

-- ============================================================================
-- 6. MÓDULO FINANCEIRO (TRANSACTIONS + TRANSACTION_SETTLEMENTS COMO FONTE ÚNICA)
-- ============================================================================

-- Nota: Não existe coluna JSONB `settlements` em `transactions`.
-- A tabela `public.transaction_settlements` é a única fonte de verdade das baixas/estornos.
-- A role `authenticated` possui apenas SELECT em `transactions` e `transaction_settlements`;
-- toda criação, edição, baixa, estorno, cancelamento e exclusão passa pelas RPCs transacionais.
create table public.transactions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  type text not null check (type in ('receita', 'despesa')),
  description text not null check (length(btrim(description)) between 1 and 240),
  category text not null check (length(btrim(category)) between 1 and 120),
  supplier_name text,
  catalog_item_id uuid,
  catalog_item_name text,
  quantity numeric(14, 3) check (quantity is null or quantity > 0),
  unit_price_cents bigint check (unit_price_cents is null or unit_price_cents >= 0),
  discount_cents bigint check (discount_cents is null or discount_cents >= 0),
  amount_cents bigint not null check (amount_cents > 0),
  competence_date date not null,
  due_date date not null,
  settlement_date date,
  status text not null default 'pendente'
    check (status in ('pago', 'parcial', 'pendente', 'atrasado', 'cancelado')),
  payment_method text not null default 'Pix' check (length(btrim(payment_method)) between 1 and 80),
  customer_id uuid,
  customer_name text,
  activity_bucket text check (activity_bucket is null or activity_bucket in ('comercio', 'servicos')),
  is_internal_transfer boolean not null default false,
  recurrence jsonb check (recurrence is null or jsonb_typeof(recurrence) = 'object'),
  recurrence_key text,
  cancelled_at date,
  cancellation_reason text,
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  unique (company_id, id),
  foreign key (company_id, customer_id)
    references public.customers (company_id, id)
    on delete set null (customer_id),
  foreign key (company_id, catalog_item_id)
    references public.catalog_items (company_id, id)
    on delete set null (catalog_item_id),
  check (
    (status = 'cancelado' and cancelled_at is not null and settlement_date is null and length(btrim(coalesce(cancellation_reason, ''))) >= 3)
    or (status in ('pendente', 'atrasado') and cancelled_at is null and settlement_date is null)
    or (status in ('parcial', 'pago') and cancelled_at is null and settlement_date is not null)
  )
);

create index idx_transactions_company_competence
  on public.transactions (company_id, competence_date desc);

create index idx_transactions_company_due_status
  on public.transactions (company_id, status, due_date);

create index idx_transactions_company_type_status
  on public.transactions (company_id, type, status);

-- Proteção anti-duplicidade de despesas/receitas recorrentes (canceladas não bloqueiam relançamento)
create unique index ux_transactions_company_recurrence_key
  on public.transactions (company_id, recurrence_key)
  where recurrence_key is not null and status <> 'cancelado';

create trigger trg_transactions_updated_at
  before update on public.transactions
  for each row execute function public.set_updated_at();

create table public.transaction_settlements (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  transaction_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  settlement_date date not null,
  payment_method text not null check (length(btrim(payment_method)) between 1 and 80),
  notes text not null default '',
  is_reversal boolean not null default false,
  reversed_settlement_id uuid,
  reason text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  unique (company_id, id),
  foreign key (company_id, transaction_id)
    references public.transactions (company_id, id)
    on delete cascade,
  foreign key (company_id, reversed_settlement_id)
    references public.transaction_settlements (company_id, id)
    on delete restrict,
  check (
    (is_reversal = false and reversed_settlement_id is null)
    or (is_reversal = true and reversed_settlement_id is not null and length(btrim(reason)) >= 3)
  )
);

create index idx_transaction_settlements_tx
  on public.transaction_settlements (company_id, transaction_id, created_at asc);

create index idx_transaction_settlements_date
  on public.transaction_settlements (company_id, settlement_date);

-- Impede estorno duplicado da mesma baixa
create unique index ux_transaction_settlements_single_reversal
  on public.transaction_settlements (company_id, reversed_settlement_id)
  where is_reversal = true and reversed_settlement_id is not null;

-- ============================================================================
-- 7. OBRIGAÇÕES FISCAIS E APOIO AO IRPF
-- ============================================================================

create table public.fiscal_obligations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 180),
  category text not null check (category in ('DAS', 'DASN', 'Relatorio')),
  competence text not null check (length(btrim(competence)) between 4 and 20),
  year integer check (year is null or year between 2020 and 2100),
  due_date date not null,
  estimated_amount_cents bigint not null default 0 check (estimated_amount_cents >= 0),
  paid_at date,
  status text not null default 'pendente' check (status in ('pago', 'pendente', 'atrasado')),
  notes text not null default '',
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index idx_fiscal_obligations_company_due
  on public.fiscal_obligations (company_id, due_date asc);

create trigger trg_fiscal_obligations_updated_at
  before update on public.fiscal_obligations
  for each row execute function public.set_updated_at();

create table public.irpf_year_records (
  company_id uuid not null references public.companies(id) on delete cascade,
  year integer not null check (year between 2020 and 2100),
  owner_withdrawals_cents bigint not null default 0 check (owner_withdrawals_cents >= 0),
  profit_distributions_cents bigint not null default 0 check (profit_distributions_cents >= 0),
  has_formal_accounting boolean not null default false,
  questionnaire_answers jsonb not null default '{}'::jsonb
    check (jsonb_typeof(questionnaire_answers) = 'object'),
  document_checklist jsonb not null default '{}'::jsonb
    check (jsonb_typeof(document_checklist) = 'object'),
  dasn_checklist jsonb not null default '{}'::jsonb
    check (jsonb_typeof(dasn_checklist) = 'object'),
  notes text not null default '',
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (company_id, year)
);

create trigger trg_irpf_year_records_updated_at
  before update on public.irpf_year_records
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 8. COMUNICADOS DA PLATAFORMA, AUDITORIA IMUTÁVEL E IDEMPOTÊNCIA
-- ============================================================================

create table public.platform_announcements (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  title text not null check (length(btrim(title)) between 3 and 180),
  message text not null check (length(btrim(message)) between 5 and 2000),
  audience text not null default 'todos' check (audience in ('todos', 'ativos', 'novos')),
  active boolean not null default true,
  published_by uuid references auth.users(id) on delete set null,
  published_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index idx_platform_announcements_active_published
  on public.platform_announcements (active, published_at desc);

create trigger trg_platform_announcements_updated_at
  before update on public.platform_announcements
  for each row execute function public.set_updated_at();

-- Trilha de auditoria: somente leitura para membros ativos da empresa;
-- gravação EXCLUSIVA por funções internas/RPCs autorizadas.
create table public.audit_logs (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  company_id uuid references public.companies(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null check (length(btrim(action)) between 2 and 120),
  entity_type text not null check (length(btrim(entity_type)) between 2 and 80),
  entity_id uuid,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default pg_catalog.now()
);

create index idx_audit_logs_company_created
  on public.audit_logs (company_id, created_at desc);

create trigger trg_audit_logs_immutable
  before update or delete on public.audit_logs
  for each row execute function public.prevent_immutable_audit_mutation();

-- Registro de idempotência com verificação de hash de conteúdo (payload SHA-256).
-- Sem acesso direto para `anon` ou `authenticated`; manipulado somente por RPCs internas.
create table public.idempotency_requests (
  actor_user_id uuid not null references auth.users(id) on delete cascade,
  operation text not null check (length(btrim(operation)) between 3 and 80),
  idempotency_key text not null check (length(btrim(idempotency_key)) between 8 and 160),
  company_id uuid references public.companies(id) on delete cascade,
  request_hash text not null check (length(request_hash) = 64),
  response_payload jsonb not null,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (actor_user_id, operation, idempotency_key)
);

create index idx_idempotency_requests_company_created
  on public.idempotency_requests (company_id, created_at desc);

-- ============================================================================
-- 9. FUNÇÕES AUXILIARES DE AUTORIZAÇÃO (ATIVAS, REVOGAÇÃO IMEDIATA E MULTI-TENANT)
-- ============================================================================

-- Verifica se o usuário autenticado está com status 'ativo' (bloqueia 'suspenso' e 'convidado')
create or replace function public.is_active_authenticated_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.user_profiles up
      where up.user_id = auth.uid()
        and up.access_status = 'ativo'
    );
$$;

-- Autoridade MASTER viva no banco:
-- Revogar `active = false`, preencher `revoked_at`, excluir linha em `platform_admins`
-- ou suspender o perfil em `user_profiles` tem efeito IMEDIATO (independe de JWT).
create or replace function public.is_platform_master()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_authenticated_user()
    and exists (
      select 1
      from public.platform_admins pa
      where pa.user_id = auth.uid()
        and pa.active = true
        and pa.revoked_at is null
    );
$$;

create or replace function public.user_has_company_access(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_authenticated_user()
    and p_company_id is not null
    and exists (
      select 1
      from public.company_memberships cm
      where cm.company_id = p_company_id
        and cm.user_id = auth.uid()
        and cm.active = true
    );
$$;

create or replace function public.user_can_write_company(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_authenticated_user()
    and p_company_id is not null
    and exists (
      select 1
      from public.company_memberships cm
      where cm.company_id = p_company_id
        and cm.user_id = auth.uid()
        and cm.active = true
        and cm.role in ('owner', 'editor')
    );
$$;

create or replace function public.user_is_company_owner(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_active_authenticated_user()
    and p_company_id is not null
    and exists (
      select 1
      from public.company_memberships cm
      where cm.company_id = p_company_id
        and cm.user_id = auth.uid()
        and cm.active = true
        and cm.role = 'owner'
    );
$$;

-- Helper interno de auditoria (não exposto a roles de cliente)
create or replace function public._write_audit_log(
  p_company_id uuid,
  p_actor_user_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid default null,
  p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs (
    company_id,
    actor_user_id,
    action,
    entity_type,
    entity_id,
    details
  )
  values (
    p_company_id,
    p_actor_user_id,
    p_action,
    p_entity_type,
    p_entity_id,
    coalesce(p_details, '{}'::jsonb)
  );
end;
$$;

-- Helper interno de verificação de idempotência com trava transacional e validação de hash
create or replace function public._idempotency_lookup(
  p_actor_user_id uuid,
  p_operation text,
  p_idempotency_key text,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_existing public.idempotency_requests%rowtype;
begin
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    return null;
  end if;

  v_key := btrim(p_idempotency_key);
  if length(v_key) < 8 or length(v_key) > 160 then
    raise exception 'Chave de idempotência deve ter entre 8 e 160 caracteres.'
      using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_user_id::text || '|' || p_operation || '|' || v_key, 0)
  );

  select *
    into v_existing
  from public.idempotency_requests ir
  where ir.actor_user_id = p_actor_user_id
    and ir.operation = p_operation
    and ir.idempotency_key = v_key;

  if not found then
    return null;
  end if;

  if v_existing.request_hash <> p_request_hash then
    raise exception 'Chave de idempotência "%" já foi utilizada com conteúdo diferente para a operação "%".', v_key, p_operation
      using errcode = '23505';
  end if;

  return v_existing.response_payload;
end;
$$;

create or replace function public._idempotency_record(
  p_actor_user_id uuid,
  p_operation text,
  p_idempotency_key text,
  p_company_id uuid,
  p_request_hash text,
  p_response_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    return;
  end if;

  v_key := btrim(p_idempotency_key);

  insert into public.idempotency_requests (
    actor_user_id,
    operation,
    idempotency_key,
    company_id,
    request_hash,
    response_payload
  )
  values (
    p_actor_user_id,
    p_operation,
    v_key,
    p_company_id,
    p_request_hash,
    p_response_payload
  );
end;
$$;

-- Helper interno: serializa uma transação com sua lista relacional oficial de baixas/estornos
create or replace function public._build_transaction_response(
  p_company_id uuid,
  p_transaction_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.to_jsonb(t) || jsonb_build_object(
    'settlements',
    coalesce(
      (
        select pg_catalog.jsonb_agg(
          jsonb_build_object(
            'id', s.id,
            'amount_cents', s.amount_cents,
            'settlement_date', s.settlement_date,
            'payment_method', s.payment_method,
            'notes', s.notes,
            'is_reversal', s.is_reversal,
            'reversed_settlement_id', s.reversed_settlement_id,
            'reason', s.reason,
            'created_at', s.created_at
          )
          order by s.created_at asc, s.id asc
        )
        from public.transaction_settlements s
        where s.company_id = t.company_id
          and s.transaction_id = t.id
      ),
      '[]'::jsonb
    )
  )
  from public.transactions t
  where t.company_id = p_company_id
    and t.id = p_transaction_id;
$$;

-- Helper interno: recalcula status e data efetiva de liquidação considerando APENAS baixas ativas (não estornadas)
create or replace function public._recompute_transaction_settlement_state(
  p_company_id uuid,
  p_transaction_id uuid
)
returns public.transactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tx public.transactions%rowtype;
  v_net_settled_cents bigint;
  v_last_active_settlement_date date;
  v_next_status text;
begin
  select *
    into v_tx
  from public.transactions t
  where t.company_id = p_company_id
    and t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'Lançamento financeiro não encontrado.'
      using errcode = 'P0002';
  end if;

  if v_tx.status = 'cancelado' then
    return v_tx;
  end if;

  select coalesce(
    sum(case when s.is_reversal then -s.amount_cents else s.amount_cents end),
    0
  )
    into v_net_settled_cents
  from public.transaction_settlements s
  where s.company_id = p_company_id
    and s.transaction_id = p_transaction_id;

  if v_net_settled_cents < 0 then
    raise exception 'Inconsistência contábil: valor líquido liquidado não pode ser negativo.'
      using errcode = '22003';
  end if;

  if v_net_settled_cents > v_tx.amount_cents then
    raise exception 'Inconsistência contábil: valor líquido liquidado excede o valor total do lançamento.'
      using errcode = '22003';
  end if;

  -- Seleciona exclusivamente a última data entre baixas ATIVAS (não estornadas)
  select max(s.settlement_date)
    into v_last_active_settlement_date
  from public.transaction_settlements s
  where s.company_id = p_company_id
    and s.transaction_id = p_transaction_id
    and s.is_reversal = false
    and not exists (
      select 1
      from public.transaction_settlements r
      where r.company_id = s.company_id
        and r.transaction_id = s.transaction_id
        and r.is_reversal = true
        and r.reversed_settlement_id = s.id
    );

  if v_net_settled_cents = 0 then
    v_last_active_settlement_date := null;
    if v_tx.due_date < current_date then
      v_next_status := 'atrasado';
    else
      v_next_status := 'pendente';
    end if;
  elsif v_net_settled_cents >= v_tx.amount_cents then
    v_next_status := 'pago';
  else
    v_next_status := 'parcial';
  end if;

  update public.transactions
     set status = v_next_status,
         settlement_date = v_last_active_settlement_date,
         updated_at = pg_catalog.now()
   where company_id = p_company_id
     and id = p_transaction_id
  returning * into v_tx;

  return v_tx;
end;
$$;

-- ============================================================================
-- 10. RPCs TRANSACIONAIS DE CONTA, ONBOARDING, EMPRESA E SALDO INICIAL
-- ============================================================================

-- 10.1 Consulta mínima de status da própria conta (permite identificar conta suspensa sem expor dados privados)
create or replace function public.rpc_get_my_account_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
  v_is_master boolean := false;
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.' using errcode = '42501';
  end if;

  select up.access_status
    into v_status
  from public.user_profiles up
  where up.user_id = v_uid;

  if v_status is null then
    v_status := 'ativo';
  end if;

  if v_status = 'ativo' then
    v_is_master := public.is_platform_master();
  end if;

  return jsonb_build_object(
    'user_id', v_uid,
    'access_status', v_status,
    'is_master', v_is_master
  );
end;
$$;

-- 10.2 Onboarding transacional de empresa (sem limite artificial de empresas por usuário + idempotência verificada)
create or replace function public.rpc_complete_company_onboarding(
  p_trade_name text,
  p_business_segment text,
  p_owner_name text default '',
  p_cnpj text default '',
  p_activity_type text default 'servicos',
  p_opening_balance_cents bigint default 0,
  p_opening_balance_date date default current_date,
  p_primary_color text default '#7C3AED',
  p_reference_year integer default 2027,
  p_idempotency_key text default null
)
returns public.companies
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile_status text;
  v_trade_name text := btrim(coalesce(p_trade_name, ''));
  v_segment text := btrim(coalesce(p_business_segment, ''));
  v_owner_name text := btrim(coalesce(p_owner_name, ''));
  v_cnpj text := btrim(coalesce(p_cnpj, ''));
  v_activity text := coalesce(nullif(btrim(p_activity_type), ''), 'servicos');
  v_color text := coalesce(nullif(btrim(p_primary_color), ''), '#7C3AED');
  v_ref_date date := coalesce(p_opening_balance_date, current_date);
  v_ref_year integer := coalesce(p_reference_year, 2027);
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_company public.companies%rowtype;
  v_official public.official_fiscal_parameters_by_year%rowtype;
  v_limit_cents bigint;
  v_alert_pct integer;
  v_due_day integer;
  v_das_cents bigint;
begin
  if v_uid is null then
    raise exception 'Autenticação obrigatória para criar empresa.' using errcode = '42501';
  end if;

  -- Garante perfil ativo (rejeita usuários suspensos; inicializa perfil apenas se ausente)
  select up.access_status into v_profile_status
  from public.user_profiles up
  where up.user_id = v_uid;

  if v_profile_status is null then
    insert into public.user_profiles (user_id, full_name, email, access_status)
    select u.id,
           coalesce(nullif(v_owner_name, ''), split_part(coalesce(u.email, ''), '@', 1), 'Usuário NEO MEI'),
           coalesce(u.email, ''),
           'ativo'
    from auth.users u
    where u.id = v_uid
    on conflict (user_id) do nothing;
    v_profile_status := 'ativo';
  end if;

  if v_profile_status <> 'ativo' then
    raise exception 'Conta sem permissão operacional ativa (status: %).', v_profile_status
      using errcode = '42501';
  end if;

  if length(v_trade_name) = 0 or length(v_trade_name) > 180 then
    raise exception 'Informe um nome de empresa válido.' using errcode = '22023';
  end if;

  if length(v_segment) = 0 then
    raise exception 'Informe o segmento de atuação da empresa.' using errcode = '22023';
  end if;

  if v_activity not in ('comercio', 'servicos', 'comercio_servicos') then
    raise exception 'Tipo de atividade MEI inválido.' using errcode = '22023';
  end if;

  if v_color !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'Cor principal inválida (use formato hexadecimal #RRGGBB).' using errcode = '22023';
  end if;

  if v_ref_year < 2020 or v_ref_year > 2100 then
    raise exception 'Ano de referência fiscal inválido.' using errcode = '22023';
  end if;

  v_payload := jsonb_build_object(
    'trade_name', v_trade_name,
    'business_segment', v_segment,
    'owner_name', v_owner_name,
    'cnpj', v_cnpj,
    'activity_type', v_activity,
    'opening_balance_cents', coalesce(p_opening_balance_cents, 0),
    'opening_balance_date', v_ref_date,
    'primary_color', v_color,
    'reference_year', v_ref_year
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'complete_company_onboarding', p_idempotency_key, v_hash);
  if v_cached is not null then
    select * into v_company
    from public.companies c
    where c.id = (v_cached ->> 'company_id')::uuid;
    if found then
      return v_company;
    end if;
  end if;

  -- Busca parâmetros de referência globais do ano (ou mais recente disponível)
  select * into v_official
  from public.official_fiscal_parameters_by_year ofp
  where ofp.reference_year = v_ref_year;

  if not found then
    select * into v_official
    from public.official_fiscal_parameters_by_year ofp
    order by ofp.reference_year desc
    limit 1;
  end if;

  v_limit_cents := coalesce(v_official.annual_revenue_limit_cents, 8100000);
  v_alert_pct := coalesce(v_official.alert_threshold_percent, 80);
  v_due_day := coalesce(v_official.default_das_due_day, 20);
  v_das_cents := case v_activity
    when 'comercio' then coalesce(v_official.estimated_das_comercio_cents, 7690)
    when 'comercio_servicos' then coalesce(v_official.estimated_das_misto_cents, 8190)
    else coalesce(v_official.estimated_das_servicos_cents, 8090)
  end;

  insert into public.companies (
    owner_user_id,
    owner_name,
    legal_name,
    trade_name,
    cnpj,
    business_segment,
    activity_type,
    opening_balance_cents,
    opening_balance_date,
    primary_color,
    active_fiscal_year,
    status,
    onboarding_completed
  )
  values (
    v_uid,
    v_owner_name,
    v_trade_name,
    v_trade_name,
    v_cnpj,
    v_segment,
    v_activity,
    coalesce(p_opening_balance_cents, 0),
    v_ref_date,
    v_color,
    v_ref_year,
    'ativa',
    true
  )
  returning * into v_company;

  insert into public.company_memberships (company_id, user_id, role, active)
  values (v_company.id, v_uid, 'owner', true);

  insert into public.company_fiscal_references_by_year (
    company_id,
    reference_year,
    annual_revenue_limit_cents,
    alert_threshold_percent,
    das_due_day,
    estimated_monthly_das_cents,
    custom_note
  )
  values (
    v_company.id,
    v_ref_year,
    v_limit_cents,
    v_alert_pct,
    v_due_day,
    v_das_cents,
    'Parâmetro inicial configurável criado no onboarding; revise conforme regras vigentes do exercício.'
  );

  insert into public.opening_balance_audits (
    company_id,
    actor_user_id,
    previous_balance_cents,
    new_balance_cents,
    reference_date,
    reason
  )
  values (
    v_company.id,
    v_uid,
    0,
    coalesce(p_opening_balance_cents, 0),
    v_ref_date,
    'Configuração inicial no onboarding'
  );

  if length(v_owner_name) > 0 then
    update public.user_profiles
       set full_name = v_owner_name,
           last_active_at = pg_catalog.now()
     where user_id = v_uid;
  end if;

  perform public._write_audit_log(
    v_company.id,
    v_uid,
    'company_onboarding_completed',
    'company',
    v_company.id,
    jsonb_build_object(
      'trade_name', v_company.trade_name,
      'opening_balance_cents', v_company.opening_balance_cents,
      'opening_balance_date', v_company.opening_balance_date,
      'reference_year', v_ref_year
    )
  );

  perform public._idempotency_record(
    v_uid,
    'complete_company_onboarding',
    p_idempotency_key,
    v_company.id,
    v_hash,
    jsonb_build_object('company_id', v_company.id)
  );

  return v_company;
end;
$$;

-- 10.3 Alteração exclusiva e auditável do saldo inicial
create or replace function public.rpc_update_opening_balance(
  p_company_id uuid,
  p_new_balance_cents bigint,
  p_reference_date date,
  p_reason text,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_prev_balance_cents bigint;
  v_company public.companies%rowtype;
  v_audit public.opening_balance_audits%rowtype;
  v_response jsonb;
begin
  if not public.user_is_company_owner(p_company_id) then
    raise exception 'Apenas o titular ativo da empresa pode alterar o saldo inicial.'
      using errcode = '42501';
  end if;

  if p_new_balance_cents is null then
    raise exception 'Informe o novo valor de saldo inicial.' using errcode = '22023';
  end if;

  if p_reference_date is null then
    raise exception 'Informe a data de referência do saldo inicial.' using errcode = '22023';
  end if;

  if length(v_reason) < 3 then
    raise exception 'Informe uma justificativa de pelo menos 3 caracteres para alterar o saldo inicial.'
      using errcode = '22023';
  end if;

  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'new_balance_cents', p_new_balance_cents,
    'reference_date', p_reference_date,
    'reason', v_reason
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'update_opening_balance', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  select * into v_company
  from public.companies c
  where c.id = p_company_id
  for update;

  if not found then
    raise exception 'Empresa não encontrada.' using errcode = 'P0002';
  end if;

  v_prev_balance_cents := v_company.opening_balance_cents;

  perform pg_catalog.set_config('neo_mei.allow_protected_company_update', 'on', true);

  update public.companies
     set opening_balance_cents = p_new_balance_cents,
         opening_balance_date = p_reference_date,
         updated_at = pg_catalog.now()
   where id = p_company_id
  returning * into v_company;

  perform pg_catalog.set_config('neo_mei.allow_protected_company_update', 'off', true);

  insert into public.opening_balance_audits (
    company_id,
    actor_user_id,
    previous_balance_cents,
    new_balance_cents,
    reference_date,
    reason
  )
  values (
    p_company_id,
    v_uid,
    v_prev_balance_cents,
    p_new_balance_cents,
    p_reference_date,
    v_reason
  )
  returning * into v_audit;

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'opening_balance_updated',
    'company',
    p_company_id,
    jsonb_build_object(
      'previous_balance_cents', v_prev_balance_cents,
      'new_balance_cents', p_new_balance_cents,
      'reference_date', p_reference_date,
      'reason', v_reason,
      'audit_id', v_audit.id
    )
  );

  v_response := jsonb_build_object(
    'company', pg_catalog.to_jsonb(v_company),
    'audit_entry', pg_catalog.to_jsonb(v_audit)
  );

  perform public._idempotency_record(
    v_uid,
    'update_opening_balance',
    p_idempotency_key,
    p_company_id,
    v_hash,
    v_response
  );

  return v_response;
end;
$$;

-- 10.4 Exclusão segura e controlada de empresa (compatível com trilha de auditoria imutável)
create or replace function public.rpc_delete_company(
  p_company_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_trade_name text;
begin
  if not public.user_is_company_owner(p_company_id) then
    raise exception 'Apenas o titular ativo da empresa pode excluí-la.'
      using errcode = '42501';
  end if;

  select c.trade_name
    into v_trade_name
  from public.companies c
  where c.id = p_company_id
  for update;

  if not found then
    raise exception 'Empresa não encontrada.' using errcode = 'P0002';
  end if;

  -- Permite cascata controlada em `audit_logs` e `opening_balance_audits` somente nesta operação
  perform pg_catalog.set_config('neo_mei.allow_company_delete_cascade', 'on', true);

  delete from public.companies
  where id = p_company_id;

  perform pg_catalog.set_config('neo_mei.allow_company_delete_cascade', 'off', true);

  -- Registra evento de exclusão em auditoria global (company_id = null)
  perform public._write_audit_log(
    null,
    v_uid,
    'company_deleted',
    'company',
    p_company_id,
    jsonb_build_object(
      'trade_name', v_trade_name,
      'reason', coalesce(nullif(btrim(p_reason), ''), 'Solicitação do titular')
    )
  );

  return jsonb_build_object(
    'deleted', true,
    'company_id', p_company_id
  );
end;
$$;

-- ============================================================================
-- 11. RPCs TRANSACIONAIS FINANCEIRAS (CRIAÇÃO, EDIÇÃO, BAIXA, ESTORNO, CANCELAMENTO, EXCLUSÃO, RECORRÊNCIA)
-- ============================================================================

-- 11.1 Criação atômica de lançamento com suporte a baixa imediata (total ou parcial) + idempotência verificada
create or replace function public.rpc_create_transaction(
  p_company_id uuid,
  p_type text,
  p_description text,
  p_category text,
  p_amount_cents bigint,
  p_competence_date date,
  p_due_date date,
  p_payment_method text default 'Pix',
  p_supplier_name text default null,
  p_catalog_item_id uuid default null,
  p_catalog_item_name text default null,
  p_quantity numeric default null,
  p_unit_price_cents bigint default null,
  p_discount_cents bigint default null,
  p_customer_id uuid default null,
  p_customer_name text default null,
  p_activity_bucket text default null,
  p_is_internal_transfer boolean default false,
  p_notes text default '',
  p_initial_settlement_cents bigint default 0,
  p_initial_settlement_date date default null,
  p_initial_payment_method text default null,
  p_initial_settlement_notes text default '',
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_desc text := btrim(coalesce(p_description, ''));
  v_cat text := btrim(coalesce(p_category, ''));
  v_pm text := coalesce(nullif(btrim(p_payment_method), ''), 'Pix');
  v_init_cents bigint := coalesce(p_initial_settlement_cents, 0);
  v_init_date date := coalesce(p_initial_settlement_date, p_competence_date, current_date);
  v_init_pm text := coalesce(nullif(btrim(p_initial_payment_method), ''), v_pm);
  v_initial_status text;
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_tx public.transactions%rowtype;
  v_response jsonb;
begin
  if not public.user_can_write_company(p_company_id) then
    raise exception 'Permissão insuficiente para criar lançamentos nesta empresa.'
      using errcode = '42501';
  end if;

  if p_type not in ('receita', 'despesa') then
    raise exception 'Tipo de lançamento inválido.' using errcode = '22023';
  end if;

  if length(v_desc) = 0 or length(v_desc) > 240 then
    raise exception 'Descrição do lançamento inválida.' using errcode = '22023';
  end if;

  if length(v_cat) = 0 or length(v_cat) > 120 then
    raise exception 'Categoria do lançamento inválida.' using errcode = '22023';
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'O valor do lançamento deve ser maior que zero.' using errcode = '22023';
  end if;

  if p_competence_date is null or p_due_date is null then
    raise exception 'Informe as datas de competência e vencimento.' using errcode = '22023';
  end if;

  if v_init_cents < 0 or v_init_cents > p_amount_cents then
    raise exception 'O valor da baixa inicial deve estar entre 0 e o valor total do lançamento.'
      using errcode = '22023';
  end if;

  if p_activity_bucket is not null and p_activity_bucket not in ('comercio', 'servicos') then
    raise exception 'Enquadramento de atividade inválido.' using errcode = '22023';
  end if;

  -- Validação explícita de vínculos dentro da mesma empresa
  if p_customer_id is not null and not exists (
    select 1 from public.customers c where c.company_id = p_company_id and c.id = p_customer_id
  ) then
    raise exception 'Cliente informado não pertence a esta empresa.' using errcode = '23503';
  end if;

  if p_catalog_item_id is not null and not exists (
    select 1 from public.catalog_items ci where ci.company_id = p_company_id and ci.id = p_catalog_item_id
  ) then
    raise exception 'Item de catálogo informado não pertence a esta empresa.' using errcode = '23503';
  end if;

  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'type', p_type,
    'description', v_desc,
    'category', v_cat,
    'amount_cents', p_amount_cents,
    'competence_date', p_competence_date,
    'due_date', p_due_date,
    'payment_method', v_pm,
    'supplier_name', p_supplier_name,
    'catalog_item_id', p_catalog_item_id,
    'quantity', p_quantity,
    'unit_price_cents', p_unit_price_cents,
    'discount_cents', p_discount_cents,
    'customer_id', p_customer_id,
    'activity_bucket', p_activity_bucket,
    'is_internal_transfer', coalesce(p_is_internal_transfer, false),
    'notes', coalesce(p_notes, ''),
    'initial_settlement_cents', v_init_cents,
    'initial_settlement_date', case when v_init_cents > 0 then v_init_date else null end,
    'initial_payment_method', case when v_init_cents > 0 then v_init_pm else null end
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'create_transaction', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  v_initial_status := case when p_due_date < current_date then 'atrasado' else 'pendente' end;

  insert into public.transactions (
    company_id,
    type,
    description,
    category,
    supplier_name,
    catalog_item_id,
    catalog_item_name,
    quantity,
    unit_price_cents,
    discount_cents,
    amount_cents,
    competence_date,
    due_date,
    settlement_date,
    status,
    payment_method,
    customer_id,
    customer_name,
    activity_bucket,
    is_internal_transfer,
    notes,
    created_by
  )
  values (
    p_company_id,
    p_type,
    v_desc,
    v_cat,
    nullif(btrim(coalesce(p_supplier_name, '')), ''),
    p_catalog_item_id,
    nullif(btrim(coalesce(p_catalog_item_name, '')), ''),
    p_quantity,
    p_unit_price_cents,
    p_discount_cents,
    p_amount_cents,
    p_competence_date,
    p_due_date,
    null,
    v_initial_status,
    v_pm,
    p_customer_id,
    nullif(btrim(coalesce(p_customer_name, '')), ''),
    p_activity_bucket,
    coalesce(p_is_internal_transfer, false),
    coalesce(p_notes, ''),
    v_uid
  )
  returning * into v_tx;

  if v_init_cents > 0 then
    insert into public.transaction_settlements (
      company_id,
      transaction_id,
      amount_cents,
      settlement_date,
      payment_method,
      notes,
      is_reversal,
      created_by
    )
    values (
      p_company_id,
      v_tx.id,
      v_init_cents,
      v_init_date,
      v_init_pm,
      coalesce(p_initial_settlement_notes, ''),
      false,
      v_uid
    );

    v_tx := public._recompute_transaction_settlement_state(p_company_id, v_tx.id);
  end if;

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'transaction_created',
    'transaction',
    v_tx.id,
    jsonb_build_object(
      'type', v_tx.type,
      'amount_cents', v_tx.amount_cents,
      'initial_settlement_cents', v_init_cents,
      'status', v_tx.status
    )
  );

  v_response := public._build_transaction_response(p_company_id, v_tx.id);

  perform public._idempotency_record(
    v_uid,
    'create_transaction',
    p_idempotency_key,
    p_company_id,
    v_hash,
    v_response
  );

  return v_response;
end;
$$;

-- 11.2 Edição segura de lançamento (protege status, baixas, cancelados e valor abaixo do liquidado)
create or replace function public.rpc_update_transaction(
  p_company_id uuid,
  p_transaction_id uuid,
  p_patch jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tx public.transactions%rowtype;
  v_net_settled_cents bigint;
  v_has_history boolean;
  v_new_type text;
  v_new_desc text;
  v_new_cat text;
  v_new_amount_cents bigint;
  v_new_comp_date date;
  v_new_due_date date;
  v_new_pm text;
  v_new_customer_id uuid;
  v_new_catalog_id uuid;
  v_new_activity_bucket text;
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_response jsonb;
begin
  if not public.user_can_write_company(p_company_id) then
    raise exception 'Permissão insuficiente para editar lançamentos nesta empresa.'
      using errcode = '42501';
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Payload de atualização inválido.' using errcode = '22023';
  end if;

  -- Rejeita explicitamente tentativa de manipular campos financeiros protegidos via patch
  if p_patch ?| array['status', 'settlements', 'settlement_date', 'cancelled_at', 'cancellation_reason', 'company_id', 'id'] then
    raise exception 'Campos de status, liquidação ou cancelamento não podem ser editados diretamente; utilize as RPCs específicas.'
      using errcode = '42501';
  end if;

  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'transaction_id', p_transaction_id,
    'patch', p_patch
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'update_transaction', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  select * into v_tx
  from public.transactions t
  where t.company_id = p_company_id
    and t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'Lançamento financeiro não encontrado.' using errcode = 'P0002';
  end if;

  if v_tx.status = 'cancelado' then
    raise exception 'Lançamentos cancelados são imutáveis e não podem ser editados.'
      using errcode = '22023';
  end if;

  select
    coalesce(sum(case when s.is_reversal then -s.amount_cents else s.amount_cents end), 0),
    count(*) > 0
    into v_net_settled_cents, v_has_history
  from public.transaction_settlements s
  where s.company_id = p_company_id
    and s.transaction_id = p_transaction_id;

  v_new_type := case when p_patch ? 'type' then p_patch ->> 'type' else v_tx.type end;
  v_new_desc := case when p_patch ? 'description' then btrim(coalesce(p_patch ->> 'description', '')) else v_tx.description end;
  v_new_cat := case when p_patch ? 'category' then btrim(coalesce(p_patch ->> 'category', '')) else v_tx.category end;
  v_new_amount_cents := case when p_patch ? 'amount_cents' then (p_patch ->> 'amount_cents')::bigint else v_tx.amount_cents end;
  v_new_comp_date := case when p_patch ? 'competence_date' then (p_patch ->> 'competence_date')::date else v_tx.competence_date end;
  v_new_due_date := case when p_patch ? 'due_date' then (p_patch ->> 'due_date')::date else v_tx.due_date end;
  v_new_pm := case when p_patch ? 'payment_method' then btrim(coalesce(p_patch ->> 'payment_method', '')) else v_tx.payment_method end;
  v_new_customer_id := case
    when p_patch ? 'customer_id' then nullif(p_patch ->> 'customer_id', '')::uuid
    else v_tx.customer_id
  end;
  v_new_catalog_id := case
    when p_patch ? 'catalog_item_id' then nullif(p_patch ->> 'catalog_item_id', '')::uuid
    else v_tx.catalog_item_id
  end;
  v_new_activity_bucket := case
    when p_patch ? 'activity_bucket' then nullif(p_patch ->> 'activity_bucket', '')
    else v_tx.activity_bucket
  end;

  if v_new_type not in ('receita', 'despesa') then
    raise exception 'Tipo de lançamento inválido.' using errcode = '22023';
  end if;

  if v_has_history and v_new_type <> v_tx.type then
    raise exception 'Não é permitido alterar o tipo (receita/despesa) de lançamento com histórico de baixas ou estornos.'
      using errcode = '22023';
  end if;

  if length(v_new_desc) = 0 or length(v_new_desc) > 240 then
    raise exception 'Descrição inválida.' using errcode = '22023';
  end if;

  if length(v_new_cat) = 0 or length(v_new_cat) > 120 then
    raise exception 'Categoria inválida.' using errcode = '22023';
  end if;

  if v_new_amount_cents is null or v_new_amount_cents <= 0 then
    raise exception 'O valor do lançamento deve ser maior que zero.' using errcode = '22023';
  end if;

  if v_new_amount_cents < v_net_settled_cents then
    raise exception 'O novo valor do lançamento (%) não pode ser inferior ao valor já liquidado (%). Estorne a diferença antes de reduzir o valor.',
      v_new_amount_cents, v_net_settled_cents
      using errcode = '22023';
  end if;

  if v_new_customer_id is not null and not exists (
    select 1 from public.customers c where c.company_id = p_company_id and c.id = v_new_customer_id
  ) then
    raise exception 'Cliente informado não pertence a esta empresa.' using errcode = '23503';
  end if;

  if v_new_catalog_id is not null and not exists (
    select 1 from public.catalog_items ci where ci.company_id = p_company_id and ci.id = v_new_catalog_id
  ) then
    raise exception 'Item de catálogo informado não pertence a esta empresa.' using errcode = '23503';
  end if;

  update public.transactions
     set type = v_new_type,
         description = v_new_desc,
         category = v_new_cat,
         supplier_name = case when p_patch ? 'supplier_name' then nullif(btrim(coalesce(p_patch ->> 'supplier_name', '')), '') else supplier_name end,
         catalog_item_id = v_new_catalog_id,
         catalog_item_name = case when p_patch ? 'catalog_item_name' then nullif(btrim(coalesce(p_patch ->> 'catalog_item_name', '')), '') else catalog_item_name end,
         quantity = case when p_patch ? 'quantity' then nullif(p_patch ->> 'quantity', '')::numeric else quantity end,
         unit_price_cents = case when p_patch ? 'unit_price_cents' then nullif(p_patch ->> 'unit_price_cents', '')::bigint else unit_price_cents end,
         discount_cents = case when p_patch ? 'discount_cents' then nullif(p_patch ->> 'discount_cents', '')::bigint else discount_cents end,
         amount_cents = v_new_amount_cents,
         competence_date = v_new_comp_date,
         due_date = v_new_due_date,
         payment_method = v_new_pm,
         customer_id = v_new_customer_id,
         customer_name = case when p_patch ? 'customer_name' then nullif(btrim(coalesce(p_patch ->> 'customer_name', '')), '') else customer_name end,
         activity_bucket = v_new_activity_bucket,
         is_internal_transfer = case when p_patch ? 'is_internal_transfer' then (p_patch ->> 'is_internal_transfer')::boolean else is_internal_transfer end,
         notes = case when p_patch ? 'notes' then coalesce(p_patch ->> 'notes', '') else notes end,
         updated_at = pg_catalog.now()
   where company_id = p_company_id
     and id = p_transaction_id;

  v_tx := public._recompute_transaction_settlement_state(p_company_id, p_transaction_id);

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'transaction_updated',
    'transaction',
    p_transaction_id,
    jsonb_build_object(
      'amount_cents', v_tx.amount_cents,
      'status', v_tx.status,
      'updated_fields', (select pg_catalog.jsonb_agg(k) from pg_catalog.jsonb_object_keys(p_patch) as k)
    )
  );

  v_response := public._build_transaction_response(p_company_id, p_transaction_id);

  perform public._idempotency_record(
    v_uid,
    'update_transaction',
    p_idempotency_key,
    p_company_id,
    v_hash,
    v_response
  );

  return v_response;
end;
$$;

-- 11.3 Baixa parcial ou total transacional com trava FOR UPDATE e idempotência verificada por hash
create or replace function public.rpc_record_transaction_settlement(
  p_company_id uuid,
  p_transaction_id uuid,
  p_amount_cents bigint,
  p_settlement_date date,
  p_payment_method text,
  p_notes text default '',
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_pm text := coalesce(nullif(btrim(p_payment_method), ''), 'Pix');
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_tx public.transactions%rowtype;
  v_net_settled_cents bigint;
  v_remaining_cents bigint;
  v_settlement_id uuid;
  v_response jsonb;
begin
  if not public.user_can_write_company(p_company_id) then
    raise exception 'Permissão insuficiente para registrar baixas nesta empresa.'
      using errcode = '42501';
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'O valor da baixa deve ser maior que zero.' using errcode = '22023';
  end if;

  if p_settlement_date is null then
    raise exception 'Informe a data efetiva da baixa.' using errcode = '22023';
  end if;

  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'transaction_id', p_transaction_id,
    'amount_cents', p_amount_cents,
    'settlement_date', p_settlement_date,
    'payment_method', v_pm,
    'notes', coalesce(p_notes, '')
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'record_settlement', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  select * into v_tx
  from public.transactions t
  where t.company_id = p_company_id
    and t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'Lançamento financeiro não encontrado.' using errcode = 'P0002';
  end if;

  if v_tx.status = 'cancelado' then
    raise exception 'Não é possível registrar baixa em lançamento cancelado.' using errcode = '22023';
  end if;

  select coalesce(sum(case when s.is_reversal then -s.amount_cents else s.amount_cents end), 0)
    into v_net_settled_cents
  from public.transaction_settlements s
  where s.company_id = p_company_id
    and s.transaction_id = p_transaction_id;

  v_remaining_cents := v_tx.amount_cents - v_net_settled_cents;

  if v_remaining_cents <= 0 then
    raise exception 'Este lançamento já está integralmente liquidado.' using errcode = '22023';
  end if;

  if p_amount_cents > v_remaining_cents then
    raise exception 'Valor informado (%) excede o saldo restante do lançamento (%).',
      p_amount_cents, v_remaining_cents
      using errcode = '22023';
  end if;

  insert into public.transaction_settlements (
    company_id,
    transaction_id,
    amount_cents,
    settlement_date,
    payment_method,
    notes,
    is_reversal,
    created_by
  )
  values (
    p_company_id,
    p_transaction_id,
    p_amount_cents,
    p_settlement_date,
    v_pm,
    coalesce(p_notes, ''),
    false,
    v_uid
  )
  returning id into v_settlement_id;

  v_tx := public._recompute_transaction_settlement_state(p_company_id, p_transaction_id);

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'transaction_settlement_recorded',
    'transaction',
    p_transaction_id,
    jsonb_build_object(
      'settlement_id', v_settlement_id,
      'amount_cents', p_amount_cents,
      'settlement_date', p_settlement_date,
      'payment_method', v_pm,
      'new_status', v_tx.status
    )
  );

  v_response := public._build_transaction_response(p_company_id, p_transaction_id);

  perform public._idempotency_record(
    v_uid,
    'record_settlement',
    p_idempotency_key,
    p_company_id,
    v_hash,
    v_response
  );

  return v_response;
end;
$$;

-- 11.4 Estorno auditável com justificativa obrigatória, trava FOR UPDATE e idempotência verificada
create or replace function public.rpc_reverse_transaction_settlement(
  p_company_id uuid,
  p_transaction_id uuid,
  p_settlement_id uuid,
  p_reason text,
  p_reversal_date date default current_date,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_rev_date date := coalesce(p_reversal_date, current_date);
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_tx public.transactions%rowtype;
  v_target public.transaction_settlements%rowtype;
  v_reversal_id uuid;
  v_response jsonb;
begin
  if not public.user_can_write_company(p_company_id) then
    raise exception 'Permissão insuficiente para estornar baixas nesta empresa.'
      using errcode = '42501';
  end if;

  if length(v_reason) < 3 then
    raise exception 'Informe uma justificativa de pelo menos 3 caracteres para realizar o estorno.'
      using errcode = '22023';
  end if;

  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'transaction_id', p_transaction_id,
    'settlement_id', p_settlement_id,
    'reason', v_reason,
    'reversal_date', v_rev_date
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'reverse_settlement', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  select * into v_tx
  from public.transactions t
  where t.company_id = p_company_id
    and t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'Lançamento financeiro não encontrado.' using errcode = 'P0002';
  end if;

  if v_tx.status = 'cancelado' then
    raise exception 'Não é possível estornar baixas de um lançamento cancelado.' using errcode = '22023';
  end if;

  select * into v_target
  from public.transaction_settlements s
  where s.company_id = p_company_id
    and s.transaction_id = p_transaction_id
    and s.id = p_settlement_id
  for update;

  if not found then
    raise exception 'Baixa informada não encontrada para este lançamento.' using errcode = 'P0002';
  end if;

  if v_target.is_reversal then
    raise exception 'Não é permitido estornar um registro que já é um estorno.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.transaction_settlements r
    where r.company_id = p_company_id
      and r.reversed_settlement_id = p_settlement_id
      and r.is_reversal = true
  ) then
    raise exception 'Esta baixa já foi estornada anteriormente.' using errcode = '23505';
  end if;

  insert into public.transaction_settlements (
    company_id,
    transaction_id,
    amount_cents,
    settlement_date,
    payment_method,
    notes,
    is_reversal,
    reversed_settlement_id,
    reason,
    created_by
  )
  values (
    p_company_id,
    p_transaction_id,
    v_target.amount_cents,
    v_rev_date,
    v_target.payment_method,
    'Estorno da baixa ' || v_target.id::text,
    true,
    v_target.id,
    v_reason,
    v_uid
  )
  returning id into v_reversal_id;

  v_tx := public._recompute_transaction_settlement_state(p_company_id, p_transaction_id);

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'transaction_settlement_reversed',
    'transaction',
    p_transaction_id,
    jsonb_build_object(
      'reversed_settlement_id', v_target.id,
      'reversal_id', v_reversal_id,
      'amount_cents', v_target.amount_cents,
      'reversal_date', v_rev_date,
      'reason', v_reason,
      'new_status', v_tx.status,
      'new_settlement_date', v_tx.settlement_date
    )
  );

  v_response := public._build_transaction_response(p_company_id, p_transaction_id);

  perform public._idempotency_record(
    v_uid,
    'reverse_settlement',
    p_idempotency_key,
    p_company_id,
    v_hash,
    v_response
  );

  return v_response;
end;
$$;

-- 11.5 Cancelamento auditável (exige saldo líquido liquidado = 0) + idempotência verificada
create or replace function public.rpc_cancel_transaction(
  p_company_id uuid,
  p_transaction_id uuid,
  p_reason text,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_tx public.transactions%rowtype;
  v_net_settled_cents bigint;
  v_response jsonb;
begin
  if not public.user_can_write_company(p_company_id) then
    raise exception 'Permissão insuficiente para cancelar lançamentos nesta empresa.'
      using errcode = '42501';
  end if;

  if length(v_reason) < 3 then
    raise exception 'Informe uma justificativa de pelo menos 3 caracteres para cancelar o lançamento.'
      using errcode = '22023';
  end if;

  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'transaction_id', p_transaction_id,
    'reason', v_reason
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'cancel_transaction', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  select * into v_tx
  from public.transactions t
  where t.company_id = p_company_id
    and t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'Lançamento financeiro não encontrado.' using errcode = 'P0002';
  end if;

  if v_tx.status = 'cancelado' then
    raise exception 'Este lançamento já se encontra cancelado.' using errcode = '22023';
  end if;

  select coalesce(sum(case when s.is_reversal then -s.amount_cents else s.amount_cents end), 0)
    into v_net_settled_cents
  from public.transaction_settlements s
  where s.company_id = p_company_id
    and s.transaction_id = p_transaction_id;

  if v_net_settled_cents > 0 then
    raise exception 'Estorne todas as baixas ativas antes de cancelar este lançamento.'
      using errcode = '22023';
  end if;

  update public.transactions
     set status = 'cancelado',
         settlement_date = null,
         cancelled_at = current_date,
         cancellation_reason = v_reason,
         updated_at = pg_catalog.now()
   where company_id = p_company_id
     and id = p_transaction_id;

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'transaction_cancelled',
    'transaction',
    p_transaction_id,
    jsonb_build_object('reason', v_reason)
  );

  v_response := public._build_transaction_response(p_company_id, p_transaction_id);

  perform public._idempotency_record(
    v_uid,
    'cancel_transaction',
    p_idempotency_key,
    p_company_id,
    v_hash,
    v_response
  );

  return v_response;
end;
$$;

-- 11.6 Exclusão segura de lançamento (permitida apenas sem histórico de baixas/estornos e não cancelado)
create or replace function public.rpc_delete_transaction(
  p_company_id uuid,
  p_transaction_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tx public.transactions%rowtype;
  v_settlement_count integer;
begin
  if not public.user_can_write_company(p_company_id) then
    raise exception 'Permissão insuficiente para excluir lançamentos nesta empresa.'
      using errcode = '42501';
  end if;

  select * into v_tx
  from public.transactions t
  where t.company_id = p_company_id
    and t.id = p_transaction_id
  for update;

  if not found then
    raise exception 'Lançamento financeiro não encontrado.' using errcode = 'P0002';
  end if;

  if v_tx.status = 'cancelado' then
    raise exception 'Lançamentos cancelados integram a trilha de auditoria e não podem ser excluídos.'
      using errcode = '22023';
  end if;

  select count(*)
    into v_settlement_count
  from public.transaction_settlements s
  where s.company_id = p_company_id
    and s.transaction_id = p_transaction_id;

  if v_settlement_count > 0 then
    raise exception 'Não é permitido excluir lançamento que possui histórico de baixas ou estornos. Estorne e cancele para preservar a auditoria.'
      using errcode = '22023';
  end if;

  delete from public.transactions
  where company_id = p_company_id
    and id = p_transaction_id;

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'transaction_deleted',
    'transaction',
    p_transaction_id,
    jsonb_build_object(
      'type', v_tx.type,
      'description', v_tx.description,
      'amount_cents', v_tx.amount_cents
    )
  );

  return jsonb_build_object(
    'deleted', true,
    'transaction_id', p_transaction_id
  );
end;
$$;

-- 11.7 Criação em lote atômica de lançamentos recorrentes (anti-duplicidade por recurrence_key + idempotência verificada)
create or replace function public.rpc_create_recurring_transactions(
  p_company_id uuid,
  p_items jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_item jsonb;
  v_type text;
  v_desc text;
  v_cat text;
  v_amount_cents bigint;
  v_comp_date date;
  v_due_date date;
  v_pm text;
  v_rec_key text;
  v_init_cents bigint;
  v_init_date date;
  v_status text;
  v_customer_id uuid;
  v_catalog_id uuid;
  v_inserted_id uuid;
  v_created_ids uuid[] := '{}'::uuid[];
  v_skipped_count integer := 0;
  v_response jsonb;
begin
  if not public.user_can_write_company(p_company_id) then
    raise exception 'Permissão insuficiente para criar lançamentos recorrentes nesta empresa.'
      using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Informe uma lista válida de ocorrências recorrentes.' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_array_length(p_items) < 1 or pg_catalog.jsonb_array_length(p_items) > 60 then
    raise exception 'A criação recorrente aceita entre 1 e 60 ocorrências por lote.' using errcode = '22023';
  end if;

  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'items', p_items
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'create_recurring_transactions', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  for v_item in select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    v_type := coalesce(v_item ->> 'type', 'despesa');
    v_desc := btrim(coalesce(v_item ->> 'description', ''));
    v_cat := btrim(coalesce(v_item ->> 'category', ''));
    v_amount_cents := (v_item ->> 'amount_cents')::bigint;
    v_comp_date := (v_item ->> 'competence_date')::date;
    v_due_date := (v_item ->> 'due_date')::date;
    v_pm := coalesce(nullif(btrim(coalesce(v_item ->> 'payment_method', '')), ''), 'Pix');
    v_rec_key := nullif(btrim(coalesce(v_item ->> 'recurrence_key', v_item -> 'recurrence' ->> 'recurrenceKey', '')), '');
    v_init_cents := coalesce((v_item ->> 'initial_settlement_cents')::bigint, 0);
    v_init_date := coalesce(nullif(v_item ->> 'initial_settlement_date', '')::date, v_comp_date);
    v_customer_id := nullif(v_item ->> 'customer_id', '')::uuid;
    v_catalog_id := nullif(v_item ->> 'catalog_item_id', '')::uuid;

    if v_type not in ('receita', 'despesa') or length(v_desc) = 0 or length(v_cat) = 0 then
      raise exception 'Item recorrente com tipo, descrição ou categoria inválidos.' using errcode = '22023';
    end if;

    if v_comp_date is null or v_due_date is null then
      raise exception 'Item recorrente deve informar datas de competência e vencimento.' using errcode = '22023';
    end if;

    if v_amount_cents is null or v_amount_cents <= 0 then
      raise exception 'Item recorrente deve possuir valor maior que zero.' using errcode = '22023';
    end if;

    if v_init_cents < 0 or v_init_cents > v_amount_cents then
      raise exception 'Baixa inicial inválida em item recorrente.' using errcode = '22023';
    end if;

    if nullif(v_item ->> 'activity_bucket', '') is not null
       and (v_item ->> 'activity_bucket') not in ('comercio', 'servicos') then
      raise exception 'Enquadramento de atividade inválido em item recorrente.' using errcode = '22023';
    end if;

    if v_customer_id is not null and not exists (
      select 1 from public.customers c where c.company_id = p_company_id and c.id = v_customer_id
    ) then
      raise exception 'Cliente informado na recorrência não pertence a esta empresa.' using errcode = '23503';
    end if;

    if v_catalog_id is not null and not exists (
      select 1 from public.catalog_items ci where ci.company_id = p_company_id and ci.id = v_catalog_id
    ) then
      raise exception 'Item de catálogo informado na recorrência não pertence a esta empresa.' using errcode = '23503';
    end if;

    v_status := case when v_due_date < current_date then 'atrasado' else 'pendente' end;
    v_inserted_id := null;

    insert into public.transactions (
      company_id,
      type,
      description,
      category,
      supplier_name,
      catalog_item_id,
      catalog_item_name,
      amount_cents,
      competence_date,
      due_date,
      settlement_date,
      status,
      payment_method,
      customer_id,
      customer_name,
      activity_bucket,
      is_internal_transfer,
      recurrence,
      recurrence_key,
      notes,
      created_by
    )
    values (
      p_company_id,
      v_type,
      v_desc,
      v_cat,
      nullif(btrim(coalesce(v_item ->> 'supplier_name', '')), ''),
      v_catalog_id,
      nullif(btrim(coalesce(v_item ->> 'catalog_item_name', '')), ''),
      v_amount_cents,
      v_comp_date,
      v_due_date,
      null,
      v_status,
      v_pm,
      v_customer_id,
      nullif(btrim(coalesce(v_item ->> 'customer_name', '')), ''),
      nullif(v_item ->> 'activity_bucket', ''),
      coalesce((v_item ->> 'is_internal_transfer')::boolean, false),
      case when v_item ? 'recurrence' and jsonb_typeof(v_item -> 'recurrence') = 'object' then v_item -> 'recurrence' else null end,
      v_rec_key,
      coalesce(v_item ->> 'notes', ''),
      v_uid
    )
    on conflict (company_id, recurrence_key)
      where recurrence_key is not null and status <> 'cancelado'
    do nothing
    returning id into v_inserted_id;

    if v_inserted_id is null then
      v_skipped_count := v_skipped_count + 1;
    else
      if v_init_cents > 0 then
        insert into public.transaction_settlements (
          company_id,
          transaction_id,
          amount_cents,
          settlement_date,
          payment_method,
          notes,
          is_reversal,
          created_by
        )
        values (
          p_company_id,
          v_inserted_id,
          v_init_cents,
          v_init_date,
          v_pm,
          'Liquidação inicial da recorrência',
          false,
          v_uid
        );
        perform public._recompute_transaction_settlement_state(p_company_id, v_inserted_id);
      end if;

      v_created_ids := array_append(v_created_ids, v_inserted_id);
    end if;
  end loop;

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'recurring_transactions_created',
    'transaction',
    null,
    jsonb_build_object(
      'created_count', coalesce(array_length(v_created_ids, 1), 0),
      'skipped_duplicates', v_skipped_count
    )
  );

  v_response := jsonb_build_object(
    'created_count', coalesce(array_length(v_created_ids, 1), 0),
    'skipped_duplicates', v_skipped_count,
    'transactions', coalesce(
      (
        select pg_catalog.jsonb_agg(public._build_transaction_response(p_company_id, cid))
        from unnest(v_created_ids) as cid
      ),
      '[]'::jsonb
    )
  );

  perform public._idempotency_record(
    v_uid,
    'create_recurring_transactions',
    p_idempotency_key,
    p_company_id,
    v_hash,
    v_response
  );

  return v_response;
end;
$$;

-- ============================================================================
-- 12. RPCs DO PAINEL MASTER E PROCEDIMENTO AUTORIZADO DE EXPORTAÇÃO/RECUPERAÇÃO
-- ============================================================================

-- 12.1 Visão operacional agregada MASTER (sem acesso a lançamentos ou saldos de clientes)
create or replace function public.rpc_master_operational_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_total_users bigint;
  v_active_users bigint;
  v_suspended_users bigint;
  v_new_30d bigint;
  v_total_companies bigint;
  v_active_companies bigint;
  v_active_announcements bigint;
begin
  if not public.is_platform_master() then
    raise exception 'Acesso restrito a administradores MASTER ativos.' using errcode = '42501';
  end if;

  select
    count(*),
    count(*) filter (where access_status = 'ativo'),
    count(*) filter (where access_status = 'suspenso'),
    count(*) filter (where created_at >= pg_catalog.now() - interval '30 days')
    into v_total_users, v_active_users, v_suspended_users, v_new_30d
  from public.user_profiles;

  select
    count(*),
    count(*) filter (where status = 'ativa')
    into v_total_companies, v_active_companies
  from public.companies;

  select count(*)
    into v_active_announcements
  from public.platform_announcements
  where active = true;

  return jsonb_build_object(
    'totalUsers', v_total_users,
    'activeUsers', v_active_users,
    'suspendedUsers', v_suspended_users,
    'newSignups30d', v_new_30d,
    'totalCompanies', v_total_companies,
    'activeCompanies', v_active_companies,
    'activeAnnouncements', v_active_announcements
  );
end;
$$;

-- 12.2 Listagem operacional de usuários MASTER (apenas metadados de conta e contagem de empresas)
create or replace function public.rpc_master_list_users()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_platform_master() then
    raise exception 'Acesso restrito a administradores MASTER ativos.' using errcode = '42501';
  end if;

  return coalesce(
    (
      select pg_catalog.jsonb_agg(
        jsonb_build_object(
          'id', up.user_id,
          'name', up.full_name,
          'email', up.email,
          'accessStatus', up.access_status,
          'companiesCount', (
            select count(*)
            from public.company_memberships cm
            where cm.user_id = up.user_id
              and cm.active = true
              and cm.role = 'owner'
          ),
          'createdAt', pg_catalog.to_char(up.created_at, 'YYYY-MM-DD'),
          'lastActiveAt', pg_catalog.to_char(up.last_active_at, 'YYYY-MM-DD')
        )
        order by up.created_at desc
      )
      from public.user_profiles up
    ),
    '[]'::jsonb
  );
end;
$$;

-- 12.3 Alteração de status de acesso de usuário pelo MASTER (suspensão/reativação auditável)
create or replace function public.rpc_master_update_user_status(
  p_target_user_id uuid,
  p_access_status text,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_updated public.user_profiles%rowtype;
  v_companies_count bigint;
begin
  if not public.is_platform_master() then
    raise exception 'Acesso restrito a administradores MASTER ativos.' using errcode = '42501';
  end if;

  if p_access_status not in ('ativo', 'suspenso', 'convidado') then
    raise exception 'Status de acesso inválido.' using errcode = '22023';
  end if;

  if p_target_user_id = v_uid and p_access_status <> 'ativo' then
    raise exception 'Um administrador MASTER não pode suspender a própria conta.' using errcode = '42501';
  end if;

  if p_access_status = 'suspenso' and exists (
    select 1 from public.platform_admins pa
    where pa.user_id = p_target_user_id and pa.active = true and pa.revoked_at is null
  ) then
    raise exception 'Revogue primeiro o papel MASTER via console administrativo do banco antes de suspender este usuário.'
      using errcode = '42501';
  end if;

  perform pg_catalog.set_config('neo_mei.allow_profile_status_update', 'on', true);

  update public.user_profiles
     set access_status = p_access_status,
         updated_at = pg_catalog.now()
   where user_id = p_target_user_id
  returning * into v_updated;

  perform pg_catalog.set_config('neo_mei.allow_profile_status_update', 'off', true);

  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'P0002';
  end if;

  perform public._write_audit_log(
    null,
    v_uid,
    'master_user_status_updated',
    'user_profile',
    p_target_user_id,
    jsonb_build_object(
      'new_access_status', p_access_status,
      'reason', btrim(coalesce(p_reason, ''))
    )
  );

  select count(*) into v_companies_count
  from public.company_memberships cm
  where cm.user_id = v_updated.user_id and cm.active = true and cm.role = 'owner';

  return jsonb_build_object(
    'id', v_updated.user_id,
    'name', v_updated.full_name,
    'email', v_updated.email,
    'accessStatus', v_updated.access_status,
    'companiesCount', v_companies_count,
    'createdAt', pg_catalog.to_char(v_updated.created_at, 'YYYY-MM-DD'),
    'lastActiveAt', pg_catalog.to_char(v_updated.last_active_at, 'YYYY-MM-DD')
  );
end;
$$;

-- 12.4 Atualização de parâmetros fiscais oficiais/globais por ano (somente MASTER)
create or replace function public.rpc_master_upsert_official_fiscal_parameters(
  p_reference_year integer,
  p_annual_revenue_limit_cents bigint,
  p_alert_threshold_percent integer,
  p_default_das_due_day integer,
  p_estimated_das_comercio_cents bigint,
  p_estimated_das_servicos_cents bigint,
  p_estimated_das_misto_cents bigint,
  p_is_officially_validated boolean default false,
  p_official_source text default '',
  p_disclaimer text default ''
)
returns public.official_fiscal_parameters_by_year
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_source text := btrim(coalesce(p_official_source, ''));
  v_row public.official_fiscal_parameters_by_year%rowtype;
begin
  if not public.is_platform_master() then
    raise exception 'Apenas administradores MASTER ativos podem alterar parâmetros fiscais oficiais.'
      using errcode = '42501';
  end if;

  if p_is_officially_validated and length(v_source) < 5 then
    raise exception 'Para marcar um exercício como oficialmente validado, informe a fonte normativa oficial.'
      using errcode = '22023';
  end if;

  insert into public.official_fiscal_parameters_by_year (
    reference_year,
    annual_revenue_limit_cents,
    alert_threshold_percent,
    default_das_due_day,
    estimated_das_comercio_cents,
    estimated_das_servicos_cents,
    estimated_das_misto_cents,
    is_officially_validated,
    official_source,
    validated_at,
    disclaimer,
    updated_by
  )
  values (
    p_reference_year,
    p_annual_revenue_limit_cents,
    p_alert_threshold_percent,
    p_default_das_due_day,
    p_estimated_das_comercio_cents,
    p_estimated_das_servicos_cents,
    p_estimated_das_misto_cents,
    coalesce(p_is_officially_validated, false),
    v_source,
    case when coalesce(p_is_officially_validated, false) then pg_catalog.now() else null end,
    coalesce(
      nullif(btrim(p_disclaimer), ''),
      'Referência configurável sujeita à validação normativa oficial para o exercício.'
    ),
    v_uid
  )
  on conflict (reference_year) do update
    set annual_revenue_limit_cents = excluded.annual_revenue_limit_cents,
        alert_threshold_percent = excluded.alert_threshold_percent,
        default_das_due_day = excluded.default_das_due_day,
        estimated_das_comercio_cents = excluded.estimated_das_comercio_cents,
        estimated_das_servicos_cents = excluded.estimated_das_servicos_cents,
        estimated_das_misto_cents = excluded.estimated_das_misto_cents,
        is_officially_validated = excluded.is_officially_validated,
        official_source = excluded.official_source,
        validated_at = excluded.validated_at,
        disclaimer = excluded.disclaimer,
        updated_by = excluded.updated_by,
        updated_at = pg_catalog.now()
  returning * into v_row;

  perform public._write_audit_log(
    null,
    v_uid,
    'official_fiscal_parameters_upserted',
    'official_fiscal_parameters_by_year',
    null,
    jsonb_build_object(
      'reference_year', v_row.reference_year,
      'is_officially_validated', v_row.is_officially_validated,
      'official_source', v_row.official_source
    )
  );

  return v_row;
end;
$$;

-- 12.5 Gestão de comunicados MASTER
create or replace function public.rpc_master_create_announcement(
  p_title text,
  p_message text,
  p_audience text default 'todos',
  p_active boolean default true
)
returns public.platform_announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.platform_announcements%rowtype;
begin
  if not public.is_platform_master() then
    raise exception 'Apenas administradores MASTER ativos podem publicar comunicados.'
      using errcode = '42501';
  end if;

  insert into public.platform_announcements (title, message, audience, active, published_by)
  values (btrim(p_title), btrim(p_message), p_audience, coalesce(p_active, true), v_uid)
  returning * into v_row;

  perform public._write_audit_log(
    null,
    v_uid,
    'master_announcement_created',
    'platform_announcement',
    v_row.id,
    jsonb_build_object('title', v_row.title, 'audience', v_row.audience)
  );

  return v_row;
end;
$$;

create or replace function public.rpc_master_toggle_announcement(
  p_announcement_id uuid,
  p_active boolean
)
returns public.platform_announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.platform_announcements%rowtype;
begin
  if not public.is_platform_master() then
    raise exception 'Apenas administradores MASTER ativos podem alterar comunicados.'
      using errcode = '42501';
  end if;

  update public.platform_announcements
     set active = coalesce(p_active, false),
         updated_at = pg_catalog.now()
   where id = p_announcement_id
  returning * into v_row;

  if not found then
    raise exception 'Comunicado não encontrado.' using errcode = 'P0002';
  end if;

  perform public._write_audit_log(
    null,
    v_uid,
    'master_announcement_toggled',
    'platform_announcement',
    v_row.id,
    jsonb_build_object('active', v_row.active)
  );

  return v_row;
end;
$$;

-- 12.6 Concessão e revogação imediata de privilégio MASTER (EXCLUSIVO service_role / SQL Editor)
create or replace function public.rpc_set_platform_master_status(
  p_user_id uuid,
  p_active boolean,
  p_note text default ''
)
returns public.platform_admins
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.platform_admins%rowtype;
begin
  if auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Concessão ou revogação de privilégio MASTER é restrita ao ambiente privilegiado (service_role/SQL Editor).'
      using errcode = '42501';
  end if;

  insert into public.platform_admins (user_id, active, revoked_at, note)
  values (
    p_user_id,
    coalesce(p_active, false),
    case when coalesce(p_active, false) then null else pg_catalog.now() end,
    btrim(coalesce(p_note, ''))
  )
  on conflict (user_id) do update
    set active = excluded.active,
        revoked_at = excluded.revoked_at,
        note = case when excluded.note <> '' then excluded.note else public.platform_admins.note end,
        updated_at = pg_catalog.now()
  returning * into v_row;

  return v_row;
end;
$$;

-- 12.7 Procedimento autorizado de exportação/recuperação de dados (inclusive para contas suspensas)
-- Restrito EXCLUSIVAMENTE a `service_role` / manutenção autorizada no servidor.
create or replace function public.rpc_export_company_data_authorized(
  p_company_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_company public.companies%rowtype;
  v_result jsonb;
begin
  if auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Exportação de recuperação restrita a procedimento administrativo autorizado no servidor.'
      using errcode = '42501';
  end if;

  if length(v_reason) < 5 then
    raise exception 'Informe motivo formal (mínimo 5 caracteres) para a exportação autorizada.'
      using errcode = '22023';
  end if;

  select * into v_company
  from public.companies c
  where c.id = p_company_id;

  if not found then
    raise exception 'Empresa não encontrada para exportação.' using errcode = 'P0002';
  end if;

  v_result := jsonb_build_object(
    'exported_at', pg_catalog.now(),
    'export_reason', v_reason,
    'company', pg_catalog.to_jsonb(v_company),
    'opening_balance_audits', coalesce(
      (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(oba) order by oba.changed_at desc)
       from public.opening_balance_audits oba where oba.company_id = p_company_id),
      '[]'::jsonb
    ),
    'fiscal_references_by_year', coalesce(
      (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(cfr) order by cfr.reference_year desc)
       from public.company_fiscal_references_by_year cfr where cfr.company_id = p_company_id),
      '[]'::jsonb
    ),
    'customers', coalesce(
      (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(cu) order by cu.name asc)
       from public.customers cu where cu.company_id = p_company_id),
      '[]'::jsonb
    ),
    'catalog_items', coalesce(
      (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ci) order by ci.name asc)
       from public.catalog_items ci where ci.company_id = p_company_id),
      '[]'::jsonb
    ),
    'transactions', coalesce(
      (select pg_catalog.jsonb_agg(public._build_transaction_response(p_company_id, t.id) order by t.competence_date desc)
       from public.transactions t where t.company_id = p_company_id),
      '[]'::jsonb
    ),
    'pricing_simulations', coalesce(
      (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ps) order by ps.created_at desc)
       from public.pricing_simulations ps where ps.company_id = p_company_id),
      '[]'::jsonb
    ),
    'fiscal_obligations', coalesce(
      (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(fo) order by fo.due_date asc)
       from public.fiscal_obligations fo where fo.company_id = p_company_id),
      '[]'::jsonb
    ),
    'irpf_year_records', coalesce(
      (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ir) order by ir.year desc)
       from public.irpf_year_records ir where ir.company_id = p_company_id),
      '[]'::jsonb
    ),
    'audit_logs', coalesce(
      (select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(al) order by al.created_at desc)
       from public.audit_logs al where al.company_id = p_company_id),
      '[]'::jsonb
    )
  );

  perform public._write_audit_log(
    p_company_id,
    null,
    'company_data_exported_authorized',
    'company',
    p_company_id,
    jsonb_build_object('reason', v_reason)
  );

  return v_result;
end;
$$;

-- ============================================================================
-- 13. ROW LEVEL SECURITY (RLS) EM 100% DAS TABELAS
-- ============================================================================

alter table public.user_profiles enable row level security;
alter table public.platform_admins enable row level security;
alter table public.companies enable row level security;
alter table public.company_memberships enable row level security;
alter table public.opening_balance_audits enable row level security;
alter table public.official_fiscal_parameters_by_year enable row level security;
alter table public.company_fiscal_references_by_year enable row level security;
alter table public.customers enable row level security;
alter table public.catalog_items enable row level security;
alter table public.pricing_simulations enable row level security;
alter table public.transactions enable row level security;
alter table public.transaction_settlements enable row level security;
alter table public.fiscal_obligations enable row level security;
alter table public.irpf_year_records enable row level security;
alter table public.platform_announcements enable row level security;
alter table public.audit_logs enable row level security;
alter table public.idempotency_requests enable row level security;

-- user_profiles: somente o próprio usuário ATIVO lê/atualiza nome/avatar (status protegido por trigger)
create policy user_profiles_select_own_active
  on public.user_profiles for select to authenticated
  using (user_id = auth.uid() and access_status = 'ativo');

create policy user_profiles_update_own_active
  on public.user_profiles for update to authenticated
  using (user_id = auth.uid() and access_status = 'ativo')
  with check (user_id = auth.uid() and access_status = 'ativo');

-- platform_admins: nenhuma policy para authenticated/anon (acesso exclusivo via SECURITY DEFINER / service_role)

-- companies: leitura para membros ativos; atualização cadastral apenas pelo owner ativo (campos protegidos por trigger)
-- criação e exclusão exclusivas via rpc_complete_company_onboarding e rpc_delete_company
create policy companies_select_member
  on public.companies for select to authenticated
  using (public.user_has_company_access(id));

create policy companies_update_owner
  on public.companies for update to authenticated
  using (public.user_is_company_owner(id))
  with check (public.user_is_company_owner(id));

-- company_memberships: somente leitura do próprio vínculo ativo
create policy company_memberships_select_own
  on public.company_memberships for select to authenticated
  using (public.is_active_authenticated_user() and user_id = auth.uid() and active = true);

-- opening_balance_audits: somente leitura para membros ativos (escrita exclusiva via RPC)
create policy opening_balance_audits_select_member
  on public.opening_balance_audits for select to authenticated
  using (public.user_has_company_access(company_id));

-- official_fiscal_parameters_by_year: leitura para usuários ativos (escrita exclusiva via RPC MASTER)
create policy official_fiscal_parameters_select_active
  on public.official_fiscal_parameters_by_year for select to authenticated
  using (public.is_active_authenticated_user());

-- company_fiscal_references_by_year: leitura para membros ativos; escrita para escritores ativos da empresa
create policy company_fiscal_references_select_member
  on public.company_fiscal_references_by_year for select to authenticated
  using (public.user_has_company_access(company_id));

create policy company_fiscal_references_insert_writer
  on public.company_fiscal_references_by_year for insert to authenticated
  with check (public.user_can_write_company(company_id));

create policy company_fiscal_references_update_writer
  on public.company_fiscal_references_by_year for update to authenticated
  using (public.user_can_write_company(company_id))
  with check (public.user_can_write_company(company_id));

-- customers
create policy customers_select_member
  on public.customers for select to authenticated
  using (public.user_has_company_access(company_id));

create policy customers_insert_writer
  on public.customers for insert to authenticated
  with check (public.user_can_write_company(company_id));

create policy customers_update_writer
  on public.customers for update to authenticated
  using (public.user_can_write_company(company_id))
  with check (public.user_can_write_company(company_id));

create policy customers_delete_writer
  on public.customers for delete to authenticated
  using (public.user_can_write_company(company_id));

-- catalog_items
create policy catalog_items_select_member
  on public.catalog_items for select to authenticated
  using (public.user_has_company_access(company_id));

create policy catalog_items_insert_writer
  on public.catalog_items for insert to authenticated
  with check (public.user_can_write_company(company_id));

create policy catalog_items_update_writer
  on public.catalog_items for update to authenticated
  using (public.user_can_write_company(company_id))
  with check (public.user_can_write_company(company_id));

create policy catalog_items_delete_writer
  on public.catalog_items for delete to authenticated
  using (public.user_can_write_company(company_id));

-- pricing_simulations
create policy pricing_simulations_select_member
  on public.pricing_simulations for select to authenticated
  using (public.user_has_company_access(company_id));

create policy pricing_simulations_insert_writer
  on public.pricing_simulations for insert to authenticated
  with check (public.user_can_write_company(company_id));

create policy pricing_simulations_delete_writer
  on public.pricing_simulations for delete to authenticated
  using (public.user_can_write_company(company_id));

-- transactions: SOMENTE leitura via RLS (toda mutação bloqueada em DML direto e roteada para RPCs)
create policy transactions_select_member
  on public.transactions for select to authenticated
  using (public.user_has_company_access(company_id));

-- transaction_settlements: SOMENTE leitura via RLS (toda mutação exclusiva via RPCs)
create policy transaction_settlements_select_member
  on public.transaction_settlements for select to authenticated
  using (public.user_has_company_access(company_id));

-- fiscal_obligations
create policy fiscal_obligations_select_member
  on public.fiscal_obligations for select to authenticated
  using (public.user_has_company_access(company_id));

create policy fiscal_obligations_insert_writer
  on public.fiscal_obligations for insert to authenticated
  with check (public.user_can_write_company(company_id));

create policy fiscal_obligations_update_writer
  on public.fiscal_obligations for update to authenticated
  using (public.user_can_write_company(company_id))
  with check (public.user_can_write_company(company_id));

create policy fiscal_obligations_delete_writer
  on public.fiscal_obligations for delete to authenticated
  using (public.user_can_write_company(company_id));

-- irpf_year_records
create policy irpf_year_records_select_member
  on public.irpf_year_records for select to authenticated
  using (public.user_has_company_access(company_id));

create policy irpf_year_records_insert_writer
  on public.irpf_year_records for insert to authenticated
  with check (public.user_can_write_company(company_id));

create policy irpf_year_records_update_writer
  on public.irpf_year_records for update to authenticated
  using (public.user_can_write_company(company_id))
  with check (public.user_can_write_company(company_id));

-- platform_announcements: leitura de ativos por usuários ativos; MASTER lê todos (mutação exclusiva via RPC MASTER)
create policy platform_announcements_select_active_or_master
  on public.platform_announcements for select to authenticated
  using (
    (public.is_active_authenticated_user() and active = true)
    or public.is_platform_master()
  );

-- audit_logs: SOMENTE leitura para membros ativos da empresa (sem INSERT/UPDATE/DELETE pelo frontend)
create policy audit_logs_select_member
  on public.audit_logs for select to authenticated
  using (company_id is not null and public.user_has_company_access(company_id));

-- idempotency_requests: nenhuma policy para authenticated/anon (acesso exclusivo via RPCs SECURITY DEFINER)

-- ============================================================================
-- 14. PERMISSÕES EXPLÍCITAS (DATA API COM CONCESSÃO AUTOMÁTICA DESABILITADA)
-- ============================================================================

-- Limpeza defensiva de permissões padrão
revoke all on schema public from public, anon, authenticated;
grant usage on schema public to authenticated, service_role;

revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

-- Garantir privilégios completos à role administrativa do backend
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Privilégios granulares e estritamente mínimos para `authenticated`
grant select, update on public.user_profiles to authenticated;
grant select, update on public.companies to authenticated;
grant select on public.company_memberships to authenticated;
grant select on public.opening_balance_audits to authenticated;
grant select on public.official_fiscal_parameters_by_year to authenticated;
grant select, insert, update on public.company_fiscal_references_by_year to authenticated;
grant select, insert, update, delete on public.customers to authenticated;
grant select, insert, update, delete on public.catalog_items to authenticated;
grant select, insert, delete on public.pricing_simulations to authenticated;
grant select on public.transactions to authenticated;
grant select on public.transaction_settlements to authenticated;
grant select, insert, update, delete on public.fiscal_obligations to authenticated;
grant select, insert, update on public.irpf_year_records to authenticated;
grant select on public.platform_announcements to authenticated;
grant select on public.audit_logs to authenticated;

-- Tabelas sem NENHUMA permissão direta para `authenticated`:
--   public.platform_admins
--   public.idempotency_requests

-- Funções liberadas para execução por `authenticated`
grant execute on function public.is_active_authenticated_user() to authenticated;
grant execute on function public.is_platform_master() to authenticated;
grant execute on function public.user_has_company_access(uuid) to authenticated;
grant execute on function public.user_can_write_company(uuid) to authenticated;
grant execute on function public.user_is_company_owner(uuid) to authenticated;

grant execute on function public.rpc_get_my_account_status() to authenticated;
grant execute on function public.rpc_complete_company_onboarding(text, text, text, text, text, bigint, date, text, integer, text) to authenticated;
grant execute on function public.rpc_update_opening_balance(uuid, bigint, date, text, text) to authenticated;
grant execute on function public.rpc_delete_company(uuid, text) to authenticated;

grant execute on function public.rpc_create_transaction(uuid, text, text, text, bigint, date, date, text, text, uuid, text, numeric, bigint, bigint, uuid, text, text, boolean, text, bigint, date, text, text, text) to authenticated;
grant execute on function public.rpc_update_transaction(uuid, uuid, jsonb, text) to authenticated;
grant execute on function public.rpc_record_transaction_settlement(uuid, uuid, bigint, date, text, text, text) to authenticated;
grant execute on function public.rpc_reverse_transaction_settlement(uuid, uuid, uuid, text, date, text) to authenticated;
grant execute on function public.rpc_cancel_transaction(uuid, uuid, text, text) to authenticated;
grant execute on function public.rpc_delete_transaction(uuid, uuid) to authenticated;
grant execute on function public.rpc_create_recurring_transactions(uuid, jsonb, text) to authenticated;

grant execute on function public.rpc_master_operational_overview() to authenticated;
grant execute on function public.rpc_master_list_users() to authenticated;
grant execute on function public.rpc_master_update_user_status(uuid, text, text) to authenticated;
grant execute on function public.rpc_master_upsert_official_fiscal_parameters(integer, bigint, integer, integer, bigint, bigint, bigint, boolean, text, text) to authenticated;
grant execute on function public.rpc_master_create_announcement(text, text, text, boolean) to authenticated;
grant execute on function public.rpc_master_toggle_announcement(uuid, boolean) to authenticated;

-- Funções estritamente reservadas a `service_role` (revogadas de `authenticated` e `anon`):
--   public.rpc_set_platform_master_status
--   public.rpc_export_company_data_authorized
--   public._write_audit_log
--   public._idempotency_lookup
--   public._idempotency_record
--   public._build_transaction_response
--   public._recompute_transaction_settlement_state

commit;

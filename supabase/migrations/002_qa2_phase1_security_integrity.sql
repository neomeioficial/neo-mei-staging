-- ============================================================================
-- NEO MEI (NeoDigital) — Migração Incremental 002 (QA 2.0.3 — Etapa 1 Revisada)
-- Arquivo: supabase/migrations/002_qa2_phase1_security_integrity.sql
--
-- Objetivo:
--   Corrigir integralmente os achados de Segurança e Integridade da Etapa 1
--   e os defeitos bloqueadores/funcionais identificados na Homologação QA 2.0.2:
--   - BUG-001 (P1): Idempotência obrigatória em TODAS as 9 operações críticas
--                   (incluindo delete_transaction sem default null), proteção
--                   concorrente via pg_advisory_xact_lock + SHA-256 completo
--                   de 100% dos parâmetros persistidos (DEFECT-05), consulta
--                   de reconciliação `rpc_check_idempotency_status` (DEFECT-07)
--                   e ciclo de vida atômico de estoque em create, update,
--                   cancel e delete com bloqueio de estoque insuficiente sem
--                   clamp silencioso (DEFECT-06).
--   - BUG-003 (P1): Separação definitiva das configurações institucionais de
--                   suporte em public.platform_settings (somente MASTER escreve,
--                   usuários suspensos bloqueados via RLS) e higienização/bloqueio
--                   em companies.preferences.
--   - BUG-006 (P2): Bloqueio em profundidade de INSERT e UPDATE em colunas
--                   sensíveis/calculadas, compatibilidade total com PostgREST
--                   UPSERT (com triggers de imutabilidade de chave composta),
--                   recálculo automático serializado (FOR UPDATE + ordenação
--                   determinística anti-deadlock) de customers.total_billed_cents
--                   (DEFECT-03) e sincronização de e-mail autorizado via
--                   auth.users -> user_profiles.
--
-- Hierarquia Canônica de Locks (anti-deadlock por construção):
--   1. pg_advisory_xact_lock (dentro de _idempotency_lookup)
--   2. public.transactions FOR UPDATE (em update / cancel / delete)
--   3. public.catalog_items FOR UPDATE ordenados por id ASC (em _apply_atomic_stock_transition)
--   4. public.customers FOR UPDATE ordenados por (company_id, id) ASC (no trigger AFTER)
--
-- Estratégia obrigatória de implantação (após validação integral em staging):
--   1. Publicar PRIMEIRO o frontend QA 2.0.3 (janela controlada de transição).
--   2. Executar esta migração manualmente no SQL Editor do Supabase.
--   3. Executar `supabase/verification/002_phase1_post_install_checks.sql`.
--   4. Rollback não destrutivo disponível em `supabase/rollbacks/002_rollback.sql` (fora de `supabase/migrations/`).
--
-- Premissas:
--   - Requer `001_neo_mei_initial_schema.sql` já instalado.
--   - Preserva integralmente dados existentes e todas as políticas RLS da 001.
--   - NÃO modifica retroativamente o arquivo 001.
-- ============================================================================

begin;

-- ============================================================================
-- 1. BUG-003 — CONFIGURAÇÕES INSTITUCIONAIS DE SUPORTE (PLATFORM_SETTINGS)
-- ============================================================================

create table if not exists public.platform_settings (
  id boolean primary key default true check (id = true),
  support_channel_label text not null default 'Suporte NEO MEI'
    check (length(btrim(support_channel_label)) between 2 and 120),
  support_email text not null default 'neomeioficial@gmail.com'
    check (
      length(btrim(support_email)) between 5 and 254
      and btrim(support_email) ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
    ),
  support_whatsapp text not null default ''
    check (length(support_whatsapp) <= 40),
  support_url text not null default ''
    check (support_url = '' or support_url ~* '^https://[a-z0-9.-]+(/.*)?$'),
  support_hours text not null default ''
    check (length(support_hours) <= 160),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

drop trigger if exists trg_platform_settings_updated_at on public.platform_settings;
create trigger trg_platform_settings_updated_at
  before update on public.platform_settings
  for each row execute function public.set_updated_at();

insert into public.platform_settings (
  id,
  support_channel_label,
  support_email,
  support_whatsapp,
  support_url,
  support_hours
)
values (
  true,
  'Suporte NEO MEI',
  'neomeioficial@gmail.com',
  '',
  '',
  ''
)
on conflict (id) do nothing;

alter table public.platform_settings enable row level security;

drop policy if exists platform_settings_select_authenticated on public.platform_settings;
create policy platform_settings_select_authenticated
  on public.platform_settings
  for select
  to authenticated
  using (public.is_active_authenticated_user());

revoke all on table public.platform_settings from public, anon, authenticated;
grant select on table public.platform_settings to authenticated;
grant all on table public.platform_settings to service_role;

-- RPC exclusiva de MASTER ativo para atualizar canais institucionais de suporte
create or replace function public.rpc_master_update_platform_support_settings(
  p_support_channel_label text,
  p_support_email text,
  p_support_whatsapp text default '',
  p_support_url text default '',
  p_support_hours text default ''
)
returns public.platform_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_label text := btrim(coalesce(p_support_channel_label, ''));
  v_email text := lower(btrim(coalesce(p_support_email, '')));
  v_whatsapp text := btrim(coalesce(p_support_whatsapp, ''));
  v_url text := btrim(coalesce(p_support_url, ''));
  v_hours text := btrim(coalesce(p_support_hours, ''));
  v_prev public.platform_settings%rowtype;
  v_row public.platform_settings%rowtype;
begin
  if not public.is_platform_master() then
    raise exception 'Acesso restrito a administradores MASTER ativos.'
      using errcode = '42501';
  end if;

  if length(v_label) < 2 or length(v_label) > 120 then
    raise exception 'Informe um nome institucional de suporte entre 2 e 120 caracteres.'
      using errcode = '22023';
  end if;

  if length(v_email) < 5
     or length(v_email) > 254
     or not (v_email ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$') then
    raise exception 'Informe um endereço de e-mail institucional válido.'
      using errcode = '22023';
  end if;

  if length(v_whatsapp) > 40 then
    raise exception 'O telefone/WhatsApp institucional deve ter no máximo 40 caracteres.'
      using errcode = '22023';
  end if;

  if v_url <> '' and not (v_url ~* '^https://[a-z0-9.-]+(/.*)?$') then
    raise exception 'O link institucional deve iniciar com https://.'
      using errcode = '22023';
  end if;

  if length(v_hours) > 160 then
    raise exception 'O horário de atendimento deve ter no máximo 160 caracteres.'
      using errcode = '22023';
  end if;

  select * into v_prev
  from public.platform_settings
  where id = true
  for update;

  insert into public.platform_settings (
    id,
    support_channel_label,
    support_email,
    support_whatsapp,
    support_url,
    support_hours,
    updated_by
  )
  values (
    true,
    v_label,
    v_email,
    v_whatsapp,
    v_url,
    v_hours,
    v_uid
  )
  on conflict (id) do update
    set support_channel_label = excluded.support_channel_label,
        support_email = excluded.support_email,
        support_whatsapp = excluded.support_whatsapp,
        support_url = excluded.support_url,
        support_hours = excluded.support_hours,
        updated_by = excluded.updated_by,
        updated_at = pg_catalog.now()
  returning * into v_row;

  perform public._write_audit_log(
    null,
    v_uid,
    'platform_support_settings_updated',
    'platform_settings',
    null,
    jsonb_build_object(
      'previous_label', coalesce(v_prev.support_channel_label, ''),
      'previous_email', coalesce(v_prev.support_email, ''),
      'support_channel_label', v_row.support_channel_label,
      'support_email', v_row.support_email,
      'support_whatsapp', v_row.support_whatsapp,
      'support_url', v_row.support_url,
      'support_hours', v_row.support_hours
    )
  );

  return v_row;
end;
$$;

revoke all on function public.rpc_master_update_platform_support_settings(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_master_update_platform_support_settings(text, text, text, text, text) to authenticated, service_role;

-- Remove chaves institucionais do default e de empresas existentes (preferências do cliente ficam intactas)
alter table public.companies
  alter column preferences set default jsonb_build_object(
    'defaultPeriod', 'current_month',
    'welcomeNoticeDismissed', false
  );

do $$
begin
  perform pg_catalog.set_config('neo_mei.allow_protected_company_update', 'on', true);

  update public.companies
     set preferences = preferences
       - 'supportChannelLabel'
       - 'supportChannelContact'
       - 'supportEmail'
       - 'supportWhatsapp'
       - 'supportUrl'
       - 'supportHours'
       - 'supportLinks'
   where preferences ?| array[
     'supportChannelLabel',
     'supportChannelContact',
     'supportEmail',
     'supportWhatsapp',
     'supportUrl',
     'supportHours',
     'supportLinks'
   ];

  perform pg_catalog.set_config('neo_mei.allow_protected_company_update', 'off', true);
end $$;

-- ============================================================================
-- 2. BUG-006 — BLINDAGEM DE COLUNAS SENSÍVEIS/CALCULADAS (INSERT, UPDATE, UPSERT)
-- ============================================================================

-- 2.1 Guarda reforçada em `public.companies`
create or replace function public.guard_company_protected_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_forbidden_keys text[] := array[
    'supportChannelLabel',
    'supportChannelContact',
    'supportEmail',
    'supportWhatsapp',
    'supportUrl',
    'supportHours',
    'supportLinks'
  ];
  v_key text;
begin
  if pg_catalog.current_setting('neo_mei.allow_protected_company_update', true) = 'on'
     or CURRENT_USER = 'service_role'
     or (CURRENT_USER in ('postgres', 'supabase_admin') and SESSION_USER in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.owner_user_id is distinct from old.owner_user_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Não é permitido alterar identidade, titular ou data de criação da empresa diretamente.'
      using errcode = '42501';
  end if;

  if new.opening_balance_cents is distinct from old.opening_balance_cents
     or new.opening_balance_date is distinct from old.opening_balance_date then
    raise exception 'O saldo inicial e sua data de referência devem ser alterados exclusivamente via rpc_update_opening_balance.'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    raise exception 'O status operacional da empresa só pode ser alterado por administração MASTER autorizada.'
      using errcode = '42501';
  end if;

  if new.onboarding_completed is distinct from old.onboarding_completed then
    raise exception 'O estado de conclusão do onboarding não pode ser alterado diretamente.'
      using errcode = '42501';
  end if;

  if new.preferences is distinct from old.preferences then
    if new.preferences is null or jsonb_typeof(new.preferences) <> 'object' then
      raise exception 'Preferências da empresa devem ser um objeto JSON válido.'
        using errcode = '22023';
    end if;

    if new.preferences ?| v_forbidden_keys then
      raise exception 'Canais institucionais de suporte pertencem à plataforma NEO MEI e não podem ser gravados em preferências da empresa.'
        using errcode = '42501';
    end if;

    for v_key in select jsonb_object_keys(new.preferences)
    loop
      if v_key not in ('defaultPeriod', 'welcomeNoticeDismissed') then
        raise exception 'Chave de preferência "%" não permitida para atualização direta.', v_key
          using errcode = '42501';
      end if;
    end loop;

    if (new.preferences ? 'defaultPeriod')
       and (new.preferences ->> 'defaultPeriod') not in ('current_month', 'previous_month', 'last_3_months', 'last_6_months', 'current_year') then
      raise exception 'Período padrão de visualização inválido.'
        using errcode = '22023';
    end if;

    if (new.preferences ? 'welcomeNoticeDismissed')
       and jsonb_typeof(new.preferences -> 'welcomeNoticeDismissed') <> 'boolean' then
      raise exception 'Preferência welcomeNoticeDismissed deve ser booleana.'
        using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

-- Privilégio UPDATE por coluna em `public.companies` (sem INSERT/DELETE direto para authenticated)
revoke update on public.companies from authenticated;
grant update (
  owner_name,
  legal_name,
  trade_name,
  cnpj,
  business_segment,
  activity_type,
  cnae_description,
  city,
  state,
  email,
  phone,
  primary_color,
  additional_info,
  custom_revenue_categories,
  custom_expense_categories,
  custom_payment_methods,
  preferences,
  active_fiscal_year
) on public.companies to authenticated;

-- RPC exclusiva de MASTER para alterar status operacional de empresa
create or replace function public.rpc_master_update_company_status(
  p_company_id uuid,
  p_status text,
  p_reason text default ''
)
returns public.companies
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_prev public.companies%rowtype;
  v_updated public.companies%rowtype;
begin
  if not public.is_platform_master() then
    raise exception 'Acesso restrito a administradores MASTER ativos.'
      using errcode = '42501';
  end if;

  if v_status not in ('ativa', 'em_implantacao', 'inativa') then
    raise exception 'Status operacional de empresa inválido.'
      using errcode = '22023';
  end if;

  select * into v_prev
  from public.companies c
  where c.id = p_company_id
  for update;

  if not found then
    raise exception 'Empresa não encontrada.'
      using errcode = 'P0002';
  end if;

  perform pg_catalog.set_config('neo_mei.allow_protected_company_update', 'on', true);

  update public.companies
     set status = v_status,
         updated_at = pg_catalog.now()
   where id = p_company_id
  returning * into v_updated;

  perform pg_catalog.set_config('neo_mei.allow_protected_company_update', 'off', true);

  perform public._write_audit_log(
    p_company_id,
    v_uid,
    'master_company_status_updated',
    'company',
    p_company_id,
    jsonb_build_object(
      'previous_status', v_prev.status,
      'new_status', v_status,
      'reason', v_reason
    )
  );

  return v_updated;
end;
$$;

revoke all on function public.rpc_master_update_company_status(uuid, text, text) from public, anon, authenticated;
grant execute on function public.rpc_master_update_company_status(uuid, text, text) to authenticated, service_role;

-- 2.2 Guarda reforçada, privilégios INSERT/UPDATE por coluna e recálculo serializado em `public.customers`
create or replace function public.guard_customer_protected_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('neo_mei.allow_protected_customer_update', true) = 'on'
     or CURRENT_USER = 'service_role'
     or (CURRENT_USER in ('postgres', 'supabase_admin') and SESSION_USER in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.total_billed_cents, 0) <> 0 then
      raise exception 'O campo total_billed_cents é derivado das movimentações financeiras e não pode ser definido manualmente.'
        using errcode = '42501';
    end if;
    new.total_billed_cents := 0;
    new.created_at := pg_catalog.now();
    new.updated_at := pg_catalog.now();
    return new;
  end if;

  if new.id is distinct from old.id
     or new.company_id is distinct from old.company_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Identidade e vínculo empresarial do cliente são imutáveis.'
      using errcode = '42501';
  end if;

  if new.total_billed_cents is distinct from old.total_billed_cents then
    raise exception 'O total faturado do cliente não pode ser alterado diretamente.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_customers_guard_protected on public.customers;
create trigger trg_customers_guard_protected
  before insert or update on public.customers
  for each row execute function public.guard_customer_protected_columns();

revoke insert, update on public.customers from authenticated;
grant insert (
  company_id,
  name,
  document_type,
  document_number,
  phone,
  email,
  address,
  city,
  notes,
  status
) on public.customers to authenticated;
grant update (
  name,
  document_type,
  document_number,
  phone,
  email,
  address,
  city,
  notes,
  status
) on public.customers to authenticated;

-- Recálculo automático e SERIALIZADO de `customers.total_billed_cents` (DEFECT-03):
-- Adquire lock exclusivo `FOR UPDATE` na linha do cliente ANTES de agregar `public.transactions`,
-- eliminando a condição de corrida (lost update) sob receitas/edições/exclusões simultâneas.
create or replace function public._recalculate_customer_total_billed(
  p_company_id uuid,
  p_customer_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total_cents bigint := 0;
begin
  if p_company_id is null or p_customer_id is null then
    return;
  end if;

  -- Serialização obrigatória ANTES do SELECT SUM(...) em public.transactions
  perform 1
  from public.customers c
  where c.company_id = p_company_id
    and c.id = p_customer_id
  for update;

  if not found then
    return;
  end if;

  select coalesce(sum(t.amount_cents), 0)
    into v_total_cents
  from public.transactions t
  where t.company_id = p_company_id
    and t.customer_id = p_customer_id
    and t.type = 'receita'
    and t.status <> 'cancelado'
    and t.is_internal_transfer = false;

  perform pg_catalog.set_config('neo_mei.allow_protected_customer_update', 'on', true);

  update public.customers
     set total_billed_cents = v_total_cents,
         updated_at = pg_catalog.now()
   where company_id = p_company_id
     and id = p_customer_id;

  perform pg_catalog.set_config('neo_mei.allow_protected_customer_update', 'off', true);
end;
$$;

-- Trigger AFTER com ordenação determinística de locks (company_id, customer_id) ASC
-- para impedir deadlocks quando dois lançamentos concorrentes trocam cliente A <-> cliente B.
create or replace function public.trg_sync_customer_total_billed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public._recalculate_customer_total_billed(old.company_id, old.customer_id);
    return old;
  end if;

  if tg_op = 'INSERT' then
    perform public._recalculate_customer_total_billed(new.company_id, new.customer_id);
    return new;
  end if;

  if old.customer_id is not null
     and new.customer_id is not null
     and (old.company_id is distinct from new.company_id or old.customer_id is distinct from new.customer_id) then
    if (old.company_id::text, old.customer_id::text) < (new.company_id::text, new.customer_id::text) then
      perform public._recalculate_customer_total_billed(old.company_id, old.customer_id);
      perform public._recalculate_customer_total_billed(new.company_id, new.customer_id);
    else
      perform public._recalculate_customer_total_billed(new.company_id, new.customer_id);
      perform public._recalculate_customer_total_billed(old.company_id, old.customer_id);
    end if;
    return new;
  end if;

  if old.customer_id is not null
     and (old.customer_id is distinct from new.customer_id or old.company_id is distinct from new.company_id) then
    perform public._recalculate_customer_total_billed(old.company_id, old.customer_id);
  end if;

  if new.customer_id is not null then
    perform public._recalculate_customer_total_billed(new.company_id, new.customer_id);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_transactions_sync_customer_billed on public.transactions;
create trigger trg_transactions_sync_customer_billed
  after insert or update of company_id, customer_id, type, status, amount_cents, is_internal_transfer or delete
  on public.transactions
  for each row execute function public.trg_sync_customer_total_billed();

-- Backfill seguro de `customers.total_billed_cents` com base nas receitas ativas existentes
do $$
begin
  perform pg_catalog.set_config('neo_mei.allow_protected_customer_update', 'on', true);

  update public.customers c
     set total_billed_cents = coalesce(agg.total_cents, 0),
         updated_at = pg_catalog.now()
    from (
      select
        c2.id as customer_id,
        c2.company_id,
        coalesce(sum(t.amount_cents), 0) as total_cents
      from public.customers c2
      left join public.transactions t
        on t.company_id = c2.company_id
       and t.customer_id = c2.id
       and t.type = 'receita'
       and t.status <> 'cancelado'
       and t.is_internal_transfer = false
      group by c2.id, c2.company_id
    ) agg
   where c.id = agg.customer_id
     and c.company_id = agg.company_id
     and c.total_billed_cents is distinct from agg.total_cents;

  perform pg_catalog.set_config('neo_mei.allow_protected_customer_update', 'off', true);
end $$;

-- 2.3 Guarda reforçada, privilégio por coluna e sincronização de e-mail em `public.user_profiles`
create or replace function public.guard_user_profile_protected_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('neo_mei.allow_profile_status_update', true) = 'on'
     or CURRENT_USER = 'service_role'
     or (
       CURRENT_USER in ('postgres', 'supabase_admin')
       and SESSION_USER in ('postgres', 'supabase_admin', 'supabase_auth_admin')
     ) then
    return new;
  end if;

  if new.user_id is distinct from old.user_id
     or new.access_status is distinct from old.access_status
     or new.email is distinct from old.email
     or new.created_at is distinct from old.created_at then
    raise exception 'Alteração direta de status de acesso, e-mail, identidade ou data de criação não é permitida.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke update on public.user_profiles from authenticated;
grant update (
  full_name,
  avatar_url,
  last_active_at
) on public.user_profiles to authenticated;

-- Sincronização automática de e-mail quando alterado de forma autorizada em `auth.users`
create or replace function public.handle_auth_user_email_updated()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_email text := btrim(coalesce(new.email, ''));
begin
  if new.email is distinct from old.email and length(v_new_email) > 0 then
    perform pg_catalog.set_config('neo_mei.allow_profile_status_update', 'on', true);

    update public.user_profiles
       set email = v_new_email,
           updated_at = pg_catalog.now()
     where user_id = new.id;

    perform pg_catalog.set_config('neo_mei.allow_profile_status_update', 'off', true);
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_updated_neo_mei on auth.users;
create trigger on_auth_user_updated_neo_mei
  after update of email on auth.users
  for each row execute function public.handle_auth_user_email_updated();

-- 2.4 Blindagem de INSERT/UPDATE/UPSERT nas demais tabelas operacionais editáveis
create or replace function public.guard_tenant_row_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if CURRENT_USER = 'service_role'
     or (CURRENT_USER in ('postgres', 'supabase_admin') and SESSION_USER in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.created_at := pg_catalog.now();
    return new;
  end if;

  if new.id is distinct from old.id
     or new.company_id is distinct from old.company_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Colunas de identidade e vínculo multi-tenant são imutáveis.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

-- Guarda de imutabilidade de chave composta para tabelas operacionais que usam PostgREST UPSERT
create or replace function public.guard_company_fiscal_ref_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if CURRENT_USER = 'service_role'
     or (CURRENT_USER in ('postgres', 'supabase_admin') and SESSION_USER in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if new.company_id is distinct from old.company_id
     or new.reference_year is distinct from old.reference_year then
    raise exception 'A chave (company_id, reference_year) da referência fiscal é imutável.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function public.guard_irpf_record_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if CURRENT_USER = 'service_role'
     or (CURRENT_USER in ('postgres', 'supabase_admin') and SESSION_USER in ('postgres', 'supabase_admin')) then
    return new;
  end if;

  if new.company_id is distinct from old.company_id
     or new.year is distinct from old.year then
    raise exception 'A chave (company_id, year) do registro IRPF é imutável.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

-- `public.catalog_items`
drop trigger if exists trg_catalog_items_guard_identity on public.catalog_items;
create trigger trg_catalog_items_guard_identity
  before insert or update on public.catalog_items
  for each row execute function public.guard_tenant_row_identity();

revoke insert, update on public.catalog_items from authenticated;
grant insert (
  company_id,
  type,
  sku,
  name,
  category,
  unit,
  unit_cost_cents,
  sale_price_cents,
  track_stock,
  stock_quantity,
  min_stock,
  description,
  active
) on public.catalog_items to authenticated;
grant update (
  type,
  sku,
  name,
  category,
  unit,
  unit_cost_cents,
  sale_price_cents,
  track_stock,
  stock_quantity,
  min_stock,
  description,
  active
) on public.catalog_items to authenticated;

-- `public.pricing_simulations` (somente INSERT + SELECT + DELETE; sem UPDATE)
drop trigger if exists trg_pricing_simulations_guard_identity on public.pricing_simulations;
create trigger trg_pricing_simulations_guard_identity
  before insert on public.pricing_simulations
  for each row execute function public.guard_tenant_row_identity();

revoke insert, update on public.pricing_simulations from authenticated;
grant insert (
  company_id,
  catalog_item_id,
  name,
  unit_cost_cents,
  additional_costs_cents,
  proportional_expenses_percent,
  sales_fees_percent,
  commission_percent,
  desired_profit_margin_percent,
  suggested_price_cents,
  estimated_unit_profit_cents,
  markup_percent
) on public.pricing_simulations to authenticated;

-- `public.fiscal_obligations`
drop trigger if exists trg_fiscal_obligations_guard_identity on public.fiscal_obligations;
create trigger trg_fiscal_obligations_guard_identity
  before insert or update on public.fiscal_obligations
  for each row execute function public.guard_tenant_row_identity();

revoke insert, update on public.fiscal_obligations from authenticated;
grant insert (
  company_id,
  title,
  category,
  competence,
  year,
  due_date,
  estimated_amount_cents,
  paid_at,
  status,
  notes
) on public.fiscal_obligations to authenticated;
grant update (
  title,
  category,
  competence,
  year,
  due_date,
  estimated_amount_cents,
  paid_at,
  status,
  notes
) on public.fiscal_obligations to authenticated;

-- `public.company_fiscal_references_by_year`
-- PostgREST UPSERT (`ON CONFLICT (company_id, reference_year) DO UPDATE SET ...`) exige
-- privilégio UPDATE nas colunas do payload (incluindo company_id e reference_year);
-- a imutabilidade real da chave composta é imposta pelo trigger `trg_company_fiscal_refs_guard_identity`.
drop trigger if exists trg_company_fiscal_refs_guard_identity on public.company_fiscal_references_by_year;
create trigger trg_company_fiscal_refs_guard_identity
  before update on public.company_fiscal_references_by_year
  for each row execute function public.guard_company_fiscal_ref_identity();

revoke insert, update on public.company_fiscal_references_by_year from authenticated;
grant insert (
  company_id,
  reference_year,
  annual_revenue_limit_cents,
  alert_threshold_percent,
  das_due_day,
  estimated_monthly_das_cents,
  proportional_start_month,
  custom_note
) on public.company_fiscal_references_by_year to authenticated;
grant update (
  company_id,
  reference_year,
  annual_revenue_limit_cents,
  alert_threshold_percent,
  das_due_day,
  estimated_monthly_das_cents,
  proportional_start_month,
  custom_note
) on public.company_fiscal_references_by_year to authenticated;

-- `public.irpf_year_records`
-- Compatível com PostgREST UPSERT (`ON CONFLICT (company_id, year) DO UPDATE SET ...`)
-- com imutabilidade da chave composta imposta pelo trigger `trg_irpf_year_records_guard_identity`.
drop trigger if exists trg_irpf_year_records_guard_identity on public.irpf_year_records;
create trigger trg_irpf_year_records_guard_identity
  before update on public.irpf_year_records
  for each row execute function public.guard_irpf_record_identity();

revoke insert, update on public.irpf_year_records from authenticated;
grant insert (
  company_id,
  year,
  owner_withdrawals_cents,
  profit_distributions_cents,
  has_formal_accounting,
  questionnaire_answers,
  document_checklist,
  dasn_checklist,
  notes
) on public.irpf_year_records to authenticated;
grant update (
  company_id,
  year,
  owner_withdrawals_cents,
  profit_distributions_cents,
  has_formal_accounting,
  questionnaire_answers,
  document_checklist,
  dasn_checklist,
  notes
) on public.irpf_year_records to authenticated;

-- ============================================================================
-- 3. BUG-001 + DEFECT-05 + DEFECT-06 + DEFECT-07 — IDEMPOTÊNCIA, RECONCILIAÇÃO E ESTOQUE ATÔMICO
-- ============================================================================

-- 3.1 Torna p_idempotency_key obrigatória em TODAS as 9 operações críticas
-- (incluindo `delete_transaction`), preservando pg_advisory_xact_lock + SHA-256.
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
  v_requires_key boolean := p_operation in (
    'complete_company_onboarding',
    'update_opening_balance',
    'create_transaction',
    'create_recurring_transactions',
    'update_transaction',
    'record_settlement',
    'reverse_settlement',
    'cancel_transaction',
    'delete_transaction'
  );
begin
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then
    if v_requires_key then
      raise exception 'Chave de idempotência obrigatória para a operação "%".', p_operation
        using errcode = '22023';
    end if;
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

revoke all on function public._idempotency_lookup(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public._idempotency_lookup(uuid, text, text, text) to service_role;

-- 3.2 Reconciliação segura de estado de chave de idempotência no servidor (DEFECT-07)
-- Permite que o frontend confirme se uma operação com resposta perdida (timeout/queda)
-- já foi concluída no banco, estritamente isolada ao próprio usuário autenticado ativo.
create or replace function public.rpc_check_idempotency_status(
  p_operation text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_op text := btrim(coalesce(p_operation, ''));
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_row public.idempotency_requests%rowtype;
begin
  if not public.is_active_authenticated_user() then
    raise exception 'Acesso restrito a usuários autenticados ativos.'
      using errcode = '42501';
  end if;

  if length(v_op) < 3 or length(v_op) > 80 or length(v_key) < 8 or length(v_key) > 160 then
    raise exception 'Parâmetros de consulta de idempotência inválidos.'
      using errcode = '22023';
  end if;

  select *
    into v_row
  from public.idempotency_requests ir
  where ir.actor_user_id = v_uid
    and ir.operation = v_op
    and ir.idempotency_key = v_key;

  if not found then
    return jsonb_build_object(
      'found', false,
      'status', 'not_found'
    );
  end if;

  return jsonb_build_object(
    'found', true,
    'status', 'completed',
    'operation', v_row.operation,
    'company_id', v_row.company_id,
    'created_at', v_row.created_at,
    'response_payload', v_row.response_payload
  );
end;
$$;

revoke all on function public.rpc_check_idempotency_status(text, text) from public, anon, authenticated;
grant execute on function public.rpc_check_idempotency_status(text, text) to authenticated, service_role;

-- 3.3 Helper interno de transição atômica do ciclo de vida de estoque (DEFECT-06)
-- Regras:
--   - Aplica-se exclusivamente a itens `type = 'produto' AND track_stock = true`.
--   - Serviços e produtos sem controle de estoque permanecem intactos.
--   - Bloqueia vendas/acréscimos com estoque insuficiente (errcode 22023; SEM clamp silencioso para 0).
--   - Adquire locks `FOR UPDATE` em `public.catalog_items` em ordem determinística (`id ASC`)
--     para prevenir deadlocks em trocas simultâneas de produto.
--   - Chamado ANTES de mutar `public.transactions` (hierarquia canônica de locks).
create or replace function public._apply_atomic_stock_transition(
  p_company_id uuid,
  p_old_type text,
  p_old_status text,
  p_old_item_id uuid,
  p_old_qty numeric,
  p_new_type text,
  p_new_status text,
  p_new_item_id uuid,
  p_new_qty numeric
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_consumes boolean := (
    p_old_type = 'receita'
    and coalesce(p_old_status, '') <> 'cancelado'
    and p_old_item_id is not null
  );
  v_new_consumes boolean := (
    p_new_type = 'receita'
    and coalesce(p_new_status, '') <> 'cancelado'
    and p_new_item_id is not null
  );
  v_old_qty numeric := 0;
  v_new_qty numeric := 0;
  v_delta numeric := 0;
  v_old_item public.catalog_items%rowtype;
  v_new_item public.catalog_items%rowtype;
  v_available numeric := 0;
  v_changed boolean := false;
begin
  if not v_old_consumes and not v_new_consumes then
    return false;
  end if;

  if v_old_consumes then
    v_old_qty := case when p_old_qty is not null and p_old_qty > 0 then p_old_qty else 1 end;
  end if;

  if v_new_consumes then
    if p_new_qty is not null and p_new_qty <= 0 then
      raise exception 'A quantidade informada deve ser maior que zero.'
        using errcode = '22023';
    end if;
    v_new_qty := case when p_new_qty is not null and p_new_qty > 0 then p_new_qty else 1 end;
  end if;

  -- Caso 1: Mesmo item de catálogo antes e depois (ajuste líquido de quantidade)
  if v_old_consumes and v_new_consumes and p_old_item_id = p_new_item_id then
    v_delta := v_new_qty - v_old_qty;
    if v_delta = 0 then
      return false;
    end if;

    select * into v_new_item
    from public.catalog_items ci
    where ci.company_id = p_company_id
      and ci.id = p_new_item_id
    for update;

    if not found or v_new_item.type <> 'produto' or v_new_item.track_stock <> true then
      return false;
    end if;

    v_available := coalesce(v_new_item.stock_quantity, 0);
    if v_delta > 0 and v_available < v_delta then
      raise exception 'Estoque insuficiente para o produto "%" (disponível: %, adicional solicitado: %).',
        v_new_item.name, v_available, v_delta
        using errcode = '22023';
    end if;

    update public.catalog_items
       set stock_quantity = v_available - v_delta,
           updated_at = pg_catalog.now()
     where company_id = p_company_id
       and id = p_new_item_id;

    return true;
  end if;

  -- Caso 2: Troca de produto, criação, cancelamento, exclusão ou mudança de tipo receita <-> despesa
  -- Locks sempre em ordem determinística por id::text ASC
  if v_old_consumes and v_new_consumes then
    if p_old_item_id::text < p_new_item_id::text then
      select * into v_old_item
      from public.catalog_items ci
      where ci.company_id = p_company_id
        and ci.id = p_old_item_id
      for update;

      select * into v_new_item
      from public.catalog_items ci
      where ci.company_id = p_company_id
        and ci.id = p_new_item_id
      for update;
    else
      select * into v_new_item
      from public.catalog_items ci
      where ci.company_id = p_company_id
        and ci.id = p_new_item_id
      for update;

      select * into v_old_item
      from public.catalog_items ci
      where ci.company_id = p_company_id
        and ci.id = p_old_item_id
      for update;
    end if;
  elsif v_old_consumes then
    select * into v_old_item
    from public.catalog_items ci
    where ci.company_id = p_company_id
      and ci.id = p_old_item_id
    for update;
  elsif v_new_consumes then
    select * into v_new_item
    from public.catalog_items ci
    where ci.company_id = p_company_id
      and ci.id = p_new_item_id
    for update;
  end if;

  -- Validação prévia do estoque do novo produto antes de qualquer mutação
  if v_new_consumes
     and v_new_item.id is not null
     and v_new_item.type = 'produto'
     and v_new_item.track_stock = true then
    v_available := coalesce(v_new_item.stock_quantity, 0);
    if v_available < v_new_qty then
      raise exception 'Estoque insuficiente para o produto "%" (disponível: %, solicitado: %).',
        v_new_item.name, v_available, v_new_qty
        using errcode = '22023';
    end if;
  end if;

  -- Restaura estoque do produto anterior (cancelamento, exclusão, desvinculação, troca ou mudança para despesa)
  if v_old_consumes
     and v_old_item.id is not null
     and v_old_item.type = 'produto'
     and v_old_item.track_stock = true then
    update public.catalog_items
       set stock_quantity = coalesce(stock_quantity, 0) + v_old_qty,
           updated_at = pg_catalog.now()
     where company_id = p_company_id
       and id = v_old_item.id;
    v_changed := true;
  end if;

  -- Debita estoque do novo produto (criação, vinculação, troca ou mudança para receita)
  if v_new_consumes
     and v_new_item.id is not null
     and v_new_item.type = 'produto'
     and v_new_item.track_stock = true then
    update public.catalog_items
       set stock_quantity = coalesce(stock_quantity, 0) - v_new_qty,
           updated_at = pg_catalog.now()
     where company_id = p_company_id
       and id = v_new_item.id;
    v_changed := true;
  end if;

  return v_changed;
end;
$$;

revoke all on function public._apply_atomic_stock_transition(uuid, text, text, uuid, numeric, text, text, uuid, numeric) from public, anon, authenticated;
grant execute on function public._apply_atomic_stock_transition(uuid, text, text, uuid, numeric, text, text, uuid, numeric) to service_role;

-- 3.4 Atualiza `rpc_create_transaction` mantendo exatamente a assinatura da 001:
--   - DEFECT-05: 100% dos parâmetros persistidos no SHA-256 (incluindo catalog_item_name,
--                customer_name e initial_settlement_notes).
--   - DEFECT-06: baixa atômica de estoque ANTES do INSERT via `_apply_atomic_stock_transition`,
--                rejeitando estoque insuficiente (errcode 22023) sem clamp silencioso.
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
  v_supplier_name text := nullif(btrim(coalesce(p_supplier_name, '')), '');
  v_catalog_item_name text := nullif(btrim(coalesce(p_catalog_item_name, '')), '');
  v_customer_name text := nullif(btrim(coalesce(p_customer_name, '')), '');
  v_init_cents bigint := coalesce(p_initial_settlement_cents, 0);
  v_init_date date := coalesce(p_initial_settlement_date, p_competence_date, current_date);
  v_init_pm text := coalesce(nullif(btrim(p_initial_payment_method), ''), v_pm);
  v_init_notes text := coalesce(p_initial_settlement_notes, '');
  v_initial_status text;
  v_payload jsonb;
  v_hash text;
  v_cached jsonb;
  v_tx public.transactions%rowtype;
  v_stock_decremented boolean := false;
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

  if p_quantity is not null and p_quantity <= 0 then
    raise exception 'A quantidade informada deve ser maior que zero.' using errcode = '22023';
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

  -- DEFECT-05: 100% dos parâmetros persistidos incluídos no hash SHA-256 de idempotência
  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'type', p_type,
    'description', v_desc,
    'category', v_cat,
    'amount_cents', p_amount_cents,
    'competence_date', p_competence_date,
    'due_date', p_due_date,
    'payment_method', v_pm,
    'supplier_name', v_supplier_name,
    'catalog_item_id', p_catalog_item_id,
    'catalog_item_name', v_catalog_item_name,
    'quantity', p_quantity,
    'unit_price_cents', p_unit_price_cents,
    'discount_cents', p_discount_cents,
    'customer_id', p_customer_id,
    'customer_name', v_customer_name,
    'activity_bucket', p_activity_bucket,
    'is_internal_transfer', coalesce(p_is_internal_transfer, false),
    'notes', coalesce(p_notes, ''),
    'initial_settlement_cents', v_init_cents,
    'initial_settlement_date', case when v_init_cents > 0 then v_init_date else null end,
    'initial_payment_method', case when v_init_cents > 0 then v_init_pm else null end,
    'initial_settlement_notes', case when v_init_cents > 0 then v_init_notes else '' end
  );
  v_hash := public._payload_sha256(v_payload);

  -- Exige p_idempotency_key obrigatória e serializa concorrência via pg_advisory_xact_lock
  v_cached := public._idempotency_lookup(v_uid, 'create_transaction', p_idempotency_key, v_hash);
  if v_cached is not null then
    return v_cached;
  end if;

  v_initial_status := case when p_due_date < current_date then 'atrasado' else 'pendente' end;

  -- DEFECT-06: baixa atômica de estoque ANTES do INSERT (ordem canônica de locks; falha cedo se estoque insuficiente)
  v_stock_decremented := public._apply_atomic_stock_transition(
    p_company_id,
    null,
    null,
    null,
    null,
    p_type,
    v_initial_status,
    p_catalog_item_id,
    p_quantity
  );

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
    v_supplier_name,
    p_catalog_item_id,
    v_catalog_item_name,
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
    v_customer_name,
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
      v_init_notes,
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
      'status', v_tx.status,
      'stock_decremented', v_stock_decremented
    )
  );

  v_response := public._build_transaction_response(p_company_id, v_tx.id)
    || jsonb_build_object(
      'stock_adjusted_atomically', true,
      'stock_decremented', v_stock_decremented
    );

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

revoke all on function public.rpc_create_transaction(uuid, text, text, text, bigint, date, date, text, text, uuid, text, numeric, bigint, bigint, uuid, text, text, boolean, text, bigint, date, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_create_transaction(uuid, text, text, text, bigint, date, date, text, text, uuid, text, numeric, bigint, bigint, uuid, text, text, boolean, text, bigint, date, text, text, text) to authenticated, service_role;

-- 3.5 Atualiza `rpc_update_transaction` mantendo exatamente a assinatura da 001,
-- incorporando conciliação atômica de estoque (alteração de quantidade, troca de produto,
-- desvinculação e mudança de tipo receita <-> despesa) via `_apply_atomic_stock_transition`.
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
  v_new_quantity numeric;
  v_new_activity_bucket text;
  v_stock_adjusted boolean := false;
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
  v_new_quantity := case
    when p_patch ? 'quantity' then nullif(p_patch ->> 'quantity', '')::numeric
    else v_tx.quantity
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

  if v_new_quantity is not null and v_new_quantity <= 0 then
    raise exception 'A quantidade informada deve ser maior que zero.' using errcode = '22023';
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

  -- DEFECT-06: ajusta delta/troca/tipo de estoque atomicamente ANTES de atualizar transactions
  v_stock_adjusted := public._apply_atomic_stock_transition(
    p_company_id,
    v_tx.type,
    v_tx.status,
    v_tx.catalog_item_id,
    v_tx.quantity,
    v_new_type,
    v_tx.status,
    v_new_catalog_id,
    v_new_quantity
  );

  update public.transactions
     set type = v_new_type,
         description = v_new_desc,
         category = v_new_cat,
         supplier_name = case when p_patch ? 'supplier_name' then nullif(btrim(coalesce(p_patch ->> 'supplier_name', '')), '') else supplier_name end,
         catalog_item_id = v_new_catalog_id,
         catalog_item_name = case when p_patch ? 'catalog_item_name' then nullif(btrim(coalesce(p_patch ->> 'catalog_item_name', '')), '') else catalog_item_name end,
         quantity = v_new_quantity,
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
      'stock_adjusted', v_stock_adjusted,
      'updated_fields', (select pg_catalog.jsonb_agg(k) from pg_catalog.jsonb_object_keys(p_patch) as k)
    )
  );

  v_response := public._build_transaction_response(p_company_id, p_transaction_id)
    || jsonb_build_object(
      'stock_adjusted_atomically', true,
      'stock_adjusted', v_stock_adjusted
    );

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

revoke all on function public.rpc_update_transaction(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.rpc_update_transaction(uuid, uuid, jsonb, text) to authenticated, service_role;

-- 3.6 Atualiza `rpc_cancel_transaction` mantendo exatamente a assinatura da 001,
-- devolvendo atomicamente o estoque de produtos controlados (sem duplicar em replay ou recancelamento).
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
  v_stock_restored boolean := false;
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

  -- DEFECT-06: devolve estoque atomicamente na transição ativo -> cancelado (1x apenas)
  v_stock_restored := public._apply_atomic_stock_transition(
    p_company_id,
    v_tx.type,
    v_tx.status,
    v_tx.catalog_item_id,
    v_tx.quantity,
    v_tx.type,
    'cancelado',
    v_tx.catalog_item_id,
    v_tx.quantity
  );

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
    jsonb_build_object(
      'reason', v_reason,
      'stock_restored', v_stock_restored
    )
  );

  v_response := public._build_transaction_response(p_company_id, p_transaction_id)
    || jsonb_build_object(
      'stock_adjusted_atomically', true,
      'stock_restored', v_stock_restored
    );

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

revoke all on function public.rpc_cancel_transaction(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.rpc_cancel_transaction(uuid, uuid, text, text) to authenticated, service_role;

-- 3.7 Torna `rpc_delete_transaction` estritamente idempotente com p_idempotency_key obrigatório
-- (sem `default null`; exige deploy prévio do frontend QA 2.0.3 na Fase A) e devolve estoque
-- atomicamente quando o lançamento ativo consumia produto com `track_stock = true`.
drop function if exists public.rpc_delete_transaction(uuid, uuid);
drop function if exists public.rpc_delete_transaction(uuid, uuid, text);

create or replace function public.rpc_delete_transaction(
  p_company_id uuid,
  p_transaction_id uuid,
  p_idempotency_key text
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
  v_tx public.transactions%rowtype;
  v_settlement_count integer;
  v_stock_restored boolean := false;
  v_response jsonb;
begin
  if not public.user_can_write_company(p_company_id) then
    raise exception 'Permissão insuficiente para excluir lançamentos nesta empresa.'
      using errcode = '42501';
  end if;

  v_payload := jsonb_build_object(
    'company_id', p_company_id,
    'transaction_id', p_transaction_id
  );
  v_hash := public._payload_sha256(v_payload);

  v_cached := public._idempotency_lookup(v_uid, 'delete_transaction', p_idempotency_key, v_hash);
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

  -- DEFECT-06: devolve estoque atomicamente ANTES da exclusão (nunca executada em replay)
  v_stock_restored := public._apply_atomic_stock_transition(
    p_company_id,
    v_tx.type,
    v_tx.status,
    v_tx.catalog_item_id,
    v_tx.quantity,
    null,
    null,
    null,
    null
  );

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
      'amount_cents', v_tx.amount_cents,
      'stock_restored', v_stock_restored
    )
  );

  v_response := jsonb_build_object(
    'deleted', true,
    'transaction_id', p_transaction_id,
    'stock_adjusted_atomically', true,
    'stock_restored', v_stock_restored
  );

  perform public._idempotency_record(
    v_uid,
    'delete_transaction',
    p_idempotency_key,
    p_company_id,
    v_hash,
    v_response
  );

  return v_response;
end;
$$;

revoke all on function public.rpc_delete_transaction(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.rpc_delete_transaction(uuid, uuid, text) to authenticated, service_role;

-- Revogação explícita das novas funções internas e de trigger para anon/authenticated
revoke all on function public.guard_customer_protected_columns() from public, anon, authenticated;
revoke all on function public._recalculate_customer_total_billed(uuid, uuid) from public, anon, authenticated;
revoke all on function public.trg_sync_customer_total_billed() from public, anon, authenticated;
revoke all on function public.handle_auth_user_email_updated() from public, anon, authenticated;
revoke all on function public.guard_tenant_row_identity() from public, anon, authenticated;
revoke all on function public.guard_company_fiscal_ref_identity() from public, anon, authenticated;
revoke all on function public.guard_irpf_record_identity() from public, anon, authenticated;

commit;

-- Recarrega imediatamente o cache de schema do PostgREST após o commit
notify pgrst, 'reload schema';

-- ============================================================================
-- NEO MEI (NeoDigital) — Script Completo e Não Destrutivo de Rollback da 002
-- Arquivo: supabase/rollbacks/002_rollback.sql
--
-- Nota Supabase CLI (QA 2.0.4):
--   Mantido propositalmente FORA de `supabase/migrations/` para garantir que
--   `supabase db push` / `supabase migration up` NUNCA execute este rollback
--   automaticamente como uma migração normal.
--
-- Objetivo (DEFECT-08):
--   Reverter integralmente os objetos introduzidos ou alterados por
--   `supabase/migrations/002_qa2_phase1_security_integrity.sql`, restaurando
--   o contrato exato da migração `001_neo_mei_initial_schema.sql` SEM remover
--   nem corromper nenhum dado financeiro, cadastro de cliente, item de catálogo,
--   lançamento, baixa ou registro de auditoria.
--
-- Política de Segurança e Preservação de Dados:
--   - NÃO executa `DROP TABLE` em nenhuma tabela (inclusive `public.platform_settings`
--     permanece preservada com RLS ativo e somente leitura, evitando perda de
--     configurações institucionais caso a 002 seja reaplicada posteriormente).
--   - Remove todos os 8 triggers novos e todas as funções novas da 002 para não
--     deixar objetos órfãos no schema `public` ou em `auth.users`.
--   - Restaura exatamente as funções modificadas da 001 (`_idempotency_lookup`,
--     `guard_company_protected_columns`, `guard_user_profile_protected_columns`,
--     `rpc_create_transaction`, `rpc_update_transaction`, `rpc_cancel_transaction`
--     e `rpc_delete_transaction(uuid, uuid)`).
--   - Restaura o `DEFAULT` de `public.companies.preferences` e os `GRANT`s de
--     tabela da 001 para a role `authenticated`.
--   - Executa inteiramente dentro de `BEGIN ... COMMIT` e recarrega o cache do
--     PostgREST (`notify pgrst, 'reload schema';`).
--
-- Atenção operacional (ordem de reversão):
--   1. Execute este script no SQL Editor ANTES de reverter o frontend no
--      Cloudflare Pages para a versão anterior (`a88fa54`).
--   2. Chaves institucionais previamente higienizadas em `companies.preferences`
--      pela 002 não são reinseridas automaticamente em linhas antigas (novas
--      empresas voltam a usar o default da 001).
--   3. Teste sempre este rollback no projeto de staging (`neo-mei-staging`)
--      antes de qualquer janela de implantação em produção.
-- ============================================================================

begin;

-- ============================================================================
-- 1. REMOÇÃO DOS 8 TRIGGERS INTRODUZIDOS NA MIGRAÇÃO 002
-- ============================================================================

drop trigger if exists trg_customers_guard_protected on public.customers;
drop trigger if exists trg_transactions_sync_customer_billed on public.transactions;
drop trigger if exists on_auth_user_updated_neo_mei on auth.users;
drop trigger if exists trg_catalog_items_guard_identity on public.catalog_items;
drop trigger if exists trg_pricing_simulations_guard_identity on public.pricing_simulations;
drop trigger if exists trg_fiscal_obligations_guard_identity on public.fiscal_obligations;
drop trigger if exists trg_company_fiscal_refs_guard_identity on public.company_fiscal_references_by_year;
drop trigger if exists trg_irpf_year_records_guard_identity on public.irpf_year_records;

-- ============================================================================
-- 2. REMOÇÃO DAS FUNÇÕES NOVAS INTRODUZIDAS NA MIGRAÇÃO 002
-- ============================================================================

drop function if exists public.rpc_master_update_platform_support_settings(text, text, text, text, text);
drop function if exists public.rpc_master_update_company_status(uuid, text, text);
drop function if exists public.rpc_check_idempotency_status(text, text);
drop function if exists public._apply_atomic_stock_transition(uuid, text, text, uuid, numeric, text, text, uuid, numeric);
drop function if exists public.guard_customer_protected_columns();
drop function if exists public._recalculate_customer_total_billed(uuid, uuid);
drop function if exists public.trg_sync_customer_total_billed();
drop function if exists public.handle_auth_user_email_updated();
drop function if exists public.guard_tenant_row_identity();
drop function if exists public.guard_company_fiscal_ref_identity();
drop function if exists public.guard_irpf_record_identity();
drop function if exists public.rpc_delete_transaction(uuid, uuid, text);

-- ============================================================================
-- 3. RESTAURAÇÃO DO DEFAULT E DAS FUNÇÕES DE GUARDA DA MIGRAÇÃO 001
-- ============================================================================

alter table public.companies
  alter column preferences set default jsonb_build_object(
    'defaultPeriod', 'current_month',
    'welcomeNoticeDismissed', false,
    'supportChannelLabel', 'Suporte NEO MEI',
    'supportChannelContact', 'neomeioficial@gmail.com'
  );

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

-- ============================================================================
-- 4. RESTAURAÇÃO EXATA DAS FUNÇÕES DE IDEMPOTÊNCIA E RPCs DA MIGRAÇÃO 001
-- ============================================================================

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

revoke all on function public._idempotency_lookup(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public._idempotency_lookup(uuid, text, text, text) to service_role;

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

-- ============================================================================
-- 5. RESTAURAÇÃO DOS PRIVILÉGIOS DA MIGRAÇÃO 001 PARA `authenticated` E `service_role`
-- ============================================================================

grant select, update on public.user_profiles to authenticated;
grant select, update on public.companies to authenticated;
grant select, insert, update on public.company_fiscal_references_by_year to authenticated;
grant select, insert, update, delete on public.customers to authenticated;
grant select, insert, update, delete on public.catalog_items to authenticated;
grant select, insert, delete on public.pricing_simulations to authenticated;
grant select, insert, update, delete on public.fiscal_obligations to authenticated;
grant select, insert, update on public.irpf_year_records to authenticated;

revoke all on function public.rpc_create_transaction(uuid, text, text, text, bigint, date, date, text, text, uuid, text, numeric, bigint, bigint, uuid, text, text, boolean, text, bigint, date, text, text, text) from public, anon, authenticated;
grant execute on function public.rpc_create_transaction(uuid, text, text, text, bigint, date, date, text, text, uuid, text, numeric, bigint, bigint, uuid, text, text, boolean, text, bigint, date, text, text, text) to authenticated, service_role;

revoke all on function public.rpc_update_transaction(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.rpc_update_transaction(uuid, uuid, jsonb, text) to authenticated, service_role;

revoke all on function public.rpc_cancel_transaction(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.rpc_cancel_transaction(uuid, uuid, text, text) to authenticated, service_role;

revoke all on function public.rpc_delete_transaction(uuid, uuid) from public, anon, authenticated;
grant execute on function public.rpc_delete_transaction(uuid, uuid) to authenticated, service_role;

commit;

-- Recarrega imediatamente o cache de schema do PostgREST após o rollback
notify pgrst, 'reload schema';

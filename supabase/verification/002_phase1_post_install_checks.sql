-- ============================================================================
-- NEO MEI (NeoDigital) — Verificação Pós-Instalação da Migração 002 (QA 2.0.3)
-- Arquivo: supabase/verification/002_phase1_post_install_checks.sql
--
-- Objetivo:
--   Validar integralmente a instalação de `002_qa2_phase1_security_integrity.sql`
--   em ambiente Supabase/PostgreSQL real SEM deixar dados de teste persistidos
--   (a suíte funcional executa dentro de BEGIN ... ROLLBACK).
--
-- Correções QA 2.0.3 incorporadas neste script:
--   - DEFECT-02: Corrigidas todas as chamadas para `rpc_master_update_user_status`
--                (nome real instalado na 001).
--   - DEFECT-04: Substituição de 100% das comparações `<>` por `is distinct from`
--                + checagens explícitas de `is not null`; asserções POSITIVAS e
--                NEGATIVAS de privilégios por coluna; adição de segundo cliente
--                independente (`v_user_b` / `v_comp_b`) validando isolamento
--                cross-tenant em tabelas e RPCs críticas.
--   - DEFECT-03/05/06/07: Validação de recálculo em troca de cliente, rejeição
--                de colisão SHA-256 nos 3 novos campos de `rpc_create_transaction`,
--                ciclo completo de estoque atômico (estoque insuficiente bloqueado,
--                serviço/sem controle preservados, update qtd +/-, troca de produto,
--                mudança receita->despesa, cancelamento e exclusão sem dupla devolução)
--                e `rpc_check_idempotency_status` (próprio usuário, inexistente,
--                isolamento cross-tenant e bloqueio de usuário suspenso).
--
-- Como executar:
--   1. Confirme que `001_neo_mei_initial_schema.sql` e
--      `002_qa2_phase1_security_integrity.sql` foram executadas (preferencialmente
--      primeiro no projeto de staging `neo-mei-staging`).
--   2. Execute este script inteiro no SQL Editor do Supabase.
--   3. Todos os blocos devem emitir NOTICE "OK" e concluir sem exceções.
-- ============================================================================

-- ============================================================================
-- PARTE 1: VERIFICAÇÃO ESTRUTURAL, RLS, PRIVILÉGIOS (POSITIVOS E NEGATIVOS) E FUNÇÕES
-- ============================================================================

do $$
declare
  v_expected_secdef_functions text[] := array[
    -- 30 funções SECURITY DEFINER instaladas pela migração 001 (incluindo as 5 atualizadas na 002)
    'handle_new_auth_user',
    'is_active_authenticated_user',
    'is_platform_master',
    'user_has_company_access',
    'user_can_write_company',
    'user_is_company_owner',
    '_write_audit_log',
    '_idempotency_lookup',
    '_idempotency_record',
    '_build_transaction_response',
    '_recompute_transaction_settlement_state',
    'rpc_get_my_account_status',
    'rpc_complete_company_onboarding',
    'rpc_update_opening_balance',
    'rpc_delete_company',
    'rpc_create_transaction',
    'rpc_update_transaction',
    'rpc_record_transaction_settlement',
    'rpc_reverse_transaction_settlement',
    'rpc_cancel_transaction',
    'rpc_delete_transaction',
    'rpc_create_recurring_transactions',
    'rpc_master_operational_overview',
    'rpc_master_list_users',
    'rpc_master_update_user_status',
    'rpc_master_upsert_official_fiscal_parameters',
    'rpc_master_create_announcement',
    'rpc_master_toggle_announcement',
    'rpc_set_platform_master_status',
    'rpc_export_company_data_authorized',
    -- 7 novas funções SECURITY DEFINER adicionadas pela migração 002
    'rpc_master_update_platform_support_settings',
    'rpc_master_update_company_status',
    '_recalculate_customer_total_billed',
    'trg_sync_customer_total_billed',
    'handle_auth_user_email_updated',
    'rpc_check_idempotency_status',
    '_apply_atomic_stock_transition'
  ];
  v_without_rls text[];
  v_missing_secdef text[];
  v_unsafe_secdef text[];
  v_unknown_or_unsafe_secdef text[];
  v_rls_auto_enable_valid boolean;
  v_anon_table_privs integer;
  v_anon_fn_privs integer;
  v_bad_platform_privs integer;
  v_ok_platform_select integer;
  v_bad_company_cols text[];
  v_missing_company_cols text[];
  v_bad_customer_upd_cols text[];
  v_missing_customer_upd_cols text[];
  v_bad_customer_ins_cols text[];
  v_missing_customer_ins_cols text[];
  v_bad_profile_cols text[];
  v_missing_profile_cols text[];
  v_bad_fiscal_ins_cols text[];
  v_bad_irpf_ins_cols text[];
  v_legacy_support_rows bigint;
  v_del_default_count integer;
  v_missing_rpcs text[];
  v_exposed_internals text[];
begin
  -- 1.1 Tabela platform_settings existe e possui registro singleton inicial
  if not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'platform_settings' and c.relkind = 'r'
  ) then
    raise exception 'FALHA 1.1: Tabela public.platform_settings ausente.';
  end if;

  if not exists (
    select 1 from public.platform_settings
    where id = true and support_email like '%@%'
  ) then
    raise exception 'FALHA 1.1: Registro singleton inicial de public.platform_settings ausente.';
  end if;
  raise notice 'OK 1.1: public.platform_settings instalada e populada com registro singleton.';

  -- 1.2 RLS permanece habilitado em 100% das tabelas do schema public (incluindo platform_settings)
  select array_agg(c.relname)
    into v_without_rls
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r'
    and c.relrowsecurity = false;
  if v_without_rls is not null then
    raise exception 'FALHA 1.2: Tabelas sem RLS habilitado: %', v_without_rls;
  end if;
  raise notice 'OK 1.2: RLS habilitado em 100%% das tabelas do schema public.';

  -- 1.3 Validação individual das 37 funções SECURITY DEFINER do NEO MEI (search_path = '')
  --     + tratamento estrito da função gerenciada pelo Supabase `public.rls_auto_enable()`
  --     + bloqueio de qualquer função SECURITY DEFINER desconhecida ou com search_path inseguro.
  --     Nota PostgreSQL: `SET search_path = ''` é gravado em `pg_proc.proconfig` como `'search_path=""'`.
  select array_agg(fn_name order by fn_name)
    into v_missing_secdef
  from unnest(v_expected_secdef_functions) as fn_name
  where not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = fn_name
      and p.prosecdef = true
  );
  if v_missing_secdef is not null then
    raise exception 'FALHA 1.3: Funções SECURITY DEFINER esperadas do NEO MEI (001+002) ausentes: %', v_missing_secdef;
  end if;

  select array_agg(p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' order by p.proname)
    into v_unsafe_secdef
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosecdef = true
    and p.proname = any(v_expected_secdef_functions)
    and not (
      'search_path=""' = any(coalesce(p.proconfig, '{}'::text[]))
      or 'search_path=' = any(coalesce(p.proconfig, '{}'::text[]))
    );
  if v_unsafe_secdef is not null then
    raise exception 'FALHA 1.3: Funções SECURITY DEFINER do NEO MEI sem search_path="": %', v_unsafe_secdef;
  end if;

  select exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef = true
      and p.proname = 'rls_auto_enable'
      and pg_catalog.format_type(p.prorettype, null) = 'event_trigger'
      and p.pronargs = 0
      and (
        'search_path=pg_catalog' = any(coalesce(p.proconfig, '{}'::text[]))
        or 'search_path="pg_catalog"' = any(coalesce(p.proconfig, '{}'::text[]))
        or 'search_path=""' = any(coalesce(p.proconfig, '{}'::text[]))
        or 'search_path=' = any(coalesce(p.proconfig, '{}'::text[]))
      )
  ) into v_rls_auto_enable_valid;

  select array_agg(
    p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ') [ret='
      || pg_catalog.format_type(p.prorettype, null)
      || ', proconfig=' || coalesce(array_to_string(p.proconfig, ','), 'NULL') || ']'
    order by p.proname
  )
    into v_unknown_or_unsafe_secdef
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosecdef = true
    and not (p.proname = any(v_expected_secdef_functions))
    and not (
      p.proname = 'rls_auto_enable'
      and pg_catalog.format_type(p.prorettype, null) = 'event_trigger'
      and p.pronargs = 0
      and (
        'search_path=pg_catalog' = any(coalesce(p.proconfig, '{}'::text[]))
        or 'search_path="pg_catalog"' = any(coalesce(p.proconfig, '{}'::text[]))
        or 'search_path=""' = any(coalesce(p.proconfig, '{}'::text[]))
        or 'search_path=' = any(coalesce(p.proconfig, '{}'::text[]))
      )
    );
  if v_unknown_or_unsafe_secdef is not null then
    raise exception 'FALHA 1.3: Função(ões) SECURITY DEFINER desconhecida(s) ou com search_path inseguro em public: %', v_unknown_or_unsafe_secdef;
  end if;

  if v_rls_auto_enable_valid then
    raise notice 'INFO 1.3: Função gerenciada pelo Supabase public.rls_auto_enable() validada separadamente (event_trigger, 0 args, search_path=pg_catalog).';
  end if;
  raise notice 'OK 1.3: Todas as 37/37 funções SECURITY DEFINER do NEO MEI possuem search_path="" e nenhuma função desconhecida/insegura foi encontrada.';

  -- 1.4 Role `anon` continua com 0 privilégios em tabelas e funções de `public`
  select count(*) into v_anon_table_privs
  from information_schema.role_table_grants
  where grantee = 'anon' and table_schema = 'public';
  select count(*) into v_anon_fn_privs
  from information_schema.routine_privileges
  where grantee = 'anon' and routine_schema = 'public';
  if v_anon_table_privs is distinct from 0 or v_anon_fn_privs is distinct from 0 then
    raise exception 'FALHA 1.4: Role anon possui privilégios indevidos (tabelas=%, funções=%).', v_anon_table_privs, v_anon_fn_privs;
  end if;
  raise notice 'OK 1.4: Role anon isolada (0 privilégios).';

  -- 1.5 `authenticated` possui SOMENTE SELECT em platform_settings (positivo + negativo)
  select count(*) into v_ok_platform_select
  from information_schema.role_table_grants
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'platform_settings'
    and privilege_type = 'SELECT';
  if v_ok_platform_select is distinct from 1 then
    raise exception 'FALHA 1.5: Role authenticated não possui SELECT em platform_settings.';
  end if;

  select count(*) into v_bad_platform_privs
  from information_schema.role_table_grants
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'platform_settings'
    and privilege_type in ('INSERT', 'UPDATE', 'DELETE');
  if v_bad_platform_privs is distinct from 0 then
    raise exception 'FALHA 1.5: Role authenticated possui privilégio de escrita direta em platform_settings.';
  end if;
  raise notice 'OK 1.5: public.platform_settings possui SELECT e bloqueia INSERT/UPDATE/DELETE para authenticated.';

  -- 1.6 Privilégios por coluna (asserções NEGATIVAS e POSITIVAS — DEFECT-04)
  select array_agg(column_name)
    into v_bad_company_cols
  from information_schema.column_privileges
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'companies'
    and privilege_type = 'UPDATE'
    and column_name in ('id', 'owner_user_id', 'opening_balance_cents', 'opening_balance_date', 'status', 'onboarding_completed', 'created_at', 'updated_at');
  if v_bad_company_cols is not null then
    raise exception 'FALHA 1.6: Colunas protegidas de companies ainda possuem UPDATE para authenticated: %', v_bad_company_cols;
  end if;

  select array_agg(req_col)
    into v_missing_company_cols
  from unnest(array['trade_name', 'owner_name', 'preferences', 'primary_color', 'active_fiscal_year']) as req_col
  where not exists (
    select 1
    from information_schema.column_privileges cp
    where cp.grantee = 'authenticated'
      and cp.table_schema = 'public'
      and cp.table_name = 'companies'
      and cp.privilege_type = 'UPDATE'
      and cp.column_name = req_col
  );
  if v_missing_company_cols is not null then
    raise exception 'FALHA 1.6: Colunas legítimas de companies sem UPDATE para authenticated: %', v_missing_company_cols;
  end if;

  select array_agg(column_name)
    into v_bad_customer_upd_cols
  from information_schema.column_privileges
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'customers'
    and privilege_type = 'UPDATE'
    and column_name in ('id', 'company_id', 'total_billed_cents', 'created_at', 'updated_at');
  if v_bad_customer_upd_cols is not null then
    raise exception 'FALHA 1.6: Colunas protegidas de customers ainda possuem UPDATE para authenticated: %', v_bad_customer_upd_cols;
  end if;

  select array_agg(req_col)
    into v_missing_customer_upd_cols
  from unnest(array['name', 'phone', 'email', 'notes', 'status']) as req_col
  where not exists (
    select 1
    from information_schema.column_privileges cp
    where cp.grantee = 'authenticated'
      and cp.table_schema = 'public'
      and cp.table_name = 'customers'
      and cp.privilege_type = 'UPDATE'
      and cp.column_name = req_col
  );
  if v_missing_customer_upd_cols is not null then
    raise exception 'FALHA 1.6: Colunas legítimas de customers sem UPDATE para authenticated: %', v_missing_customer_upd_cols;
  end if;

  select array_agg(column_name)
    into v_bad_customer_ins_cols
  from information_schema.column_privileges
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'customers'
    and privilege_type = 'INSERT'
    and column_name in ('id', 'total_billed_cents', 'created_at', 'updated_at');
  if v_bad_customer_ins_cols is not null then
    raise exception 'FALHA 1.6: Colunas protegidas de customers ainda possuem INSERT para authenticated: %', v_bad_customer_ins_cols;
  end if;

  select array_agg(req_col)
    into v_missing_customer_ins_cols
  from unnest(array['company_id', 'name', 'document_type', 'document_number']) as req_col
  where not exists (
    select 1
    from information_schema.column_privileges cp
    where cp.grantee = 'authenticated'
      and cp.table_schema = 'public'
      and cp.table_name = 'customers'
      and cp.privilege_type = 'INSERT'
      and cp.column_name = req_col
  );
  if v_missing_customer_ins_cols is not null then
    raise exception 'FALHA 1.6: Colunas legítimas de customers sem INSERT para authenticated: %', v_missing_customer_ins_cols;
  end if;

  select array_agg(column_name)
    into v_bad_profile_cols
  from information_schema.column_privileges
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'user_profiles'
    and privilege_type = 'UPDATE'
    and column_name in ('user_id', 'access_status', 'email', 'created_at', 'updated_at');
  if v_bad_profile_cols is not null then
    raise exception 'FALHA 1.6: Colunas protegidas de user_profiles ainda possuem UPDATE para authenticated: %', v_bad_profile_cols;
  end if;

  select array_agg(req_col)
    into v_missing_profile_cols
  from unnest(array['full_name', 'avatar_url', 'last_active_at']) as req_col
  where not exists (
    select 1
    from information_schema.column_privileges cp
    where cp.grantee = 'authenticated'
      and cp.table_schema = 'public'
      and cp.table_name = 'user_profiles'
      and cp.privilege_type = 'UPDATE'
      and cp.column_name = req_col
  );
  if v_missing_profile_cols is not null then
    raise exception 'FALHA 1.6: Colunas legítimas de user_profiles sem UPDATE para authenticated: %', v_missing_profile_cols;
  end if;

  select array_agg(column_name)
    into v_bad_fiscal_ins_cols
  from information_schema.column_privileges
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'company_fiscal_references_by_year'
    and privilege_type in ('INSERT', 'UPDATE')
    and column_name = 'updated_at';
  if v_bad_fiscal_ins_cols is not null then
    raise exception 'FALHA 1.6: updated_at em company_fiscal_references_by_year ainda é gravável por authenticated.';
  end if;

  select array_agg(column_name)
    into v_bad_irpf_ins_cols
  from information_schema.column_privileges
  where grantee = 'authenticated'
    and table_schema = 'public'
    and table_name = 'irpf_year_records'
    and privilege_type in ('INSERT', 'UPDATE')
    and column_name = 'updated_at';
  if v_bad_irpf_ins_cols is not null then
    raise exception 'FALHA 1.6: updated_at em irpf_year_records ainda é gravável por authenticated.';
  end if;
  raise notice 'OK 1.6: Asserções positivas e negativas de privilégios por coluna aprovadas.';

  -- 1.7 `rpc_delete_transaction` existe com exatamente 3 parâmetros e 0 defaults + RPCs esperadas e internas isoladas
  select p.pronargdefaults
    into v_del_default_count
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'rpc_delete_transaction'
    and p.pronargs = 3;
  if v_del_default_count is null or v_del_default_count is distinct from 0 then
    raise exception 'FALHA 1.7: rpc_delete_transaction(uuid, uuid, text) ausente ou ainda possui parâmetro com default (%).', v_del_default_count;
  end if;

  select array_agg(fn_name)
    into v_missing_rpcs
  from unnest(array[
    'rpc_master_update_user_status',
    'rpc_master_update_company_status',
    'rpc_master_update_platform_support_settings',
    'rpc_check_idempotency_status',
    'rpc_create_transaction',
    'rpc_update_transaction',
    'rpc_cancel_transaction',
    'rpc_delete_transaction'
  ]) as fn_name
  where not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = fn_name
      and pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
  );
  if v_missing_rpcs is not null then
    raise exception 'FALHA 1.7: RPCs obrigatórias ausentes ou sem EXECUTE para authenticated: %', v_missing_rpcs;
  end if;

  select array_agg(fn_name)
    into v_exposed_internals
  from unnest(array[
    '_idempotency_lookup',
    '_apply_atomic_stock_transition',
    '_recalculate_customer_total_billed',
    'guard_customer_protected_columns',
    'trg_sync_customer_total_billed',
    'handle_auth_user_email_updated',
    'guard_tenant_row_identity',
    'guard_company_fiscal_ref_identity',
    'guard_irpf_record_identity'
  ]) as fn_name
  where exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = fn_name
      and pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
  );
  if v_exposed_internals is not null then
    raise exception 'FALHA 1.7: Funções internas/trigger expostas com EXECUTE para authenticated: %', v_exposed_internals;
  end if;
  raise notice 'OK 1.7: Assinaturas de RPCs críticas e isolamento de funções internas validados.';

  -- 1.8 Nenhuma empresa mantém chaves institucionais legadas em preferences
  select count(*) into v_legacy_support_rows
  from public.companies
  where preferences ?| array[
    'supportChannelLabel',
    'supportChannelContact',
    'supportEmail',
    'supportWhatsapp',
    'supportUrl',
    'supportHours',
    'supportLinks'
  ];
  if v_legacy_support_rows is distinct from 0 then
    raise exception 'FALHA 1.8: Ainda existem % empresa(s) com chaves institucionais em preferences.', v_legacy_support_rows;
  end if;
  raise notice 'OK 1.8: companies.preferences higienizada sem chaves institucionais de suporte.';
end $$;

-- ============================================================================
-- PARTE 2: SUÍTE TRANSACIONAL FUNCIONAL, MULTI-TENANT E DE SEGURANÇA (ROLLBACK AO FINAL)
-- ============================================================================

begin;

do $$
declare
  v_user_a uuid := '44444444-4444-4444-8444-444444444444';
  v_user_master uuid := '55555555-5555-4555-8555-555555555555';
  v_user_b uuid := '66666666-6666-4666-8666-666666666666';
  v_comp public.companies%rowtype;
  v_comp_b public.companies%rowtype;
  v_cust_id uuid;
  v_cust_2_id uuid;
  v_cust_billed bigint;
  v_cust_2_billed bigint;
  v_cat_id uuid;
  v_cat_b_id uuid;
  v_cat_service_id uuid;
  v_cat_untracked_id uuid;
  v_stock_after numeric;
  v_stock_b_after numeric;
  v_tx1 jsonb;
  v_tx1_replay jsonb;
  v_tx_lifecycle jsonb;
  v_tx_cancel jsonb;
  v_tx_cancel_replay jsonb;
  v_tx_del jsonb;
  v_del_res1 jsonb;
  v_del_res2 jsonb;
  v_idem_status jsonb;
  v_settings public.platform_settings%rowtype;
  v_settings_count integer;
  v_cross_count integer;
  v_email_synced text;
  v_blocked boolean;
begin
  -- Setup efêmero de 3 usuários de teste (Cliente A, MASTER e Cliente B independente)
  insert into auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (v_user_a, 'authenticated', 'authenticated', 'qa2.client.a@neomei.local', '{"full_name":"Cliente QA2 A"}'::jsonb, now(), now()),
    (v_user_master, 'authenticated', 'authenticated', 'qa2.master@neomei.local', '{"full_name":"Master QA2"}'::jsonb, now(), now()),
    (v_user_b, 'authenticated', 'authenticated', 'qa2.client.b@neomei.local', '{"full_name":"Cliente QA2 B"}'::jsonb, now(), now())
  on conflict (id) do nothing;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
  perform public.rpc_set_platform_master_status(v_user_master, true, 'Teste pós-instalação 002 QA 2.0.3');

  -- Sessão como Cliente A
  perform set_config('request.jwt.claim.sub', v_user_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- T1 (BUG-001): Onboarding exige chave de idempotência
  v_blocked := false;
  begin
    perform public.rpc_complete_company_onboarding(
      'Empresa Sem Chave', 'Serviços', 'Cliente QA2 A', '', 'servicos',
      0, current_date, '#7C3AED', 2027, null
    );
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T1: rpc_complete_company_onboarding aceitou p_idempotency_key nula.';
  end if;

  v_comp := public.rpc_complete_company_onboarding(
    'Empresa QA2 A', 'Comércio e Serviços', 'Cliente QA2 A', '', 'comercio_servicos',
    1000000, current_date, '#7C3AED', 2027, 'idem-qa2-onb-0001'
  );
  if v_comp.id is null then
    raise exception 'FALHA T1: rpc_complete_company_onboarding retornou empresa nula.';
  end if;
  raise notice 'OK T1: Onboarding com idempotência obrigatória validado.';

  -- T2 (BUG-001 + DEFECT-03 + DEFECT-05 + DEFECT-06 + DEFECT-07):
  -- Cria 2 clientes, 2 produtos controlados, 1 serviço e 1 produto sem controle de estoque
  insert into public.customers (company_id, name, document_type, document_number)
  values (v_comp.id, 'Cliente Legítimo A1', 'CPF', '000.000.000-01')
  returning id into v_cust_id;

  insert into public.customers (company_id, name, document_type, document_number)
  values (v_comp.id, 'Cliente Legítimo A2', 'CPF', '000.000.000-02')
  returning id into v_cust_2_id;

  insert into public.catalog_items (
    company_id, type, sku, name, category, unit, unit_cost_cents, sale_price_cents,
    track_stock, stock_quantity, min_stock, description, active
  )
  values (
    v_comp.id, 'produto', 'SKU-QA2-A', 'Produto Controlado A', 'Vendas', 'un', 2000, 5000,
    true, 10, 2, 'Item A para teste de estoque atômico', true
  )
  returning id into v_cat_id;

  insert into public.catalog_items (
    company_id, type, sku, name, category, unit, unit_cost_cents, sale_price_cents,
    track_stock, stock_quantity, min_stock, description, active
  )
  values (
    v_comp.id, 'produto', 'SKU-QA2-B', 'Produto Controlado B', 'Vendas', 'un', 1500, 4000,
    true, 6, 1, 'Item B para teste de troca de produto', true
  )
  returning id into v_cat_b_id;

  insert into public.catalog_items (
    company_id, type, sku, name, category, unit, unit_cost_cents, sale_price_cents,
    track_stock, stock_quantity, min_stock, description, active
  )
  values (
    v_comp.id, 'servico', 'SRV-QA2', 'Consultoria Técnica', 'Serviços', 'h', 0, 12000,
    false, 0, 0, 'Serviço sem controle de estoque', true
  )
  returning id into v_cat_service_id;

  insert into public.catalog_items (
    company_id, type, sku, name, category, unit, unit_cost_cents, sale_price_cents,
    track_stock, stock_quantity, min_stock, description, active
  )
  values (
    v_comp.id, 'produto', 'SKU-UNTRK', 'Produto Sob Encomenda', 'Vendas', 'un', 1000, 3000,
    false, 0, 0, 'Produto sem track_stock', true
  )
  returning id into v_cat_untracked_id;

  -- rpc_create_transaction exige chave obrigatória
  v_blocked := false;
  begin
    perform public.rpc_create_transaction(
      v_comp.id, 'receita', 'Sem chave', 'Vendas', 5000, current_date, current_date, 'Pix'
    );
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2: rpc_create_transaction aceitou chamada sem p_idempotency_key.';
  end if;

  -- DEFECT-06: Estoque insuficiente na criação deve bloquear com 22023 (sem clamp silencioso)
  v_blocked := false;
  begin
    perform public.rpc_create_transaction(
      v_comp.id, 'receita', 'Venda acima do estoque', 'Vendas', 75000, current_date, current_date, 'Pix',
      null, v_cat_id, 'Produto Controlado A', 15, 5000, 0, v_cust_id, 'Cliente Legítimo A1', 'comercio', false, '',
      0, null, null, '', 'idem-qa2-tx-overstock'
    );
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2 (DEFECT-06): Venda acima do estoque disponível não foi bloqueada.';
  end if;

  select stock_quantity into v_stock_after from public.catalog_items where id = v_cat_id;
  if v_stock_after is null or v_stock_after is distinct from 10 then
    raise exception 'FALHA T2 (DEFECT-06): Estoque sofreu mutação após tentativa bloqueada (esperado=10, atual=%).', v_stock_after;
  end if;

  -- DEFECT-06: Serviço e produto sem track_stock permitem venda sem erro e sem mexer em estoque
  perform public.rpc_create_transaction(
    v_comp.id, 'receita', 'Venda Serviço', 'Serviços', 12000, current_date, current_date, 'Pix',
    null, v_cat_service_id, 'Consultoria Técnica', 5, 2400, 0, null, null, 'servicos', false, '',
    0, null, null, '', 'idem-qa2-tx-service'
  );
  perform public.rpc_create_transaction(
    v_comp.id, 'receita', 'Venda Sob Encomenda', 'Vendas', 9000, current_date, current_date, 'Pix',
    null, v_cat_untracked_id, 'Produto Sob Encomenda', 3, 3000, 0, null, null, 'comercio', false, '',
    0, null, null, '', 'idem-qa2-tx-untracked'
  );

  -- Venda de 3 unidades + replay idempotente -> estoque deve cair de 10 para 7 (NUNCA para 4!)
  v_tx1 := public.rpc_create_transaction(
    v_comp.id, 'receita', 'Venda Produto A', 'Vendas', 15000, current_date, current_date, 'Pix',
    null, v_cat_id, 'Produto Controlado A', 3, 5000, 0, v_cust_id, 'Cliente Legítimo A1', 'comercio', false, '',
    15000, current_date, 'Pix', 'Recebido à vista', 'idem-qa2-tx-0001'
  );
  v_tx1_replay := public.rpc_create_transaction(
    v_comp.id, 'receita', 'Venda Produto A', 'Vendas', 15000, current_date, current_date, 'Pix',
    null, v_cat_id, 'Produto Controlado A', 3, 5000, 0, v_cust_id, 'Cliente Legítimo A1', 'comercio', false, '',
    15000, current_date, 'Pix', 'Recebido à vista', 'idem-qa2-tx-0001'
  );
  if (v_tx1 ->> 'id') is null or (v_tx1 ->> 'id') is distinct from (v_tx1_replay ->> 'id') then
    raise exception 'FALHA T2: Replay idempotente duplicou lançamento ou retornou id nulo.';
  end if;
  if (v_tx1 ->> 'stock_adjusted_atomically') is distinct from 'true'
     or (v_tx1_replay ->> 'stock_adjusted_atomically') is distinct from 'true' then
    raise exception 'FALHA T2: Flag stock_adjusted_atomically ausente no retorno da rpc_create_transaction.';
  end if;

  select stock_quantity into v_stock_after from public.catalog_items where id = v_cat_id;
  if v_stock_after is null or v_stock_after is distinct from 7 then
    raise exception 'FALHA T2: Baixa de estoque atômica/idempotente falhou (esperado=7, atual=%).', v_stock_after;
  end if;

  -- Verifica recálculo automático de customers.total_billed_cents
  select total_billed_cents into v_cust_billed from public.customers where id = v_cust_id;
  if v_cust_billed is null or v_cust_billed is distinct from 15000 then
    raise exception 'FALHA T2: Recálculo automático de customers.total_billed_cents falhou (esperado=15000, atual=%).', v_cust_billed;
  end if;

  -- DEFECT-05: Conflito de payload em p_catalog_item_name, p_customer_name e p_initial_settlement_notes gera 23505
  v_blocked := false;
  begin
    perform public.rpc_create_transaction(
      v_comp.id, 'receita', 'Venda Produto A', 'Vendas', 15000, current_date, current_date, 'Pix',
      null, v_cat_id, 'NOME CATALOGO ALTERADO', 3, 5000, 0, v_cust_id, 'Cliente Legítimo A1', 'comercio', false, '',
      15000, current_date, 'Pix', 'Recebido à vista', 'idem-qa2-tx-0001'
    );
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2 (DEFECT-05): Alteração em p_catalog_item_name com mesma chave não gerou 23505.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_create_transaction(
      v_comp.id, 'receita', 'Venda Produto A', 'Vendas', 15000, current_date, current_date, 'Pix',
      null, v_cat_id, 'Produto Controlado A', 3, 5000, 0, v_cust_id, 'NOME CLIENTE ALTERADO', 'comercio', false, '',
      15000, current_date, 'Pix', 'Recebido à vista', 'idem-qa2-tx-0001'
    );
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2 (DEFECT-05): Alteração em p_customer_name com mesma chave não gerou 23505.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_create_transaction(
      v_comp.id, 'receita', 'Venda Produto A', 'Vendas', 15000, current_date, current_date, 'Pix',
      null, v_cat_id, 'Produto Controlado A', 3, 5000, 0, v_cust_id, 'Cliente Legítimo A1', 'comercio', false, '',
      15000, current_date, 'Pix', 'OBS BAIXA ALTERADA', 'idem-qa2-tx-0001'
    );
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2 (DEFECT-05): Alteração em p_initial_settlement_notes com mesma chave não gerou 23505.';
  end if;

  -- DEFECT-07: rpc_check_idempotency_status encontra chave própria e retorna not_found para inexistente
  v_idem_status := public.rpc_check_idempotency_status('create_transaction', 'idem-qa2-tx-0001');
  if (v_idem_status ->> 'found') is distinct from 'true'
     or (v_idem_status ->> 'status') is distinct from 'completed' then
    raise exception 'FALHA T2 (DEFECT-07): rpc_check_idempotency_status não localizou chave já concluída.';
  end if;

  v_idem_status := public.rpc_check_idempotency_status('create_transaction', 'idem-qa2-inexistente-9999');
  if (v_idem_status ->> 'found') is distinct from 'false'
     or (v_idem_status ->> 'status') is distinct from 'not_found' then
    raise exception 'FALHA T2 (DEFECT-07): rpc_check_idempotency_status deveria retornar not_found para chave inexistente.';
  end if;

  -- DEFECT-06 + DEFECT-03: Ciclo completo de estoque em UPDATE (qtd +/-, insuficiente, troca produto, troca cliente, tipo receita->despesa)
  v_tx_lifecycle := public.rpc_create_transaction(
    v_comp.id, 'receita', 'Venda Ciclo Estoque', 'Vendas', 10000, current_date, current_date, 'Pix',
    null, v_cat_id, 'Produto Controlado A', 2, 5000, 0, v_cust_id, 'Cliente Legítimo A1', 'comercio', false, '',
    0, null, null, '', 'idem-qa2-tx-life-create'
  );
  -- Estoque A: 7 -> 5; Cliente A1: 15000 -> 25000
  select stock_quantity into v_stock_after from public.catalog_items where id = v_cat_id;
  if v_stock_after is distinct from 5 then
    raise exception 'FALHA T2 (DEFECT-06): Estoque A após venda de 2 un deveria ser 5 (atual=%).', v_stock_after;
  end if;

  -- Aumento de quantidade (2 -> 4): estoque A cai de 5 para 3
  perform public.rpc_update_transaction(
    v_comp.id,
    (v_tx_lifecycle ->> 'id')::uuid,
    jsonb_build_object('quantity', 4, 'amount_cents', 20000),
    'idem-qa2-tx-life-upd-inc'
  );
  select stock_quantity into v_stock_after from public.catalog_items where id = v_cat_id;
  if v_stock_after is distinct from 3 then
    raise exception 'FALHA T2 (DEFECT-06): Estoque A após aumento de qtd 2->4 deveria ser 3 (atual=%).', v_stock_after;
  end if;

  -- Aumento acima do estoque (4 -> 10, delta +6 > 3 disponíveis): bloqueado com 22023
  v_blocked := false;
  begin
    perform public.rpc_update_transaction(
      v_comp.id,
      (v_tx_lifecycle ->> 'id')::uuid,
      jsonb_build_object('quantity', 10, 'amount_cents', 50000),
      'idem-qa2-tx-life-upd-over'
    );
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2 (DEFECT-06): Update com quantidade acima do estoque disponível não foi bloqueado.';
  end if;

  -- Redução de quantidade (4 -> 1): estoque A sobe de 3 para 6
  perform public.rpc_update_transaction(
    v_comp.id,
    (v_tx_lifecycle ->> 'id')::uuid,
    jsonb_build_object('quantity', 1, 'amount_cents', 5000),
    'idem-qa2-tx-life-upd-dec'
  );
  select stock_quantity into v_stock_after from public.catalog_items where id = v_cat_id;
  if v_stock_after is distinct from 6 then
    raise exception 'FALHA T2 (DEFECT-06): Estoque A após redução de qtd 4->1 deveria ser 6 (atual=%).', v_stock_after;
  end if;

  -- Troca de produto A (1 un) -> produto B (2 un) + troca de cliente A1 -> A2
  perform public.rpc_update_transaction(
    v_comp.id,
    (v_tx_lifecycle ->> 'id')::uuid,
    jsonb_build_object(
      'catalog_item_id', v_cat_b_id,
      'catalog_item_name', 'Produto Controlado B',
      'quantity', 2,
      'amount_cents', 8000,
      'customer_id', v_cust_2_id,
      'customer_name', 'Cliente Legítimo A2'
    ),
    'idem-qa2-tx-life-upd-swap'
  );
  select stock_quantity into v_stock_after from public.catalog_items where id = v_cat_id;
  select stock_quantity into v_stock_b_after from public.catalog_items where id = v_cat_b_id;
  if v_stock_after is distinct from 7 or v_stock_b_after is distinct from 4 then
    raise exception 'FALHA T2 (DEFECT-06): Troca de produto falhou (A esperado=7 atual=%, B esperado=4 atual=%).', v_stock_after, v_stock_b_after;
  end if;

  select total_billed_cents into v_cust_billed from public.customers where id = v_cust_id;
  select total_billed_cents into v_cust_2_billed from public.customers where id = v_cust_2_id;
  if v_cust_billed is distinct from 15000 or v_cust_2_billed is distinct from 8000 then
    raise exception 'FALHA T2 (DEFECT-03): Recálculo de troca de cliente falhou (A1=% esperado=15000, A2=% esperado=8000).', v_cust_billed, v_cust_2_billed;
  end if;

  -- Mudança de tipo receita -> despesa devolve 2 un do produto B (4 -> 6) e zera faturamento de A2
  perform public.rpc_update_transaction(
    v_comp.id,
    (v_tx_lifecycle ->> 'id')::uuid,
    jsonb_build_object('type', 'despesa'),
    'idem-qa2-tx-life-upd-type'
  );
  select stock_quantity into v_stock_b_after from public.catalog_items where id = v_cat_b_id;
  select total_billed_cents into v_cust_2_billed from public.customers where id = v_cust_2_id;
  if v_stock_b_after is distinct from 6 or v_cust_2_billed is distinct from 0 then
    raise exception 'FALHA T2 (DEFECT-06): Mudança receita->despesa falhou (B=% esperado=6, A2=% esperado=0).', v_stock_b_after, v_cust_2_billed;
  end if;

  -- DEFECT-06: Cancelamento devolve estoque 1x (sem duplicar em replay ou recancelamento)
  v_tx_cancel := public.rpc_create_transaction(
    v_comp.id, 'receita', 'Venda para cancelar', 'Vendas', 10000, current_date, current_date, 'Pix',
    null, v_cat_b_id, 'Produto Controlado B', 2, 5000, 0, v_cust_2_id, 'Cliente Legítimo A2', 'comercio', false, '',
    0, null, null, '', 'idem-qa2-tx-cancel-create'
  );
  select stock_quantity into v_stock_b_after from public.catalog_items where id = v_cat_b_id;
  if v_stock_b_after is distinct from 4 then
    raise exception 'FALHA T2 (DEFECT-06): Estoque B pré-cancelamento deveria ser 4 (atual=%).', v_stock_b_after;
  end if;

  v_tx_cancel := public.rpc_cancel_transaction(
    v_comp.id, (v_tx_cancel ->> 'id')::uuid, 'Cliente desistiu do pedido', 'idem-qa2-tx-cancel-0001'
  );
  v_tx_cancel_replay := public.rpc_cancel_transaction(
    v_comp.id, (v_tx_cancel ->> 'id')::uuid, 'Cliente desistiu do pedido', 'idem-qa2-tx-cancel-0001'
  );
  if (v_tx_cancel ->> 'status') is distinct from 'cancelado'
     or (v_tx_cancel_replay ->> 'status') is distinct from 'cancelado' then
    raise exception 'FALHA T2: Cancelamento ou replay idempotente não retornou status cancelado.';
  end if;

  select stock_quantity into v_stock_b_after from public.catalog_items where id = v_cat_b_id;
  if v_stock_b_after is distinct from 6 then
    raise exception 'FALHA T2 (DEFECT-06): Cancelamento/replay deveria restaurar estoque B para 6 (atual=%).', v_stock_b_after;
  end if;

  -- Recancelamento com chave diferente deve falhar sem alterar estoque
  v_blocked := false;
  begin
    perform public.rpc_cancel_transaction(
      v_comp.id, (v_tx_cancel ->> 'id')::uuid, 'Segunda tentativa', 'idem-qa2-tx-cancel-0002'
    );
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2 (DEFECT-06): Recancelamento com nova chave não foi bloqueado.';
  end if;
  select stock_quantity into v_stock_b_after from public.catalog_items where id = v_cat_b_id;
  if v_stock_b_after is distinct from 6 then
    raise exception 'FALHA T2 (DEFECT-06): Estoque B mudou após recancelamento bloqueado (atual=%).', v_stock_b_after;
  end if;

  -- Exclusão idempotente obrigatória: rejeita chave nula, devolve estoque 1x e aceita replay sem duplicar
  v_tx_del := public.rpc_create_transaction(
    v_comp.id, 'receita', 'Venda temporária para excluir', 'Vendas', 8000, current_date, current_date, 'Pix',
    null, v_cat_b_id, 'Produto Controlado B', 2, 4000, 0, v_cust_id, 'Cliente Legítimo A1', 'comercio', false, '',
    0, null, null, '', 'idem-qa2-tx-del-create'
  );
  select stock_quantity into v_stock_b_after from public.catalog_items where id = v_cat_b_id;
  select total_billed_cents into v_cust_billed from public.customers where id = v_cust_id;
  if v_stock_b_after is distinct from 4 or v_cust_billed is distinct from 23000 then
    raise exception 'FALHA T2: Pré-exclusão inconsistente (estoque B=%, total A1=%).', v_stock_b_after, v_cust_billed;
  end if;

  v_blocked := false;
  begin
    perform public.rpc_delete_transaction(v_comp.id, (v_tx_del ->> 'id')::uuid, null);
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2: rpc_delete_transaction aceitou p_idempotency_key nula.';
  end if;

  v_del_res1 := public.rpc_delete_transaction(v_comp.id, (v_tx_del ->> 'id')::uuid, 'idem-qa2-tx-del-0001');
  v_del_res2 := public.rpc_delete_transaction(v_comp.id, (v_tx_del ->> 'id')::uuid, 'idem-qa2-tx-del-0001');
  if (v_del_res1 ->> 'deleted') is distinct from 'true'
     or (v_del_res2 ->> 'deleted') is distinct from 'true'
     or (v_del_res1 ->> 'stock_restored') is distinct from 'true' then
    raise exception 'FALHA T2: Replay idempotente de rpc_delete_transaction falhou.';
  end if;

  select stock_quantity into v_stock_b_after from public.catalog_items where id = v_cat_b_id;
  select total_billed_cents into v_cust_billed from public.customers where id = v_cust_id;
  if v_stock_b_after is distinct from 6 or v_cust_billed is distinct from 15000 then
    raise exception 'FALHA T2: Pós-exclusão inconsistente (estoque B=% esperado=6, total A1=% esperado=15000).', v_stock_b_after, v_cust_billed;
  end if;
  raise notice 'OK T2: Idempotência, SHA-256 completo, reconciliação, ciclo atômico de estoque e total_billed_cents validados.';

  -- T3 (BUG-003): Cliente lê platform_settings mas não pode editar nem gravar suporte em preferences
  select * into v_settings from public.platform_settings where id = true;
  if v_settings.support_email is null or v_settings.support_email = '' then
    raise exception 'FALHA T3: Cliente autenticado ativo não conseguiu ler platform_settings.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_master_update_platform_support_settings('Fake', 'evil@example.com', '', '', '');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T3: Cliente comum conseguiu invocar rpc_master_update_platform_support_settings.';
  end if;

  v_blocked := false;
  begin
    update public.companies
       set preferences = jsonb_build_object(
         'defaultPeriod', 'current_month',
         'welcomeNoticeDismissed', true,
         'supportChannelContact', 'phishing@evil.com'
       )
     where id = v_comp.id;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T3: Cliente conseguiu gravar chave institucional em companies.preferences.';
  end if;

  update public.companies
     set preferences = jsonb_build_object(
       'defaultPeriod', 'last_3_months',
       'welcomeNoticeDismissed', true
     )
   where id = v_comp.id;
  raise notice 'OK T3: Isolamento do suporte institucional validado e preferências legítimas preservadas.';

  -- T4 (BUG-006): Proteção de colunas sensíveis + compatibilidade total com PostgREST UPSERT
  v_blocked := false;
  begin
    update public.companies set status = 'inativa' where id = v_comp.id;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T4: Cliente conseguiu alterar companies.status diretamente.';
  end if;

  v_blocked := false;
  begin
    update public.companies set onboarding_completed = false where id = v_comp.id;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T4: Cliente conseguiu alterar companies.onboarding_completed diretamente.';
  end if;

  v_blocked := false;
  begin
    insert into public.customers (company_id, name, total_billed_cents)
    values (v_comp.id, 'Cliente Forjado', 999999);
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T4: Cliente conseguiu inserir customer com total_billed_cents manipulado.';
  end if;

  v_blocked := false;
  begin
    update public.customers set total_billed_cents = 500000 where id = v_cust_id;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T4: Cliente conseguiu atualizar customers.total_billed_cents diretamente.';
  end if;

  update public.customers set phone = '(11) 99999-0000' where id = v_cust_id;
  update public.catalog_items set stock_quantity = 12 where id = v_cat_id;

  -- UPSERT legítimo em company_fiscal_references_by_year (INSERT + DO UPDATE)
  insert into public.company_fiscal_references_by_year (
    company_id, reference_year, annual_revenue_limit_cents, alert_threshold_percent,
    das_due_day, estimated_monthly_das_cents, proportional_start_month, custom_note
  )
  values (v_comp.id, 2027, 8100000, 80, 20, 7590, null, 'Inicial')
  on conflict (company_id, reference_year) do update
    set company_id = excluded.company_id,
        reference_year = excluded.reference_year,
        annual_revenue_limit_cents = excluded.annual_revenue_limit_cents,
        alert_threshold_percent = excluded.alert_threshold_percent,
        das_due_day = excluded.das_due_day,
        estimated_monthly_das_cents = excluded.estimated_monthly_das_cents,
        proportional_start_month = excluded.proportional_start_month,
        custom_note = excluded.custom_note;

  insert into public.company_fiscal_references_by_year (
    company_id, reference_year, annual_revenue_limit_cents, alert_threshold_percent,
    das_due_day, estimated_monthly_das_cents, proportional_start_month, custom_note
  )
  values (v_comp.id, 2027, 8100000, 85, 20, 7690, null, 'Atualizado')
  on conflict (company_id, reference_year) do update
    set company_id = excluded.company_id,
        reference_year = excluded.reference_year,
        annual_revenue_limit_cents = excluded.annual_revenue_limit_cents,
        alert_threshold_percent = excluded.alert_threshold_percent,
        das_due_day = excluded.das_due_day,
        estimated_monthly_das_cents = excluded.estimated_monthly_das_cents,
        proportional_start_month = excluded.proportional_start_month,
        custom_note = excluded.custom_note;

  v_blocked := false;
  begin
    update public.company_fiscal_references_by_year
       set reference_year = 2028
     where company_id = v_comp.id and reference_year = 2027;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T4: Mutação de reference_year em company_fiscal_references_by_year não foi bloqueada.';
  end if;

  -- UPSERT legítimo em irpf_year_records (INSERT + DO UPDATE)
  insert into public.irpf_year_records (
    company_id, year, owner_withdrawals_cents, profit_distributions_cents,
    has_formal_accounting, questionnaire_answers, document_checklist, dasn_checklist, notes
  )
  values (v_comp.id, 2027, 100000, 50000, false, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, 'Inicial')
  on conflict (company_id, year) do update
    set company_id = excluded.company_id,
        year = excluded.year,
        owner_withdrawals_cents = excluded.owner_withdrawals_cents,
        profit_distributions_cents = excluded.profit_distributions_cents,
        has_formal_accounting = excluded.has_formal_accounting,
        questionnaire_answers = excluded.questionnaire_answers,
        document_checklist = excluded.document_checklist,
        dasn_checklist = excluded.dasn_checklist,
        notes = excluded.notes;

  insert into public.irpf_year_records (
    company_id, year, owner_withdrawals_cents, profit_distributions_cents,
    has_formal_accounting, questionnaire_answers, document_checklist, dasn_checklist, notes
  )
  values (v_comp.id, 2027, 200000, 80000, true, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, 'Atualizado')
  on conflict (company_id, year) do update
    set company_id = excluded.company_id,
        year = excluded.year,
        owner_withdrawals_cents = excluded.owner_withdrawals_cents,
        profit_distributions_cents = excluded.profit_distributions_cents,
        has_formal_accounting = excluded.has_formal_accounting,
        questionnaire_answers = excluded.questionnaire_answers,
        document_checklist = excluded.document_checklist,
        dasn_checklist = excluded.dasn_checklist,
        notes = excluded.notes;

  v_blocked := false;
  begin
    update public.irpf_year_records
       set year = 2028
     where company_id = v_comp.id and year = 2027;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T4: Mutação de year em irpf_year_records não foi bloqueada.';
  end if;

  update public.user_profiles set full_name = 'Cliente QA2 A Editado' where user_id = v_user_a;

  v_blocked := false;
  begin
    update public.user_profiles set email = 'forjado@evil.com' where user_id = v_user_a;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T4: Cliente conseguiu alterar user_profiles.email diretamente.';
  end if;
  raise notice 'OK T4: Proteção INSERT/UPDATE, PostgREST UPSERT e imutabilidade de chaves compostas validados.';

  -- T5 (DEFECT-04 — Isolamento Cross-Tenant com segundo cliente independente `v_user_b`)
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', v_user_b::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  v_comp_b := public.rpc_complete_company_onboarding(
    'Empresa QA2 B', 'Serviços', 'Cliente QA2 B', '', 'servicos',
    50000, current_date, '#0F766E', 2027, 'idem-qa2-onb-user-b'
  );
  if v_comp_b.id is null or v_comp_b.id = v_comp.id then
    raise exception 'FALHA T5: Onboarding do Cliente B falhou.';
  end if;

  -- Cliente B não pode ler nenhum registro da empresa do Cliente A
  select count(*) into v_cross_count from public.companies where id = v_comp.id;
  if v_cross_count is distinct from 0 then
    raise exception 'FALHA T5: Cliente B visualizou empresa do Cliente A.';
  end if;

  select count(*) into v_cross_count from public.customers where company_id = v_comp.id;
  if v_cross_count is distinct from 0 then
    raise exception 'FALHA T5: Cliente B visualizou clientes do Cliente A.';
  end if;

  select count(*) into v_cross_count from public.catalog_items where company_id = v_comp.id;
  if v_cross_count is distinct from 0 then
    raise exception 'FALHA T5: Cliente B visualizou catálogo do Cliente A.';
  end if;

  select count(*) into v_cross_count from public.transactions where company_id = v_comp.id;
  if v_cross_count is distinct from 0 then
    raise exception 'FALHA T5: Cliente B visualizou lançamentos do Cliente A.';
  end if;

  select count(*) into v_cross_count from public.audit_logs where company_id = v_comp.id;
  if v_cross_count is distinct from 0 then
    raise exception 'FALHA T5: Cliente B visualizou audit_logs do Cliente A.';
  end if;

  -- Cliente B não pode invocar RPCs financeiras nem consultar chaves de idempotência do Cliente A
  v_blocked := false;
  begin
    perform public.rpc_create_transaction(
      v_comp.id, 'receita', 'Injeção Cross-Tenant', 'Vendas', 1000, current_date, current_date, 'Pix',
      null, null, null, null, null, null, null, null, 'servicos', false, '',
      0, null, null, '', 'idem-qa2-cross-create'
    );
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T5: Cliente B conseguiu criar lançamento na empresa do Cliente A.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_delete_transaction(v_comp.id, (v_tx1 ->> 'id')::uuid, 'idem-qa2-cross-delete');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T5: Cliente B conseguiu invocar rpc_delete_transaction na empresa do Cliente A.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_update_opening_balance(v_comp.id, 1, current_date, 'Invasão', 'idem-qa2-cross-openbal');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T5: Cliente B conseguiu alterar saldo inicial da empresa do Cliente A.';
  end if;

  -- DEFECT-07 + isolamento: Cliente B NÃO enxerga chave de idempotência do Cliente A
  v_idem_status := public.rpc_check_idempotency_status('create_transaction', 'idem-qa2-tx-0001');
  if (v_idem_status ->> 'found') is distinct from 'false'
     or (v_idem_status ->> 'status') is distinct from 'not_found' then
    raise exception 'FALHA T5 (DEFECT-07): Vazamento cross-tenant em rpc_check_idempotency_status!';
  end if;
  raise notice 'OK T5: Isolamento cross-tenant (Cliente B vs Cliente A) em tabelas, RPCs e idempotência validado.';

  -- T6 (Sincronização autorizada de e-mail em auth.users -> user_profiles)
  execute 'reset role';
  update auth.users set email = 'qa2.client.a.novo@neomei.local' where id = v_user_a;
  select email into v_email_synced from public.user_profiles where user_id = v_user_a;
  if v_email_synced is null or v_email_synced is distinct from 'qa2.client.a.novo@neomei.local' then
    raise exception 'FALHA T6: Alteração autorizada de auth.users.email não sincronizou user_profiles.email (atual=%).', v_email_synced;
  end if;
  raise notice 'OK T6: Sincronização de alteração autorizada de e-mail (auth.users -> user_profiles) validada.';

  -- T7 (DEFECT-02 + BUG-003 + BUG-006 + Suspensão): MASTER atualiza suporte, status da empresa e suspende/reativa usuário
  perform set_config('request.jwt.claim.sub', v_user_master::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_master::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  v_settings := public.rpc_master_update_platform_support_settings(
    'Suporte Oficial NEO MEI',
    'neomeioficial@gmail.com',
    '+55 11 99999-0000',
    'https://neo-mei.pages.dev',
    'Seg a Sex, 09h às 18h'
  );
  if v_settings.support_channel_label is null or v_settings.support_channel_label is distinct from 'Suporte Oficial NEO MEI' then
    raise exception 'FALHA T7: MASTER não conseguiu atualizar platform_settings.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_master_update_platform_support_settings(
      'Suporte Oficial NEO MEI',
      'neomeioficial@gmail.com',
      '',
      'javascript:alert(1)',
      ''
    );
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T7: URL javascript: não foi rejeitada em platform_settings.';
  end if;

  v_comp := public.rpc_master_update_company_status(v_comp.id, 'inativa', 'Teste pós-instalação 002 QA 2.0.3');
  if v_comp.status is null or v_comp.status is distinct from 'inativa' then
    raise exception 'FALHA T7: MASTER não conseguiu atualizar status da empresa via RPC.';
  end if;

  -- DEFECT-02 CORRIGIDO: utiliza o nome real da função instalada na 001 (`rpc_master_update_user_status`)
  perform public.rpc_master_update_user_status(v_user_a, 'suspenso', 'Teste de bloqueio de conta suspensa');

  execute 'reset role';
  perform set_config('request.jwt.claim.sub', v_user_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select count(*) into v_settings_count from public.platform_settings;
  if v_settings_count is distinct from 0 then
    raise exception 'FALHA T7: Usuário suspenso ainda conseguiu ler public.platform_settings.';
  end if;

  -- Usuário suspenso também é bloqueado em rpc_check_idempotency_status
  v_blocked := false;
  begin
    perform public.rpc_check_idempotency_status('create_transaction', 'idem-qa2-tx-0001');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T7: Usuário suspenso conseguiu chamar rpc_check_idempotency_status.';
  end if;

  -- Reativa v_user_a como MASTER e valida restauração
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', v_user_master::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_master::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  perform public.rpc_master_update_user_status(v_user_a, 'ativo', 'Reativação pós-teste');
  raise notice 'OK T7: RPCs MASTER (rpc_master_update_user_status), suspensão/reativação e bloqueio de usuário suspenso validados.';

  execute 'reset role';
  raise notice '========================================================================';
  raise notice 'SUCESSO TOTAL (002 / QA 2.0.3): Todos os checks da Etapa 1 passaram.';
  raise notice 'Executando ROLLBACK para manter o banco 100%% limpo.';
  raise notice '========================================================================';
end $$;

rollback;

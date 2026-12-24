-- ============================================================================
-- NEO MEI (NeoDigital) — Verificação Pós-Instalação (Supabase SQL Editor)
-- Arquivo: supabase/verification/001_post_install_checks.sql
--
-- Objetivo:
--   Validar integralmente a instalação de `001_neo_mei_initial_schema.sql`
--   em ambiente Supabase real SEM deixar dados de teste persistidos
--   (o bloco funcional executa dentro de BEGIN ... ROLLBACK).
--
-- Como executar:
--   1. Execute primeiro `supabase/migrations/001_neo_mei_initial_schema.sql`.
--   2. Execute este script inteiro no SQL Editor do Supabase.
--   3. Todos os blocos devem concluir com NOTICE "OK" e sem exceções.
-- ============================================================================

-- ============================================================================
-- PARTE 1: AUDITORIA ESTRUTURAL, RLS, PERMISSÕES E SECURITY DEFINER (SOMENTE LEITURA)
-- ============================================================================

do $$
declare
  v_expected_tables text[] := array[
    'user_profiles',
    'platform_admins',
    'companies',
    'company_memberships',
    'opening_balance_audits',
    'official_fiscal_parameters_by_year',
    'company_fiscal_references_by_year',
    'customers',
    'catalog_items',
    'pricing_simulations',
    'transactions',
    'transaction_settlements',
    'fiscal_obligations',
    'irpf_year_records',
    'platform_announcements',
    'audit_logs',
    'idempotency_requests'
  ];
  v_expected_secdef_functions text[] := array[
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
    'rpc_export_company_data_authorized'
  ];
  v_missing text[];
  v_without_rls text[];
  v_missing_secdef text[];
  v_unsafe_secdef text[];
  v_unknown_or_unsafe_secdef text[];
  v_rls_auto_enable_valid boolean;
  v_anon_table_privs integer;
  v_anon_fn_privs integer;
  v_bad_auth_privs integer;
  v_fictional_count bigint;
  v_validated_count bigint;
begin
  -- 1.1 Todas as 17 tabelas existem
  select array_agg(t)
    into v_missing
  from unnest(v_expected_tables) as t
  where not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = t and c.relkind = 'r'
  );
  if v_missing is not null then
    raise exception 'FALHA 1.1: Tabelas ausentes: %', v_missing;
  end if;
  raise notice 'OK 1.1: Todas as 17 tabelas existem no schema public.';

  -- 1.2 RLS habilitado em 100% das tabelas do schema public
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

  -- 1.3 Validação individual das 30 funções SECURITY DEFINER do NEO MEI (search_path = '')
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
    raise exception 'FALHA 1.3: Funções SECURITY DEFINER esperadas do NEO MEI ausentes: %', v_missing_secdef;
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
  raise notice 'OK 1.3: Todas as 30/30 funções SECURITY DEFINER do NEO MEI possuem search_path="" e nenhuma função desconhecida/insegura foi encontrada.';

  -- 1.4 Role `anon` não possui NENHUM privilégio em tabelas ou funções de `public`
  if has_schema_privilege('anon', 'public', 'USAGE') then
    raise exception 'FALHA 1.4: Role anon não deve ter USAGE no schema public.';
  end if;

  select count(*) into v_anon_table_privs
  from information_schema.role_table_grants
  where grantee = 'anon' and table_schema = 'public';
  if v_anon_table_privs > 0 then
    raise exception 'FALHA 1.4: Role anon possui % privilégio(s) em tabelas de public.', v_anon_table_privs;
  end if;

  select count(*) into v_anon_fn_privs
  from information_schema.routine_privileges
  where grantee = 'anon' and routine_schema = 'public';
  if v_anon_fn_privs > 0 then
    raise exception 'FALHA 1.4: Role anon possui % privilégio(s) em funções de public.', v_anon_fn_privs;
  end if;
  raise notice 'OK 1.4: Role anon completamente isolada (0 privilégios em schema/tabelas/funções).';

  -- 1.5 Role `authenticated` não possui DML direto em tabelas blindadas
  select count(*) into v_bad_auth_privs
  from information_schema.role_table_grants
  where grantee = 'authenticated'
    and table_schema = 'public'
    and (
      (table_name in (
        'transactions',
        'transaction_settlements',
        'audit_logs',
        'opening_balance_audits',
        'company_memberships',
        'official_fiscal_parameters_by_year',
        'platform_announcements'
      ) and privilege_type in ('INSERT', 'UPDATE', 'DELETE'))
      or (table_name in ('platform_admins', 'idempotency_requests'))
      or (table_name = 'companies' and privilege_type in ('INSERT', 'DELETE'))
      or (table_name = 'user_profiles' and privilege_type in ('INSERT', 'DELETE'))
    );
  if v_bad_auth_privs > 0 then
    raise exception 'FALHA 1.5: Role authenticated possui % privilégio(s) direto(s) indevido(s).', v_bad_auth_privs;
  end if;
  raise notice 'OK 1.5: Permissões granulares de authenticated conformes (DML direto bloqueado nas tabelas críticas).';

  -- 1.6 Funções reservadas a service_role não são executáveis por authenticated
  if has_function_privilege('authenticated', 'public.rpc_set_platform_master_status(uuid, boolean, text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.rpc_export_company_data_authorized(uuid, text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._write_audit_log(uuid, uuid, text, text, uuid, jsonb)', 'EXECUTE') then
    raise exception 'FALHA 1.6: Função privilegiada/interna exposta para authenticated.';
  end if;
  raise notice 'OK 1.6: Funções internas e privilegiadas revogadas de authenticated.';

  -- 1.7 Zero dados fictícios de produção e parâmetros iniciais marcados como não validados oficialmente
  select
    (select count(*) from public.companies)
    + (select count(*) from public.customers)
    + (select count(*) from public.transactions)
    into v_fictional_count;
  if v_fictional_count > 0 then
    raise notice 'AVISO 1.7: Banco já possui % registro(s) operacionais (esperado 0 em instalação limpa).', v_fictional_count;
  else
    raise notice 'OK 1.7: Zero dados fictícios de clientes, empresas ou lançamentos.';
  end if;

  select count(*) into v_validated_count
  from public.official_fiscal_parameters_by_year
  where is_officially_validated = true;
  if v_validated_count > 0 then
    raise notice 'AVISO 1.8: Existem % exercício(s) marcados como oficialmente validados.', v_validated_count;
  else
    raise notice 'OK 1.8: Nenhum exercício inicial está indevidamente marcado como validado oficialmente.';
  end if;
end $$;

-- ============================================================================
-- PARTE 2: SUÍTE TRANSACIONAL DE SEGURANÇA E REGRAS DE NEGÓCIO (ROLLBACK AO FINAL)
-- ============================================================================

begin;

do $$
declare
  v_user_a uuid := '11111111-1111-4111-8111-111111111111';
  v_user_b uuid := '22222222-2222-4222-8222-222222222222';
  v_user_master uuid := '33333333-3333-4333-8333-333333333333';

  v_comp_a1 public.companies%rowtype;
  v_comp_a1_replay public.companies%rowtype;
  v_comp_a2 public.companies%rowtype;
  v_comp_a3 public.companies%rowtype;
  v_comp_b1 public.companies%rowtype;

  v_cust_b1 uuid;
  v_tx1 jsonb;
  v_tx2 jsonb;
  v_tx2_id uuid;
  v_stl1_id uuid;
  v_stl2_id uuid;
  v_rec_res jsonb;
  v_rec_res2 jsonb;
  v_ob_res jsonb;
  v_export jsonb;
  v_status jsonb;
  v_count bigint;
  v_blocked boolean;
begin
  -- Setup efêmero de 3 usuários em auth.users (desfeito no ROLLBACK final)
  insert into auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (v_user_a, 'authenticated', 'authenticated', 'teste.a@neomei.local', '{"full_name":"Empreendedor A"}'::jsonb, now(), now()),
    (v_user_b, 'authenticated', 'authenticated', 'teste.b@neomei.local', '{"full_name":"Empreendedor B"}'::jsonb, now(), now()),
    (v_user_master, 'authenticated', 'authenticated', 'teste.master@neomei.local', '{"full_name":"Admin Teste"}'::jsonb, now(), now())
  on conflict (id) do nothing;

  -- Simula sessão autenticada como user_a (compatível com todas as versões do auth.uid()/auth.role() do Supabase)
  perform set_config('request.jwt.claim.sub', v_user_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- --------------------------------------------------------------------------
  -- TESTE 1: Onboarding transacional, idempotência com hash e múltiplas empresas
  -- --------------------------------------------------------------------------
  v_comp_a1 := public.rpc_complete_company_onboarding(
    'Estúdio Alpha', 'Serviços criativos', 'Empreendedor A', '', 'servicos',
    100000, current_date, '#7C3AED', 2027, 'idem-onb-alpha-001'
  );
  v_comp_a1_replay := public.rpc_complete_company_onboarding(
    'Estúdio Alpha', 'Serviços criativos', 'Empreendedor A', '', 'servicos',
    100000, current_date, '#7C3AED', 2027, 'idem-onb-alpha-001'
  );
  if v_comp_a1.id <> v_comp_a1_replay.id then
    raise exception 'FALHA T1: Replay idempotente do onboarding criou empresa duplicada.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_complete_company_onboarding(
      'Estúdio Alpha Alterado', 'Serviços criativos', 'Empreendedor A', '', 'servicos',
      100000, current_date, '#7C3AED', 2027, 'idem-onb-alpha-001'
    );
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T1: Mesma chave de idempotência com payload diferente não foi rejeitada.';
  end if;

  -- Sem limite artificial de empresas
  v_comp_a2 := public.rpc_complete_company_onboarding('Empresa A2', 'Comércio', 'Empreendedor A', '', 'comercio', 0, current_date, '#2563EB', 2027, 'idem-onb-a2-001');
  v_comp_a3 := public.rpc_complete_company_onboarding('Empresa A3', 'Misto', 'Empreendedor A', '', 'comercio_servicos', 0, current_date, '#059669', 2027, 'idem-onb-a3-001');
  if v_comp_a2.id = v_comp_a3.id then
    raise exception 'FALHA T1: Múltiplas empresas por usuário falharam.';
  end if;
  raise notice 'OK T1: Onboarding transacional, idempotência verificada por hash e múltiplas empresas sem limite.';

  -- --------------------------------------------------------------------------
  -- TESTE 2: Bloqueio de DML direto em transactions, audit_logs e saldo inicial
  -- --------------------------------------------------------------------------
  v_blocked := false;
  begin
    insert into public.transactions (company_id, type, description, category, amount_cents, competence_date, due_date)
    values (v_comp_a1.id, 'receita', 'Bypass', 'Vendas', 5000, current_date, current_date);
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2: INSERT direto em transactions não foi bloqueado.';
  end if;

  v_blocked := false;
  begin
    insert into public.audit_logs (company_id, action, entity_type)
    values (v_comp_a1.id, 'forged_event', 'transaction');
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2: INSERT direto em audit_logs não foi bloqueado.';
  end if;

  v_blocked := false;
  begin
    update public.companies set opening_balance_cents = 999999 where id = v_comp_a1.id;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2: UPDATE direto em opening_balance_cents não foi bloqueado.';
  end if;

  -- Cliente comum não altera parâmetros oficiais
  v_blocked := false;
  begin
    update public.official_fiscal_parameters_by_year set is_officially_validated = true where reference_year = 2027;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T2: Cliente conseguiu alterar official_fiscal_parameters_by_year.';
  end if;

  -- Saldo inicial via RPC auditável funciona e grava histórico com valor anterior correto
  v_ob_res := public.rpc_update_opening_balance(
    v_comp_a1.id, 250000, current_date, 'Conferência bancária inicial', 'idem-ob-001'
  );
  if (v_ob_res -> 'audit_entry' ->> 'previous_balance_cents')::bigint <> 100000
     or (v_ob_res -> 'audit_entry' ->> 'new_balance_cents')::bigint <> 250000 then
    raise exception 'FALHA T2: Histórico do saldo inicial não registrou saldo anterior/novo corretamente.';
  end if;
  raise notice 'OK T2: DML direto bloqueado em transactions, audit_logs, parâmetros oficiais e saldo inicial; RPC auditável OK.';

  -- --------------------------------------------------------------------------
  -- TESTE 3: Criação atômica com baixa imediata + edição segura + baixas/estornos + data efetiva
  -- --------------------------------------------------------------------------
  v_tx1 := public.rpc_create_transaction(
    v_comp_a1.id, 'receita', 'Serviço à vista', 'Prestação de Serviços',
    10000, current_date, current_date, 'Pix',
    null, null, null, null, null, null, null, null, 'servicos', false, '',
    10000, current_date, 'Pix', 'Baixa imediata atômica', 'idem-tx-create-001'
  );
  if (v_tx1 ->> 'status') <> 'pago' or jsonb_array_length(v_tx1 -> 'settlements') <> 1 then
    raise exception 'FALHA T3: Criação atômica com baixa imediata não gerou status pago + settlement.';
  end if;

  -- Edição tentando forjar status ou reduzir valor abaixo do liquidado deve falhar
  v_blocked := false;
  begin
    perform public.rpc_update_transaction(v_comp_a1.id, (v_tx1 ->> 'id')::uuid, '{"status":"pendente"}'::jsonb, null);
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T3: rpc_update_transaction permitiu manipulação de status.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_update_transaction(v_comp_a1.id, (v_tx1 ->> 'id')::uuid, '{"amount_cents":5000}'::jsonb, null);
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T3: rpc_update_transaction permitiu reduzir valor abaixo do já liquidado.';
  end if;

  -- Baixas parciais, bloqueio de sobrepagamento, estorno e recálculo correto de settlement_date
  v_tx2 := public.rpc_create_transaction(
    v_comp_a1.id, 'receita', 'Projeto em 2 parcelas', 'Prestação de Serviços',
    10000, '2027-01-05', '2027-01-30', 'Pix'
  );
  v_tx2_id := (v_tx2 ->> 'id')::uuid;

  v_tx2 := public.rpc_record_transaction_settlement(v_comp_a1.id, v_tx2_id, 4000, '2027-01-10', 'Pix', 'Parcela 1', 'idem-stl-1');
  v_stl1_id := (v_tx2 -> 'settlements' -> 0 ->> 'id')::uuid;
  if (v_tx2 ->> 'status') <> 'parcial' or (v_tx2 ->> 'settlement_date') <> '2027-01-10' then
    raise exception 'FALHA T3: Baixa parcial 1 não definiu status parcial e data 2027-01-10.';
  end if;

  v_tx2 := public.rpc_record_transaction_settlement(v_comp_a1.id, v_tx2_id, 6000, '2027-01-20', 'Pix', 'Parcela 2', 'idem-stl-2');
  v_stl2_id := (v_tx2 -> 'settlements' -> 1 ->> 'id')::uuid;
  if (v_tx2 ->> 'status') <> 'pago' or (v_tx2 ->> 'settlement_date') <> '2027-01-20' then
    raise exception 'FALHA T3: Baixa parcial 2 não liquidou lançamento em 2027-01-20.';
  end if;

  -- Sobre-liquidação bloqueada
  v_blocked := false;
  begin
    perform public.rpc_record_transaction_settlement(v_comp_a1.id, v_tx2_id, 100, '2027-01-21', 'Pix', 'Excesso', 'idem-stl-over');
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T3: Sobre-liquidação não foi bloqueada.';
  end if;

  -- Cancelamento com baixa ativa bloqueado
  v_blocked := false;
  begin
    perform public.rpc_cancel_transaction(v_comp_a1.id, v_tx2_id, 'Tentativa indevida', 'idem-cancel-fail');
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T3: Cancelamento com baixa ativa não foi bloqueado.';
  end if;

  -- Estorno da parcela 2 (2027-01-20) DEVE restaurar settlement_date para 2027-01-10
  v_tx2 := public.rpc_reverse_transaction_settlement(v_comp_a1.id, v_tx2_id, v_stl2_id, 'Devolução Pix duplicado', '2027-01-22', 'idem-rev-2');
  if (v_tx2 ->> 'status') <> 'parcial' or (v_tx2 ->> 'settlement_date') <> '2027-01-10' then
    raise exception 'FALHA T3: Após estorno da baixa de 2027-01-20, settlement_date esperado era 2027-01-10, obtido: %.', (v_tx2 ->> 'settlement_date');
  end if;

  -- Estorno duplicado da mesma baixa bloqueado
  v_blocked := false;
  begin
    perform public.rpc_reverse_transaction_settlement(v_comp_a1.id, v_tx2_id, v_stl2_id, 'Estorno repetido', '2027-01-23', 'idem-rev-2-dup');
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T3: Estorno duplicado da mesma baixa não foi bloqueado.';
  end if;

  -- Estorno da parcela 1 zera liquidado e limpa settlement_date -> permite cancelar
  v_tx2 := public.rpc_reverse_transaction_settlement(v_comp_a1.id, v_tx2_id, v_stl1_id, 'Cancelamento do contrato', '2027-01-24', 'idem-rev-1');
  if (v_tx2 ->> 'settlement_date') is not null then
    raise exception 'FALHA T3: Após estornar todas as baixas, settlement_date deve ser NULL.';
  end if;

  v_tx2 := public.rpc_cancel_transaction(v_comp_a1.id, v_tx2_id, 'Contrato encerrado sem faturamento', 'idem-cancel-ok');
  if (v_tx2 ->> 'status') <> 'cancelado' then
    raise exception 'FALHA T3: Cancelamento após estorno total falhou.';
  end if;

  -- Exclusão de lançamento com histórico/cancelado bloqueada
  v_blocked := false;
  begin
    perform public.rpc_delete_transaction(v_comp_a1.id, v_tx2_id);
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T3: Exclusão de lançamento cancelado/com baixas não foi bloqueada.';
  end if;
  raise notice 'OK T3: Criação atômica, edição segura, baixas/estornos, recálculo de settlement_date e cancelamento OK.';

  -- --------------------------------------------------------------------------
  -- TESTE 4: Recorrência com proteção anti-duplicidade e idempotência
  -- --------------------------------------------------------------------------
  v_rec_res := public.rpc_create_recurring_transactions(
    v_comp_a1.id,
    jsonb_build_array(
      jsonb_build_object('type','despesa','description','Internet','category','Internet','amount_cents',12000,'competence_date','2027-02-01','due_date','2027-02-10','recurrence_key','rec-net-2027-02'),
      jsonb_build_object('type','despesa','description','Internet','category','Internet','amount_cents',12000,'competence_date','2027-03-01','due_date','2027-03-10','recurrence_key','rec-net-2027-03')
    ),
    'idem-rec-batch-001'
  );
  if (v_rec_res ->> 'created_count')::integer <> 2 then
    raise exception 'FALHA T4: Recorrência deveria criar 2 ocorrências.';
  end if;

  v_rec_res2 := public.rpc_create_recurring_transactions(
    v_comp_a1.id,
    jsonb_build_array(
      jsonb_build_object('type','despesa','description','Internet','category','Internet','amount_cents',12000,'competence_date','2027-02-01','due_date','2027-02-10','recurrence_key','rec-net-2027-02'),
      jsonb_build_object('type','despesa','description','Internet','category','Internet','amount_cents',12000,'competence_date','2027-03-01','due_date','2027-03-10','recurrence_key','rec-net-2027-03')
    ),
    'idem-rec-batch-002'
  );
  if (v_rec_res2 ->> 'created_count')::integer <> 0 or (v_rec_res2 ->> 'skipped_duplicates')::integer <> 2 then
    raise exception 'FALHA T4: Proteção anti-duplicidade de recorrências falhou.';
  end if;
  raise notice 'OK T4: Recorrências atômicas e anti-duplicidade OK.';

  -- --------------------------------------------------------------------------
  -- TESTE 5: Isolamento multi-tenant e bloqueio de FK cruzada entre empresas
  -- --------------------------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', v_user_b::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_b::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  v_comp_b1 := public.rpc_complete_company_onboarding('Loja Beta', 'Comércio', 'Empreendedor B', '', 'comercio', 0, current_date, '#2563EB', 2027, 'idem-onb-beta-001');
  insert into public.customers (company_id, name, document_type, document_number)
  values (v_comp_b1.id, 'Cliente Exclusivo Beta', 'CPF', '000.000.000-00')
  returning id into v_cust_b1;

  select count(*) into v_count from public.companies where id = v_comp_a1.id;
  if v_count <> 0 then
    raise exception 'FALHA T5: user_b conseguiu enxergar empresa de user_a.';
  end if;

  -- Volta para user_a e tenta vincular customer de user_b na transação da empresa A1
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', v_user_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  v_blocked := false;
  begin
    perform public.rpc_create_transaction(
      v_comp_a1.id, 'receita', 'Tentativa FK cruzada', 'Vendas', 5000, current_date, current_date, 'Pix',
      null, null, null, null, null, null, v_cust_b1, 'Cliente Beta'
    );
  exception when foreign_key_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T5: FK cruzada entre empresas não foi bloqueada.';
  end if;
  raise notice 'OK T5: Isolamento multi-tenant e proteção contra FK cruzada OK.';

  -- --------------------------------------------------------------------------
  -- TESTE 6: MASTER sem elevação indevida, sem acesso financeiro e revogação imediata
  -- --------------------------------------------------------------------------
  v_blocked := false;
  begin
    perform public.rpc_master_operational_overview();
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T6: Usuário comum conseguiu acessar overview MASTER.';
  end if;

  -- Concede MASTER via ambiente privilegiado
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
  perform public.rpc_set_platform_master_status(v_user_master, true, 'Teste de verificação');

  perform set_config('request.jwt.claim.sub', v_user_master::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_master::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  if not public.is_platform_master() then
    raise exception 'FALHA T6: Usuário MASTER ativo não foi reconhecido.';
  end if;
  perform public.rpc_master_operational_overview();

  -- MASTER não pode marcar exercício como validado oficialmente sem informar fonte normativa
  v_blocked := false;
  begin
    perform public.rpc_master_upsert_official_fiscal_parameters(2027, 8100000, 80, 20, 7690, 8090, 8190, true, '', 'Teste');
  exception when invalid_parameter_value then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T6: Parâmetro oficial validado sem fonte normativa não foi bloqueado.';
  end if;

  -- MASTER não pode ler movimentações financeiras dos clientes
  select count(*) into v_count from public.transactions;
  if v_count <> 0 then
    raise exception 'FALHA T6: MASTER conseguiu ler lançamentos financeiros de clientes.';
  end if;

  -- Revogação IMEDIATA (mesmo mantendo o mesmo contexto JWT)
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
  perform public.rpc_set_platform_master_status(v_user_master, false, 'Revogação imediata teste');

  perform set_config('request.jwt.claim.sub', v_user_master::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_master::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  if public.is_platform_master() then
    raise exception 'FALHA T6: Revogação MASTER não teve efeito imediato.';
  end if;
  v_blocked := false;
  begin
    perform public.rpc_master_operational_overview();
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T6: Ex-MASTER ainda conseguiu executar RPC administrativa.';
  end if;
  raise notice 'OK T6: Autorização MASTER segura, sem acesso a finanças e com revogação imediata OK.';

  -- --------------------------------------------------------------------------
  -- TESTE 7: Usuário suspenso bloqueado + exportação autorizada preservada
  -- --------------------------------------------------------------------------
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
  perform public.rpc_set_platform_master_status(v_user_master, true, 'Reativa MASTER para testar suspensão');

  perform set_config('request.jwt.claim.sub', v_user_master::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_master::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.rpc_master_update_user_status(v_user_a, 'suspenso', 'Teste de suspensão');

  execute 'reset role';
  perform set_config('request.jwt.claim.sub', v_user_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  v_status := public.rpc_get_my_account_status();
  if (v_status ->> 'access_status') <> 'suspenso' then
    raise exception 'FALHA T7: rpc_get_my_account_status não retornou status suspenso.';
  end if;

  select count(*) into v_count from public.companies;
  if v_count <> 0 then
    raise exception 'FALHA T7: Usuário suspenso ainda conseguiu ler companies.';
  end if;

  select count(*) into v_count from public.transactions;
  if v_count <> 0 then
    raise exception 'FALHA T7: Usuário suspenso ainda conseguiu ler transactions.';
  end if;

  v_blocked := false;
  begin
    perform public.rpc_create_transaction(v_comp_a1.id, 'receita', 'Tentativa suspenso', 'Vendas', 1000, current_date, current_date);
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T7: Usuário suspenso conseguiu executar operação financeira.';
  end if;

  -- Procedimento autorizado de recuperação/exportação (service_role / admin SQL) funciona
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
  v_export := public.rpc_export_company_data_authorized(v_comp_a1.id, 'Solicitação formal de exportação LGPD');
  if (v_export -> 'company' ->> 'id')::uuid <> v_comp_a1.id then
    raise exception 'FALHA T7: Exportação autorizada não retornou dados da empresa.';
  end if;
  raise notice 'OK T7: Bloqueio de usuário suspenso e exportação autorizada de recuperação OK.';

  -- --------------------------------------------------------------------------
  -- TESTE 8: Exclusão controlada de empresa compatível com auditoria imutável
  -- --------------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', v_user_master::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_master::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.rpc_master_update_user_status(v_user_a, 'ativo', 'Reativação para testar exclusão');

  execute 'reset role';
  perform set_config('request.jwt.claim.sub', v_user_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user_a::text, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- Exclusão direta em audit_logs continua bloqueada
  v_blocked := false;
  begin
    delete from public.audit_logs where company_id = v_comp_a1.id;
  exception when insufficient_privilege then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'FALHA T8: DELETE direto em audit_logs não foi bloqueado.';
  end if;

  -- Exclusão via rpc_delete_company funciona sem quebrar trigger de imutabilidade
  perform public.rpc_delete_company(v_comp_a1.id, 'Encerramento de teste automatizado');
  select count(*) into v_count from public.companies where id = v_comp_a1.id;
  if v_count <> 0 then
    raise exception 'FALHA T8: Empresa não foi removida por rpc_delete_company.';
  end if;
  raise notice 'OK T8: Exclusão controlada de empresa compatível com auditoria imutável OK.';

  execute 'reset role';
  raise notice '========================================================================';
  raise notice 'SUCESSO TOTAL: Todos os testes estruturais e funcionais passaram.';
  raise notice 'Executando ROLLBACK para manter o banco de produção 100%% limpo.';
  raise notice '========================================================================';
end $$;

rollback;

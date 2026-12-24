/**
 * NEO MEI — Suíte Real de Integração HTTP e Concorrência para Staging (QA 2.0.3)
 * Arquivo: supabase/verification/002_staging_concurrency_and_http_tests.mjs
 *
 * Pré-requisitos:
 *   - Projeto Supabase de STAGING isolado (`neo-mei-staging`) com migrações 001 e 002 instaladas.
 *   - Node.js >= 22 (usa apenas `@supabase/supabase-js` já presente em package.json).
 *   - Variáveis de ambiente obrigatórias:
 *       STAGING_SUPABASE_URL
 *       STAGING_SUPABASE_ANON_KEY
 *       STAGING_SUPABASE_SERVICE_ROLE_KEY
 *
 * Trava de segurança:
 *   Recusa-se a executar se a URL corresponder ao projeto de produção.
 *
 * Execução:
 *   STAGING_SUPABASE_URL="https://<ref>.supabase.co" \
 *   STAGING_SUPABASE_ANON_KEY="<anon>" \
 *   STAGING_SUPABASE_SERVICE_ROLE_KEY="<service_role>" \
 *   node supabase/verification/002_staging_concurrency_and_http_tests.mjs
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const PRODUCTION_REF = 'vyqwkhrarxpkzggzlorq';

const url = (process.env.STAGING_SUPABASE_URL || '').trim();
const anonKey = (process.env.STAGING_SUPABASE_ANON_KEY || '').trim();
const serviceKey = (process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '').trim();

if (!url || !anonKey || !serviceKey) {
  console.error(
    'ERRO: Informe STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY e STAGING_SUPABASE_SERVICE_ROLE_KEY.'
  );
  process.exit(1);
}

if (url.includes(PRODUCTION_REF)) {
  console.error(
    'BLOQUEADO POR SEGURANÇA: Esta suíte NUNCA deve ser executada contra o projeto de produção!'
  );
  process.exit(1);
}

const admin = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function createUserClient() {
  return createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function key(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

const runTag = crypto.randomBytes(4).toString('hex');
const createdUserIds = [];

async function createAndSignInUser(label) {
  const email = `staging.qa203.${label}.${runTag}@neomei.test`;
  const password = `Qa203!${crypto.randomBytes(8).toString('hex')}`;
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `Staging QA203 ${label}` },
  });
  if (createErr || !created.user) {
    throw new Error(`Falha ao criar usuário ${label}: ${createErr?.message}`);
  }
  createdUserIds.push(created.user.id);

  const client = createUserClient();
  const { data: signInData, error: signInErr } = await client.auth.signInWithPassword({
    email,
    password,
  });
  if (signInErr || !signInData.session) {
    throw new Error(`Falha ao autenticar ${label}: ${signInErr?.message}`);
  }
  return { user: created.user, client, email };
}

async function cleanup() {
  for (const uid of createdUserIds) {
    try {
      // Remove empresas do usuário via service_role permitindo cascata controlada
      const { data: companies } = await admin
        .from('companies')
        .select('id')
        .eq('owner_user_id', uid);
      for (const comp of companies || []) {
        await admin.from('companies').delete().eq('id', comp.id);
      }
      await admin.from('platform_admins').delete().eq('user_id', uid);
      await admin.auth.admin.deleteUser(uid);
    } catch (err) {
      console.warn(`Aviso na limpeza do usuário ${uid}:`, err?.message || err);
    }
  }
}

async function run() {
  const today = new Date().toISOString().slice(0, 10);
  console.log(`Iniciando suíte real de staging QA 2.0.3 (tag=${runTag}) em ${url}`);

  const userA = await createAndSignInUser('clienta');
  const userB = await createAndSignInUser('clientb');
  const master = await createAndSignInUser('master');

  // Promove usuário MASTER efêmero via service_role
  const { error: masterGrantErr } = await admin.rpc('rpc_set_platform_master_status', {
    p_user_id: master.user.id,
    p_active: true,
    p_note: `Staging QA 2.0.3 (${runTag})`,
  });
  assert.equal(masterGrantErr, null, `Falha ao promover MASTER: ${masterGrantErr?.message}`);

  // 1. Onboarding concorrente (mesma chave em paralelo) -> apenas 1 empresa criada
  const onbKeyA = key('stg-onb-a');
  const [onb1, onb2] = await Promise.all([
    userA.client.rpc('rpc_complete_company_onboarding', {
      p_trade_name: `Empresa Staging A ${runTag}`,
      p_business_segment: 'Comércio e Serviços',
      p_owner_name: 'Cliente A',
      p_activity_type: 'comercio_servicos',
      p_opening_balance_cents: 1000000,
      p_opening_balance_date: today,
      p_primary_color: '#7C3AED',
      p_reference_year: 2027,
      p_idempotency_key: onbKeyA,
    }),
    userA.client.rpc('rpc_complete_company_onboarding', {
      p_trade_name: `Empresa Staging A ${runTag}`,
      p_business_segment: 'Comércio e Serviços',
      p_owner_name: 'Cliente A',
      p_activity_type: 'comercio_servicos',
      p_opening_balance_cents: 1000000,
      p_opening_balance_date: today,
      p_primary_color: '#7C3AED',
      p_reference_year: 2027,
      p_idempotency_key: onbKeyA,
    }),
  ]);
  assert.equal(onb1.error, null, `Onboarding A1 falhou: ${onb1.error?.message}`);
  assert.equal(onb2.error, null, `Onboarding A2 falhou: ${onb2.error?.message}`);
  assert.equal(onb1.data.id, onb2.data.id, 'Onboarding paralelo com mesma chave deve deduplicar');
  const companyAId = onb1.data.id;

  const onbB = await userB.client.rpc('rpc_complete_company_onboarding', {
    p_trade_name: `Empresa Staging B ${runTag}`,
    p_business_segment: 'Serviços',
    p_owner_name: 'Cliente B',
    p_activity_type: 'servicos',
    p_opening_balance_cents: 50000,
    p_opening_balance_date: today,
    p_primary_color: '#0F766E',
    p_reference_year: 2027,
    p_idempotency_key: key('stg-onb-b'),
  });
  assert.equal(onbB.error, null, `Onboarding B falhou: ${onbB.error?.message}`);
  console.log('OK [1]: Onboarding concorrente deduplicado e tenants A/B criados.');

  // 2. DEFECT-03: Concorrência real em `customers.total_billed_cents` (10 receitas paralelas)
  const { data: custA, error: custErr } = await userA.client
    .from('customers')
    .insert({ company_id: companyAId, name: 'Cliente Concorrencia', status: 'ativo' })
    .select('*')
    .single();
  assert.equal(custErr, null, `Falha ao criar cliente: ${custErr?.message}`);

  const parallelCount = 10;
  const amountEachCents = 12345;
  const parallelRevs = await Promise.all(
    Array.from({ length: parallelCount }, (_, i) =>
      userA.client.rpc('rpc_create_transaction', {
        p_company_id: companyAId,
        p_type: 'receita',
        p_description: `Receita Concorrente ${i + 1}`,
        p_category: 'Serviços',
        p_amount_cents: amountEachCents,
        p_competence_date: today,
        p_due_date: today,
        p_payment_method: 'Pix',
        p_customer_id: custA.id,
        p_customer_name: custA.name,
        p_activity_bucket: 'servicos',
        p_idempotency_key: key(`stg-conc-rev-${i}`),
      })
    )
  );
  for (const res of parallelRevs) {
    assert.equal(res.error, null, `Erro em receita concorrente: ${res.error?.message}`);
  }
  const { data: custAfterConc } = await userA.client
    .from('customers')
    .select('total_billed_cents')
    .eq('id', custA.id)
    .single();
  assert.equal(
    Number(custAfterConc.total_billed_cents),
    parallelCount * amountEachCents,
    'DEFECT-03: total_billed_cents perdeu atualização sob 10 receitas simultâneas!'
  );
  console.log('OK [2]: DEFECT-03 validado sob 10 requisições HTTP paralelas (0 lost updates).');

  // 3. DEFECT-06: Contenção concorrente real de estoque (stock=5, 2 vendas simultâneas de 4 un)
  const { data: prod1, error: prod1Err } = await userA.client
    .from('catalog_items')
    .insert({
      company_id: companyAId,
      type: 'produto',
      sku: `STK1-${runTag}`,
      name: 'Produto Concorrencia 1',
      category: 'Vendas',
      unit: 'un',
      unit_cost_cents: 1000,
      sale_price_cents: 3000,
      track_stock: true,
      stock_quantity: 5,
      min_stock: 1,
      active: true,
    })
    .select('*')
    .single();
  assert.equal(prod1Err, null, `Falha ao criar produto 1: ${prod1Err?.message}`);

  const { data: prod2, error: prod2Err } = await userA.client
    .from('catalog_items')
    .insert({
      company_id: companyAId,
      type: 'produto',
      sku: `STK2-${runTag}`,
      name: 'Produto Concorrencia 2',
      category: 'Vendas',
      unit: 'un',
      unit_cost_cents: 1000,
      sale_price_cents: 2500,
      track_stock: true,
      stock_quantity: 10,
      min_stock: 1,
      active: true,
    })
    .select('*')
    .single();
  assert.equal(prod2Err, null, `Falha ao criar produto 2: ${prod2Err?.message}`);

  const [saleRaceA, saleRaceB] = await Promise.all([
    userA.client.rpc('rpc_create_transaction', {
      p_company_id: companyAId,
      p_type: 'receita',
      p_description: 'Corrida Estoque A',
      p_category: 'Vendas',
      p_amount_cents: 12000,
      p_competence_date: today,
      p_due_date: today,
      p_payment_method: 'Pix',
      p_catalog_item_id: prod1.id,
      p_catalog_item_name: prod1.name,
      p_quantity: 4,
      p_unit_price_cents: 3000,
      p_activity_bucket: 'comercio',
      p_idempotency_key: key('stg-race-a'),
    }),
    userA.client.rpc('rpc_create_transaction', {
      p_company_id: companyAId,
      p_type: 'receita',
      p_description: 'Corrida Estoque B',
      p_category: 'Vendas',
      p_amount_cents: 12000,
      p_competence_date: today,
      p_due_date: today,
      p_payment_method: 'Pix',
      p_catalog_item_id: prod1.id,
      p_catalog_item_name: prod1.name,
      p_quantity: 4,
      p_unit_price_cents: 3000,
      p_activity_bucket: 'comercio',
      p_idempotency_key: key('stg-race-b'),
    }),
  ]);
  const raceSuccesses = [saleRaceA, saleRaceB].filter((r) => !r.error);
  const raceFailures = [saleRaceA, saleRaceB].filter((r) => Boolean(r.error));
  assert.equal(raceSuccesses.length, 1, 'Exatamente 1 venda de 4 un em estoque 5 deve vencer');
  assert.equal(raceFailures.length, 1, 'Exatamente 1 venda concorrente deve falhar por estoque insuficiente');
  assert.match(raceFailures[0].error.message, /estoque insuficiente/i);

  const { data: prod1AfterRace } = await userA.client
    .from('catalog_items')
    .select('stock_quantity')
    .eq('id', prod1.id)
    .single();
  assert.equal(Number(prod1AfterRace.stock_quantity), 1, 'Estoque final após corrida deve ser exatamente 1');

  // Update troca de produto (prod1 4un -> prod2 3un) + cancelamento devolve prod2
  const winningTxId = raceSuccesses[0].data.id;
  const swapRes = await userA.client.rpc('rpc_update_transaction', {
    p_company_id: companyAId,
    p_transaction_id: winningTxId,
    p_patch: {
      catalog_item_id: prod2.id,
      catalog_item_name: prod2.name,
      quantity: 3,
      amount_cents: 7500,
    },
    p_idempotency_key: key('stg-swap'),
  });
  assert.equal(swapRes.error, null, `Troca de produto falhou: ${swapRes.error?.message}`);

  const { data: prod1AfterSwap } = await userA.client.from('catalog_items').select('stock_quantity').eq('id', prod1.id).single();
  const { data: prod2AfterSwap } = await userA.client.from('catalog_items').select('stock_quantity').eq('id', prod2.id).single();
  assert.equal(Number(prod1AfterSwap.stock_quantity), 5);
  assert.equal(Number(prod2AfterSwap.stock_quantity), 7);

  const cancelKey = key('stg-cancel');
  const [c1, c2] = await Promise.all([
    userA.client.rpc('rpc_cancel_transaction', {
      p_company_id: companyAId,
      p_transaction_id: winningTxId,
      p_reason: 'Cancelamento concorrente staging',
      p_idempotency_key: cancelKey,
    }),
    userA.client.rpc('rpc_cancel_transaction', {
      p_company_id: companyAId,
      p_transaction_id: winningTxId,
      p_reason: 'Cancelamento concorrente staging',
      p_idempotency_key: cancelKey,
    }),
  ]);
  assert.equal(c1.error, null, `Cancelamento 1 falhou: ${c1.error?.message}`);
  assert.equal(c2.error, null, `Cancelamento 2 falhou: ${c2.error?.message}`);
  const { data: prod2AfterCancel } = await userA.client.from('catalog_items').select('stock_quantity').eq('id', prod2.id).single();
  assert.equal(Number(prod2AfterCancel.stock_quantity), 10, 'Cancelamento concorrente deve devolver estoque 1x apenas');
  console.log('OK [3]: DEFECT-06 validado (corrida de estoque, troca de produto e cancelamento concorrente).');

  // 4. DEFECT-07 + DEFECT-04: Reconciliação de idempotência e isolamento cross-tenant via HTTP
  const ownCheck = await userA.client.rpc('rpc_check_idempotency_status', {
    p_operation: 'cancel_transaction',
    p_idempotency_key: cancelKey,
  });
  assert.equal(ownCheck.error, null);
  assert.equal(ownCheck.data.found, true);
  assert.equal(ownCheck.data.status, 'completed');

  const crossCheck = await userB.client.rpc('rpc_check_idempotency_status', {
    p_operation: 'cancel_transaction',
    p_idempotency_key: cancelKey,
  });
  assert.equal(crossCheck.error, null);
  assert.equal(crossCheck.data.found, false, 'Cliente B NÃO pode enxergar chave de idempotência do Cliente A');

  const crossRead = await userB.client.from('transactions').select('id').eq('company_id', companyAId);
  assert.equal(crossRead.error, null);
  assert.equal(crossRead.data.length, 0, 'Cliente B NÃO pode ler lançamentos da Empresa A');

  const crossDelete = await userB.client.rpc('rpc_delete_transaction', {
    p_company_id: companyAId,
    p_transaction_id: parallelRevs[0].data.id,
    p_idempotency_key: key('stg-cross-del'),
  });
  assert.ok(crossDelete.error, 'Cliente B NÃO pode excluir lançamento da Empresa A');
  console.log('OK [4]: DEFECT-07 (reconciliação) e DEFECT-04 (isolamento cross-tenant HTTP) validados.');

  // 5. PostgREST UPSERT real em company_fiscal_references_by_year e irpf_year_records
  const fiscalUpsert1 = await userA.client.from('company_fiscal_references_by_year').upsert(
    {
      company_id: companyAId,
      reference_year: 2027,
      annual_revenue_limit_cents: 8100000,
      alert_threshold_percent: 82,
      das_due_day: 20,
      estimated_monthly_das_cents: 8190,
      custom_note: 'Upsert staging 1',
    },
    { onConflict: 'company_id,reference_year' }
  );
  assert.equal(fiscalUpsert1.error, null, `Upsert fiscal falhou: ${fiscalUpsert1.error?.message}`);

  const irpfUpsert1 = await userA.client.from('irpf_year_records').upsert(
    {
      company_id: companyAId,
      year: 2027,
      owner_withdrawals_cents: 120000,
      profit_distributions_cents: 80000,
      has_formal_accounting: false,
      questionnaire_answers: {},
      document_checklist: {},
      dasn_checklist: {},
      notes: 'Upsert IRPF staging 1',
    },
    { onConflict: 'company_id,year' }
  );
  assert.equal(irpfUpsert1.error, null, `Upsert IRPF falhou: ${irpfUpsert1.error?.message}`);
  console.log('OK [5]: PostgREST UPSERT validado em company_fiscal_references_by_year e irpf_year_records.');

  // 6. DEFECT-02 / BUG-003: Fluxo MASTER (suporte, status empresa, suspensão e reativação)
  const suspendRes = await master.client.rpc('rpc_master_update_user_status', {
    p_target_user_id: userB.user.id,
    p_access_status: 'suspenso',
    p_reason: 'Homologação staging QA 2.0.3',
  });
  assert.equal(suspendRes.error, null, `MASTER suspender falhou: ${suspendRes.error?.message}`);

  const suspendedRead = await userB.client.from('platform_settings').select('*');
  assert.equal(suspendedRead.error, null);
  assert.equal(suspendedRead.data.length, 0, 'Usuário suspenso não deve ler platform_settings');

  const reactivateRes = await master.client.rpc('rpc_master_update_user_status', {
    p_target_user_id: userB.user.id,
    p_access_status: 'ativo',
    p_reason: 'Reativação staging QA 2.0.3',
  });
  assert.equal(reactivateRes.error, null, `MASTER reativar falhou: ${reactivateRes.error?.message}`);
  console.log('OK [6]: Fluxo MASTER (rpc_master_update_user_status + suspensão/reativação) validado.');

  console.log('========================================================================');
  console.log('SUCESSO TOTAL: Suíte real de integração e concorrência (neo-mei-staging) aprovada.');
  console.log('========================================================================');
}

run()
  .catch((err) => {
    console.error('FALHA NA SUÍTE DE STAGING:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
  });

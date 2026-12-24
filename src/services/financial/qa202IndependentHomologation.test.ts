import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  IdempotencyRetentionExpiredError,
  IdempotentSubmissionController,
  createIdempotencyKey,
  type IdempotencyStorageLike,
} from './idempotencyController';
import { DemoStorageRepository } from '../persistence/DemoStorageRepository';
import {
  buildCsvContent,
  formatCsvMoney,
  sanitizeCsvCell,
} from '../export/exportService';
import { formatBRL } from '../../domain/formatters';
import {
  calculateAnnualRevenueReport,
  calculatePeriodFinancialSummary,
  getTransactionPaidAmount,
  getTransactionRemainingAmount,
} from '../../domain/financialRules';
import type { FinancialTransaction } from '../../types/domain';

function createMemoryStorage(): IdempotencyStorageLike & { dump: () => Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };
  (globalThis as unknown as { window?: { localStorage: Storage } }).window = {
    localStorage: storage as unknown as Storage,
  };
  return store;
}

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

function normalizeLineEndingsToLf(content: string): string {
  return content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function sha256NormalizedLf(content: string): string {
  return crypto
    .createHash('sha256')
    .update(normalizeLineEndingsToLf(content), 'utf8')
    .digest('hex');
}

const HOMOLOGATED_SQL_SHA256: Readonly<Record<string, string>> = {
  'supabase/migrations/001_neo_mei_initial_schema.sql':
    '80505921e9449f9b6d1f3d3d69740c7d9e6a16e883ec9e506453e596dc61a9bf',
  'supabase/migrations/002_qa2_phase1_security_integrity.sql':
    '544a65b5966b3fb3725fde4d0f13b7f4613d1ff8a9ab3ac6cfc147c68f9da210',
  'supabase/rollbacks/002_rollback.sql':
    'd88b21c8b85d8845343183a607415998c3d197796a5f86ce814f0ec4bfaaae8d',
  'supabase/verification/001_post_install_checks.sql':
    'be5dd2b824ef76652dd5054c7c7cb4e7d6436699dcdf08988933aca1a5dc5707',
  'supabase/verification/002_phase1_post_install_checks.sql':
    'f71a295a1e0ba177cdda0f49df945bec6fe688d0aa4fb775e82b05bdf25af00d',
};

/**
 * Remove comentários SQL (`-- ...` e `/* ... *\/`, incluindo blocos aninhados do PostgreSQL)
 * após normalizar quebras de linha CRLF/CR para LF, preservando literais entre aspas simples
 * e identificadores entre aspas duplas. Comentários de bloco são substituídos por espaço para
 * impedir concatenação indevida de tokens (ex.: `DROP/*x*\/TABLE` continua sendo detectado).
 */
function stripSqlComments(sql: string): string {
  const input = normalizeLineEndingsToLf(sql);
  const out: string[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    // String literal SQL ('...' com escape '')
    if (ch === "'") {
      out.push(ch);
      i += 1;
      while (i < input.length) {
        out.push(input[i]);
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            out.push("'");
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Identificador SQL ("..." com escape "")
    if (ch === '"') {
      out.push(ch);
      i += 1;
      while (i < input.length) {
        out.push(input[i]);
        if (input[i] === '"') {
          if (input[i + 1] === '"') {
            out.push('"');
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Comentário de linha (-- até \n ou EOF)
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < input.length && input[i] !== '\n') {
        i += 1;
      }
      if (i < input.length && input[i] === '\n') {
        out.push('\n');
        i += 1;
      }
      continue;
    }

    // Comentário de bloco (/* ... */ com suporte a aninhamento PostgreSQL)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < input.length && depth > 0) {
        if (input[i] === '/' && input[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (input[i] === '*' && input[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      out.push(' ');
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

function containsExecutableDropTable(sql: string): boolean {
  return /\bdrop\s+table\b/i.test(stripSqlComments(sql));
}

// ============================================================================
// QA 2.0.3 — SUÍTE DE REGRESSÃO E HOMOLOGAÇÃO DOS 9 DEFEITOS CORRIGIDOS
// Valida de forma executável a correção integral de DEFECT-01 a DEFECT-09
// nas camadas UI, AppContext, Repositories, CSV e scripts SQL (002 + Checks + Rollback).
// ============================================================================

test('QA 2.0.3 [DEFECT-01 / P0 CORRIGIDO]: estorno envia reversalDate ISO válida e idempotencyKey tipada em UI, AppContext e Repositories', async () => {
  const ledgerSrc = readRepoFile('src/pages/client/TransactionsLedgerPage.tsx');
  const appCtxSrc = readRepoFile('src/contexts/AppContext.tsx');
  const supaRepoSrc = readRepoFile('src/services/persistence/SupabaseRepository.ts');

  // 1. UI não chama mais reverseTransactionSettlement com 4 argumentos posicionais invertidos
  assert.doesNotMatch(
    ledgerSrc,
    /reverseTransactionSettlement\(\s*reversalPrompt\.txId,\s*reversalPrompt\.settlementId,\s*reason,\s*idempotencyKey\s*\)/
  );
  assert.match(
    ledgerSrc,
    /reverseTransactionSettlement\(\s*reversalPrompt\.txId,\s*reversalPrompt\.settlementId,\s*reason,\s*\{\s*reversalDate:\s*todayIso,\s*idempotencyKey,?\s*\}\s*\)/
  );

  // 2. AppContext e SupabaseRepository aceitam objeto tipado e validam formato ISO YYYY-MM-DD
  assert.match(appCtxSrc, /ReverseSettlementOptions/);
  assert.match(supaRepoSrc, /ReverseSettlementOptions/);
  assert.match(supaRepoSrc, /\\d\{4\}-\\d\{2\}-\\d\{2\}/);
  assert.match(supaRepoSrc, /Data de estorno inválida/);

  // 3. Regressão em tempo de execução no DemoStorageRepository
  installMemoryLocalStorage();
  const repo = new DemoStorageRepository();
  const company = (await repo.listCompanies())[0];
  const tx = await repo.addTransaction(
    company.id,
    {
      type: 'despesa',
      description: 'Teste Estorno QA 2.0.3',
      category: 'Despesas Operacionais',
      amount: 100,
      date: '2027-03-10',
      dueDate: '2027-03-10',
      status: 'pendente',
      paymentMethod: 'Pix',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-rev-create')
  );
  const settled = await repo.recordTransactionSettlement(
    company.id,
    tx.id,
    { amount: 100, date: '2027-03-10', paymentMethod: 'Pix' },
    createIdempotencyKey('qa203-rev-settle')
  );
  const settlementId = settled.settlements![0].id;
  const uiIdemKey = 'tx-reverse-550e8400-e29b-41d4-a716-446655440000';

  // Chamada com string inválida (como uma chave de idempotência passada por engano) é rejeitada
  await assert.rejects(
    repo.reverseTransactionSettlement(
      company.id,
      tx.id,
      settlementId,
      'Estorno inválido',
      uiIdemKey
    ),
    /Data de estorno inválida/i
  );

  // Chamada correta com objeto tipado grava data ISO válida e aplica idempotência real
  const reversed = await repo.reverseTransactionSettlement(
    company.id,
    tx.id,
    settlementId,
    'Estorno homologado QA 2.0.3',
    { reversalDate: '2027-03-15', idempotencyKey: uiIdemKey }
  );
  const reversalEntry = reversed.settlements!.find((s) => s.isReversal);
  assert.ok(reversalEntry);
  assert.equal(reversalEntry.date, '2027-03-15');
  assert.equal(reversed.status, 'atrasado' === reversed.status ? 'atrasado' : 'pendente');

  // Replay idempotente com a mesma chave devolve o mesmo resultado sem erro de estorno duplicado
  const reversedReplay = await repo.reverseTransactionSettlement(
    company.id,
    tx.id,
    settlementId,
    'Estorno homologado QA 2.0.3',
    { reversalDate: '2027-03-15', idempotencyKey: uiIdemKey }
  );
  assert.equal(
    reversedReplay.settlements!.filter((s) => s.isReversal).length,
    1,
    'Replay idempotente do estorno não deve duplicar lançamento de estorno'
  );
});

test('QA 2.0.3 [DEFECT-02 / P1 CORRIGIDO]: 002_phase1_post_install_checks.sql usa exclusivamente rpc_master_update_user_status', () => {
  const sql001 = readRepoFile('supabase/migrations/001_neo_mei_initial_schema.sql');
  const sql002 = readRepoFile('supabase/migrations/002_qa2_phase1_security_integrity.sql');
  const checks002 = readRepoFile('supabase/verification/002_phase1_post_install_checks.sql');

  assert.match(sql001, /create or replace function public\.rpc_master_update_user_status\(/i);
  assert.doesNotMatch(sql001, /rpc_master_set_user_access_status/i);
  assert.doesNotMatch(sql002, /rpc_master_set_user_access_status/i);
  assert.doesNotMatch(checks002, /rpc_master_set_user_access_status/i);

  const validCalls = checks002.match(/public\.rpc_master_update_user_status\(/g) ?? [];
  assert.equal(validCalls.length, 2, 'Suspensão e reativação devem chamar rpc_master_update_user_status');
});

test('QA 2.0.3 [DEFECT-03 / P1 CORRIGIDO]: _recalculate_customer_total_billed trava customers FOR UPDATE antes do SUM e trigger ordena locks determinísticamente', () => {
  const sql002 = readRepoFile('supabase/migrations/002_qa2_phase1_security_integrity.sql');
  const fnMatch = sql002.match(
    /create or replace function public\._recalculate_customer_total_billed[\s\S]*?\$\$;/i
  );
  assert.ok(fnMatch, 'Função _recalculate_customer_total_billed não encontrada na 002');
  const fnBody = fnMatch[0];

  const forUpdateIdx = fnBody.search(/from public\.customers c[\s\S]*?for update;/i);
  const sumIdx = fnBody.search(/select coalesce\(sum\(t\.amount_cents\), 0\)/i);
  assert.ok(forUpdateIdx >= 0, 'FOR UPDATE em public.customers ausente');
  assert.ok(sumIdx > forUpdateIdx, 'FOR UPDATE em public.customers deve ocorrer ANTES do SELECT SUM(...)');

  const trgMatch = sql002.match(
    /create or replace function public\.trg_sync_customer_total_billed[\s\S]*?\$\$;/i
  );
  assert.ok(trgMatch);
  assert.match(
    trgMatch[0],
    /\(old\.company_id::text,\s*old\.customer_id::text\)\s*<\s*\(new\.company_id::text,\s*new\.customer_id::text\)/i,
    'Trigger deve ordenar locks de dois clientes determinísticamente para prevenir deadlocks'
  );
});

test('QA 2.0.3 [DEFECT-04 / P1 CORRIGIDO]: 002_phase1_post_install_checks.sql usa IS DISTINCT FROM, checa privilégios positivos/negativos e valida isolamento cross-tenant com v_user_b', () => {
  const checks002 = readRepoFile('supabase/verification/002_phase1_post_install_checks.sql');

  // Nenhuma asserção `if ... <> ... then` vulnerável a NULL permanece no script
  assert.doesNotMatch(checks002, /\bif\b[^\n;]*<>/i);
  assert.match(checks002, /is distinct from/i);

  // Checagens positivas e negativas de privilégios por coluna
  assert.match(checks002, /v_missing_company_cols/i);
  assert.match(checks002, /v_missing_customer_upd_cols/i);
  assert.match(checks002, /v_missing_customer_ins_cols/i);
  assert.match(checks002, /v_missing_profile_cols/i);
  assert.match(checks002, /v_exposed_internals/i);

  // Segundo cliente independente `v_user_b` com testes cross-tenant em tabelas e RPCs
  assert.match(checks002, /\bv_user_b\b/i);
  assert.match(checks002, /FALHA T5: Cliente B visualizou lançamentos do Cliente A/i);
  assert.match(checks002, /Vazamento cross-tenant em rpc_check_idempotency_status/i);
});

test('QA 2.0.3 [DEFECT-05 / P2 CORRIGIDO]: hash SHA-256 de rpc_create_transaction inclui 100% dos parâmetros persistidos', () => {
  const sql002 = readRepoFile('supabase/migrations/002_qa2_phase1_security_integrity.sql');
  const fnMatch = sql002.match(
    /create or replace function public\.rpc_create_transaction[\s\S]*?return v_response;\s*end;\s*\$\$;/i
  );
  assert.ok(fnMatch);
  const fnBody = fnMatch[0];

  const payloadMatch = fnBody.match(/v_payload := jsonb_build_object\([\s\S]*?\);/i);
  assert.ok(payloadMatch);
  const payloadBlock = payloadMatch[0];

  assert.match(payloadBlock, /'catalog_item_name'/);
  assert.match(payloadBlock, /'customer_name'/);
  assert.match(payloadBlock, /'initial_settlement_notes'/);
});

test('QA 2.0.3 [DEFECT-06 / P2 CORRIGIDO]: ciclo de vida completo de estoque bloqueia insuficiente, preserva serviços/não-controlados e concilia create/update/cancel/delete sem dupla movimentação', async () => {
  // 1. Verificação SQL 002: sem greatest(0, ...) silencioso e presente em create/update/cancel/delete
  const sql002 = readRepoFile('supabase/migrations/002_qa2_phase1_security_integrity.sql');
  assert.doesNotMatch(sql002, /greatest\(0,\s*coalesce\(stock_quantity/i);
  assert.match(sql002, /Estoque insuficiente para o produto/i);
  const transitionCalls = sql002.match(/:=\s*public\._apply_atomic_stock_transition\(/g) ?? [];
  assert.equal(transitionCalls.length, 4, 'Deve ser chamado em create, update, cancel e delete');

  // 2. Verificação em execução no DemoStorageRepository
  installMemoryLocalStorage();
  const repo = new DemoStorageRepository();
  const company = (await repo.listCompanies())[0];

  const prodA = await repo.addCatalogItem(company.id, {
    type: 'produto',
    name: 'Produto A QA 2.0.3',
    sku: 'QA203-A',
    category: 'Vendas',
    unit: 'un',
    unitCost: 20,
    salePrice: 50,
    trackStock: true,
    stockQuantity: 5,
    minStock: 1,
    active: true,
    isDemoData: true,
  });
  const prodB = await repo.addCatalogItem(company.id, {
    type: 'produto',
    name: 'Produto B QA 2.0.3',
    sku: 'QA203-B',
    category: 'Vendas',
    unit: 'un',
    unitCost: 15,
    salePrice: 40,
    trackStock: true,
    stockQuantity: 8,
    minStock: 1,
    active: true,
    isDemoData: true,
  });
  const serviceItem = await repo.addCatalogItem(company.id, {
    type: 'servico',
    name: 'Consultoria QA 2.0.3',
    sku: 'QA203-SRV',
    category: 'Serviços',
    unit: 'h',
    unitCost: 0,
    salePrice: 120,
    trackStock: false,
    stockQuantity: 0,
    minStock: 0,
    active: true,
    isDemoData: true,
  });
  const untrackedProd = await repo.addCatalogItem(company.id, {
    type: 'produto',
    name: 'Produto Sob Encomenda QA 2.0.3',
    sku: 'QA203-UNTRK',
    category: 'Vendas',
    unit: 'un',
    unitCost: 10,
    salePrice: 30,
    trackStock: false,
    stockQuantity: 0,
    minStock: 0,
    active: true,
    isDemoData: true,
  });

  // Estoque insuficiente (5 disponíveis, pede 6) -> BLOQUEADO sem criar venda nem zerar estoque
  await assert.rejects(
    repo.addTransaction(
      company.id,
      {
        type: 'receita',
        description: 'Venda acima do estoque',
        category: 'Vendas',
        catalogItemId: prodA.id,
        catalogItemName: prodA.name,
        quantity: 6,
        unitPrice: 50,
        amount: 300,
        date: '2027-03-12',
        dueDate: '2027-03-12',
        status: 'pendente',
        paymentMethod: 'Pix',
        activityBucket: 'comercio',
        isDemoData: true,
      },
      createIdempotencyKey('qa203-overstock')
    ),
    /Estoque insuficiente/i
  );
  let ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodA.id)!.stockQuantity, 5);

  // Serviços e produtos sem trackStock continuam aceitos sem restrição de estoque
  await repo.addTransaction(
    company.id,
    {
      type: 'receita',
      description: 'Serviço 10h',
      category: 'Serviços',
      catalogItemId: serviceItem.id,
      catalogItemName: serviceItem.name,
      quantity: 10,
      amount: 1200,
      date: '2027-03-12',
      dueDate: '2027-03-12',
      status: 'pendente',
      paymentMethod: 'Pix',
      activityBucket: 'servicos',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-srv')
  );
  await repo.addTransaction(
    company.id,
    {
      type: 'receita',
      description: 'Sob Encomenda 4un',
      category: 'Vendas',
      catalogItemId: untrackedProd.id,
      catalogItemName: untrackedProd.name,
      quantity: 4,
      amount: 120,
      date: '2027-03-12',
      dueDate: '2027-03-12',
      status: 'pendente',
      paymentMethod: 'Pix',
      activityBucket: 'comercio',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-untrk')
  );

  // Venda válida de 3 un de prodA -> estoque cai de 5 para 2
  const sale = await repo.addTransaction(
    company.id,
    {
      type: 'receita',
      description: 'Venda 3x A',
      category: 'Vendas',
      catalogItemId: prodA.id,
      catalogItemName: prodA.name,
      quantity: 3,
      unitPrice: 50,
      amount: 150,
      date: '2027-03-12',
      dueDate: '2027-03-12',
      status: 'pendente',
      paymentMethod: 'Pix',
      activityBucket: 'comercio',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-sale-a')
  );
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodA.id)!.stockQuantity, 2);

  // Update aumenta qtd 3 -> 4 (estoque 2 -> 1)
  await repo.updateTransaction(
    company.id,
    sale.id,
    { quantity: 4, amount: 200 },
    createIdempotencyKey('qa203-upd-inc')
  );
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodA.id)!.stockQuantity, 1);

  // Update tenta aumentar 4 -> 7 (precisa +3, só tem 1) -> bloqueado, estoque permanece 1
  await assert.rejects(
    repo.updateTransaction(
      company.id,
      sale.id,
      { quantity: 7, amount: 350 },
      createIdempotencyKey('qa203-upd-over')
    ),
    /Estoque insuficiente/i
  );
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodA.id)!.stockQuantity, 1);

  // Update reduz qtd 4 -> 2 (estoque 1 -> 3)
  await repo.updateTransaction(
    company.id,
    sale.id,
    { quantity: 2, amount: 100 },
    createIdempotencyKey('qa203-upd-dec')
  );
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodA.id)!.stockQuantity, 3);

  // Update troca produto A (2 un) -> produto B (3 un): A volta para 5, B cai de 8 para 5
  await repo.updateTransaction(
    company.id,
    sale.id,
    { catalogItemId: prodB.id, catalogItemName: prodB.name, quantity: 3, amount: 120 },
    createIdempotencyKey('qa203-upd-swap')
  );
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodA.id)!.stockQuantity, 5);
  assert.equal(ws.catalog.find((i) => i.id === prodB.id)!.stockQuantity, 5);

  // Cancelamento devolve 3 un para prodB (5 -> 8); replay e recancelamento NÃO devolvem 2x
  const cancelKey = createIdempotencyKey('qa203-cancel-b');
  await repo.cancelTransaction(company.id, sale.id, 'Pedido desistido', cancelKey);
  await repo.cancelTransaction(company.id, sale.id, 'Pedido desistido', cancelKey);
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodB.id)!.stockQuantity, 8);

  await assert.rejects(
    repo.cancelTransaction(company.id, sale.id, 'Recancelar', createIdempotencyKey('qa203-cancel-2')),
    /já se encontra cancelado/i
  );
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodB.id)!.stockQuantity, 8);

  // Exclusão de nova venda pendente devolve estoque 1x (inclusive em replay)
  const saleDel = await repo.addTransaction(
    company.id,
    {
      type: 'receita',
      description: 'Venda para excluir',
      category: 'Vendas',
      catalogItemId: prodA.id,
      catalogItemName: prodA.name,
      quantity: 2,
      unitPrice: 50,
      amount: 100,
      date: '2027-03-13',
      dueDate: '2027-03-13',
      status: 'pendente',
      paymentMethod: 'Pix',
      activityBucket: 'comercio',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-sale-del-create')
  );
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodA.id)!.stockQuantity, 3);

  const delKey = createIdempotencyKey('qa203-sale-del');
  await repo.deleteTransaction(company.id, saleDel.id, delKey);
  await repo.deleteTransaction(company.id, saleDel.id, delKey);
  ws = (await repo.getCompanyWorkspace(company.id))!;
  assert.equal(ws.catalog.find((i) => i.id === prodA.id)!.stockQuantity, 5);
});

test('QA 2.0.3 [DEFECT-07 / P2 CORRIGIDO]: pendência com resultado desconhecido sobrevive > 5 min, reconcilia com servidor e normaliza campos voláteis no Demo', async () => {
  installMemoryLocalStorage();
  const sharedStorage = createMemoryStorage();
  let currentTime = 1_700_000_000_000;
  const repo = new DemoStorageRepository();
  const company = (await repo.listCompanies())[0];

  const txPayload = {
    type: 'receita' as const,
    description: 'Venda Resposta Perdida QA 2.0.3',
    category: 'Prestação de Serviços',
    amount: 320,
    date: '2027-03-15',
    dueDate: '2027-03-15',
    status: 'pendente' as const,
    paymentMethod: 'Pix' as const,
    activityBucket: 'servicos' as const,
    isDemoData: true,
  };

  const controller1 = new IdempotentSubmissionController('tx-form', {
    storage: sharedStorage,
    now: () => currentTime,
  });

  // 1. Servidor grava com sucesso mas resposta se perde (HTTP 504)
  let originalKey = '';
  await assert.rejects(
    controller1.execute(txPayload, async (idemKey) => {
      originalKey = idemKey;
      await repo.addTransaction(company.id, txPayload, idemKey);
      throw new Error('HTTP 504 Gateway Timeout após commit');
    }),
    /504/
  );

  // 2. Avança 45 MINUTOS (muito além dos antigos 5 min) e simula reload de página (novo controller)
  currentTime += 45 * 60 * 1000;
  const controllerAfterReload = new IdempotentSubmissionController('tx-form', {
    storage: sharedStorage,
    now: () => currentTime,
  });

  // A chave pendente NÃO foi rotacionada silenciosamente
  assert.equal(controllerAfterReload.resolveKeyForPayload(txPayload), originalKey);

  // 3. Reconciliação consulta o repositório (rpc_check_idempotency_status equivalente) e confirma conclusão SEM duplicar
  let runnerReexecuted = false;
  const result = await controllerAfterReload.execute(
    txPayload,
    async (idemKey) => {
      runnerReexecuted = true;
      return repo.addTransaction(company.id, txPayload, idemKey);
    },
    {
      reconcile: async (idemKey) => {
        const status = await repo.checkIdempotencyStatus('create_transaction', idemKey);
        return status.found && status.status === 'completed'
          ? { state: 'completed', value: status.response as FinancialTransaction }
          : { state: 'not_found' };
      },
    }
  );
  assert.equal(runnerReexecuted, false, 'Reconciliação confirmada não precisa reenviar runner');
  assert.equal(result.reconciled, true);

  // 4. Após conclusão confirmada, uma nova operação legítima idêntica gera nova chave e novo registro
  const secondResult = await controllerAfterReload.execute(txPayload, async (idemKey) => {
    assert.notEqual(idemKey, originalKey);
    return repo.addTransaction(company.id, txPayload, idemKey);
  });
  assert.equal(secondResult.reconciled, false);
  assert.ok(secondResult.value?.id);

  // 5. Normalização de campos voláteis em settlements (id e createdAt) no DemoStorageRepository
  const fixedKey = createIdempotencyKey('qa203-volatile-stl');
  const firstVolatile = await repo.addTransaction(
    company.id,
    {
      ...txPayload,
      status: 'pago',
      settlementDate: '2027-03-15',
      settlements: [
        {
          id: 'stl-attempt-1',
          amount: 320,
          date: '2027-03-15',
          paymentMethod: 'Pix',
          createdAt: '2027-03-15T10:00:00.000Z',
        },
      ],
    },
    fixedKey
  );
  const replayVolatile = await repo.addTransaction(
    company.id,
    {
      ...txPayload,
      status: 'pago',
      settlementDate: '2027-03-15',
      settlements: [
        {
          id: 'stl-attempt-2',
          amount: 320,
          date: '2027-03-15',
          paymentMethod: 'Pix',
          createdAt: '2027-03-15T10:00:05.000Z',
        },
      ],
    },
    fixedKey
  );
  assert.equal(
    replayVolatile.id,
    firstVolatile.id,
    'Retry com settlements[].id/createdAt voláteis deve fazer replay sem falso conflito 23505'
  );

  // 6. QA 2.0.4 — Fail-closed após janela de 24 horas: ausência da chave no servidor
  // NUNCA autoriza automaticamente nova gravação que possa duplicar um lançamento
  let clock24h = 1_750_000_000_000;
  const storage24h = createMemoryStorage();
  const ctrl24h = new IdempotentSubmissionController('tx-create', {
    storage: storage24h,
    retentionMs: 24 * 60 * 60 * 1000,
    now: () => clock24h,
  });
  const payload24h = { description: 'Aluguel Comercial Pós-24h', amount: 1800 };

  // Tentativa original falha com resultado desconhecido (queda de rede após possível gravação)
  let keyBefore24h = '';
  await assert.rejects(
    ctrl24h.execute(payload24h, async (k) => {
      keyBefore24h = k;
      throw new Error('Timeout pós-envio');
    }),
    /Timeout pós-envio/
  );

  // Avança 25 horas (> janela de 24h) e simula GC + nova tentativa após reload
  clock24h += 25 * 60 * 60 * 1000;
  ctrl24h.sweepExpiredEntries();
  const ctrlAfter25h = new IdempotentSubmissionController('tx-create', {
    storage: storage24h,
    retentionMs: 24 * 60 * 60 * 1000,
    now: () => clock24h,
  });

  // Se o servidor retornar `not_found` após > 24h, DEVE bloquear em modo fail-closed sem executar runner
  let runnerExecutedAfter25h = false;
  await assert.rejects(
    ctrlAfter25h.execute(
      payload24h,
      async () => {
        runnerExecutedAfter25h = true;
        return 'duplicate-write-forbidden';
      },
      {
        reconcile: async (k) => {
          assert.equal(k, keyBefore24h);
          return { state: 'not_found' };
        },
      }
    ),
    (err: unknown) =>
      err instanceof IdempotencyRetentionExpiredError &&
      err.code === 'IDEMPOTENCY_RETENTION_EXPIRED' &&
      err.idempotencyKey === keyBefore24h
  );
  assert.equal(
    runnerExecutedAfter25h,
    false,
    'Ausência de chave > 24h no servidor JAMAIS pode autorizar nova gravação automática'
  );
  assert.ok(
    ctrlAfter25h.getPendingRecord(payload24h),
    'Trava pendente deve permanecer registrada até reconciliação confirmada ou descarte manual explícito'
  );

  // Se o servidor ainda possuir a chave (> 24h) e retornar `completed`, reconcilia sem reexecutar runner
  const reconciledAfter25h = await ctrlAfter25h.execute(
    payload24h,
    async () => {
      runnerExecutedAfter25h = true;
      return 'should-not-run';
    },
    {
      reconcile: async (k) => {
        assert.equal(k, keyBefore24h);
        return { state: 'completed', value: 'tx-recovered-after-25h' };
      },
    }
  );
  assert.equal(runnerExecutedAfter25h, false);
  assert.equal(reconciledAfter25h.reconciled, true);
  assert.equal(reconciledAfter25h.value, 'tx-recovered-after-25h');
});

test('QA 2.0.3/2.0.4 [DEFECT-08 / P2 CORRIGIDO]: 002_rollback.sql fica FORA de supabase/migrations/ (seguro para Supabase CLI), remove todos os 8 triggers/funções da 002 sem DROP TABLE e guia remove promessa infundada de zero-downtime', () => {
  // Garante que nenhum script de rollback reside dentro de supabase/migrations/
  // para que `supabase db push` / `supabase migration up` jamais o execute automaticamente
  const migrationFiles = fs.readdirSync(path.resolve(process.cwd(), 'supabase/migrations'));
  assert.ok(
    !migrationFiles.some((name) => /rollback/i.test(name)),
    `Nenhum script de rollback pode existir em supabase/migrations/ (encontrados: ${migrationFiles.join(', ')})`
  );
  assert.deepEqual(
    [...migrationFiles].sort(),
    ['001_neo_mei_initial_schema.sql', '002_qa2_phase1_security_integrity.sql']
  );

  const rollbackSql = readRepoFile('supabase/rollbacks/002_rollback.sql');
  const migrationDoc = readRepoFile('docs/quality-assurance-2.0/DATABASE_MIGRATIONS.md');

  // Nenhum comando executável destrutivo (ignorando comentários SQL `--` e `/* */`, inclusive em CRLF)
  const rollbackExecutableSql = stripSqlComments(rollbackSql);
  assert.equal(
    containsExecutableDropTable(rollbackSql),
    false,
    '002_rollback.sql não pode conter DROP TABLE executável'
  );
  assert.doesNotMatch(
    rollbackExecutableSql,
    /\b(?:drop\s+table|drop\s+schema|truncate\s+table)\b/i
  );

  const triggersToDrop = [
    'trg_customers_guard_protected',
    'trg_transactions_sync_customer_billed',
    'on_auth_user_updated_neo_mei',
    'trg_catalog_items_guard_identity',
    'trg_pricing_simulations_guard_identity',
    'trg_fiscal_obligations_guard_identity',
    'trg_company_fiscal_refs_guard_identity',
    'trg_irpf_year_records_guard_identity',
  ];
  for (const trigger of triggersToDrop) {
    assert.match(rollbackSql, new RegExp(`drop trigger if exists ${trigger}`, 'i'));
  }

  // Restaura funções da 001 + recarga do PostgREST
  assert.match(rollbackSql, /drop function if exists public\.rpc_delete_transaction\(uuid, uuid, text\)/i);
  assert.match(rollbackSql, /drop function if exists public\.rpc_check_idempotency_status\(text, text\)/i);
  assert.match(rollbackSql, /drop function if exists public\._apply_atomic_stock_transition\(/i);
  assert.match(rollbackSql, /create or replace function public\.rpc_delete_transaction\(\s*p_company_id uuid,\s*p_transaction_id uuid\s*\)/i);
  assert.match(rollbackSql, /notify pgrst,\s*'reload schema';/i);

  // Documentação remove promessa infundada de zero-downtime e referencia rollback + staging
  assert.doesNotMatch(migrationDoc, /Sequência Segura \(Zero-Downtime\)/i);
  assert.match(migrationDoc, /002_rollback\.sql/);
  assert.match(migrationDoc, /neo-mei-staging/);
});

test('QA 2.0.3 [DEFECT-09 / P3 CORRIGIDO]: CSV exporta valores monetários negativos como números puros (sem apóstrofo) mantendo defesa estrita contra Formula Injection', () => {
  const reportsSrc = readRepoFile('src/pages/client/ReportsPage.tsx');
  const fiscalSrc = readRepoFile('src/pages/client/FiscalPage.tsx');

  // ReportsPage e FiscalPage usam formatCsvMoney em CSV enquanto preservam formatBRL na tela/PDF
  assert.match(reportsSrc, /formatCsvMoney/);
  assert.match(reportsSrc, /formatBRL/);
  assert.match(fiscalSrc, /formatCsvMoney/);
  assert.match(fiscalSrc, /formatBRL/);

  // formatCsvMoney gera números puros negativos aceitos pelo Excel/LibreOffice sem apóstrofo
  assert.equal(formatCsvMoney(-150), '-150,00');
  assert.equal(formatCsvMoney(1250.5), '1250,50');
  assert.equal(formatCsvMoney(-0), '0,00');
  assert.equal(sanitizeCsvCell(formatCsvMoney(-150)), '-150,00');

  // Todos os vetores de formula injection (inclusive -R$ ambíguo) continuam neutralizados
  for (const dangerous of [
    '=SUM(A1:A2)',
    '+cmd|\' /C calc\'!A0',
    '-2+3+cmd|\' /C calc\'!A0',
    '@SUM(1+1)',
    '\t=1+1',
    '\r=1+1',
    '\n=1+1',
    '\0=1+1',
    '   =HYPERLINK("https://evil.example")',
    '\u00A0=1+1',
    '\u200B+1+1',
    formatBRL(-150),
  ]) {
    assert.ok(
      sanitizeCsvCell(dangerous).startsWith("'"),
      `Vetor não neutralizado: ${JSON.stringify(dangerous)}`
    );
  }

  const csv = buildCsvContent(
    ['Descrição', 'Resultado líquido (R$)'],
    [['=1+1', formatCsvMoney(-245.9)]]
  );
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=1+1;-245,90"));
});

test('QA 2.0.3 [Regressão completa]: duas abas simultâneas, suporte institucional e cenário financeiro obrigatório de 9 etapas', async () => {
  installMemoryLocalStorage();
  const sharedStorage = createMemoryStorage();
  const repo = new DemoStorageRepository();
  const company = (await repo.listCompanies())[0];

  const tabA = new IdempotentSubmissionController('tx-form', { storage: sharedStorage });
  const tabB = new IdempotentSubmissionController('tx-form', { storage: sharedStorage });
  const payload = {
    type: 'receita' as const,
    description: 'Venda Duas Abas QA 2.0.3',
    category: 'Prestação de Serviços',
    amount: 450,
    date: '2027-04-01',
    dueDate: '2027-04-01',
    status: 'pendente' as const,
    paymentMethod: 'Pix' as const,
    activityBucket: 'servicos' as const,
    isDemoData: true,
  };

  let releaseTabA!: () => void;
  const gateA = new Promise<void>((resolve) => {
    releaseTabA = resolve;
  });

  const pA = tabA.execute(payload, async (key) => {
    await gateA;
    return repo.addTransaction(company.id, payload, key);
  });
  const pB = tabB.execute(payload, async (key) => repo.addTransaction(company.id, payload, key));
  releaseTabA();

  const [resA, resB] = await Promise.all([pA, pB]);
  assert.equal(resA.value!.id, resB.value!.id);

  // Segunda operação legítima idêntica após conclusão gera novo ID
  const resLegit2 = await tabA.execute(payload, async (key) =>
    repo.addTransaction(company.id, payload, key)
  );
  assert.notEqual(resLegit2.value!.id, resA.value!.id);

  // 9 etapas financeiras
  const freshCompany = await repo.createCompany(
    {
      ownerUserId: 'qa203-user',
      ownerName: 'Homologação QA 2.0.3',
      legalName: 'Homologação QA 2.0.3 MEI',
      tradeName: 'QA 2.0.3 Finanças',
      cnpj: '22.333.444/0001-55',
      businessSegment: 'Serviços',
      activityType: 'comercio_servicos',
      cnaeDescription: 'Serviços e Comércio',
      city: 'São Paulo',
      state: 'SP',
      email: 'qa203@neomei.local',
      phone: '',
      openingBalance: 1000,
      openingBalanceDate: '2027-01-01',
      primaryColor: '#7C3AED',
      status: 'ativa',
      onboardingCompleted: true,
      fiscalParameters: {
        annualRevenueLimitReference: 81000,
        alertThresholdPercent: 80,
        dasDueDay: 20,
        estimatedMonthlyDasReference: 81.9,
        referenceYear: 2027,
        lastUpdatedAt: '2027-01-01',
        note: 'Teste QA 2.0.3',
      },
      isDemoData: true,
    },
    createIdempotencyKey('qa203-onb-9steps')
  );

  await repo.addTransaction(
    freshCompany.id,
    {
      type: 'receita',
      description: 'Serviço 1',
      category: 'Prestação de Serviços',
      amount: 600,
      date: '2027-02-05',
      dueDate: '2027-02-05',
      settlementDate: '2027-02-05',
      settlements: [
        { id: 's1', amount: 600, date: '2027-02-05', paymentMethod: 'Pix', createdAt: '2027-02-05T10:00:00Z' },
      ],
      status: 'pago',
      paymentMethod: 'Pix',
      activityBucket: 'servicos',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-9s-r1')
  );
  await repo.addTransaction(
    freshCompany.id,
    {
      type: 'despesa',
      description: 'Internet',
      category: 'Internet / Telefonia',
      amount: 200,
      date: '2027-02-06',
      dueDate: '2027-02-06',
      settlementDate: '2027-02-06',
      settlements: [
        { id: 's2', amount: 200, date: '2027-02-06', paymentMethod: 'Pix', createdAt: '2027-02-06T10:00:00Z' },
      ],
      status: 'pago',
      paymentMethod: 'Pix',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-9s-d1')
  );

  const revParcial = await repo.addTransaction(
    freshCompany.id,
    {
      type: 'receita',
      description: 'Projeto Parcial',
      category: 'Prestação de Serviços',
      amount: 500,
      date: '2027-02-10',
      dueDate: '2027-02-20',
      status: 'pendente',
      paymentMethod: 'Pix',
      activityBucket: 'servicos',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-9s-r2')
  );
  const after200 = await repo.recordTransactionSettlement(
    freshCompany.id,
    revParcial.id,
    { amount: 200, date: '2027-02-11', paymentMethod: 'Pix' },
    createIdempotencyKey('qa203-9s-r2-s1')
  );
  assert.equal(after200.status, 'parcial');
  assert.equal(getTransactionRemainingAmount(after200), 300);

  const after500 = await repo.recordTransactionSettlement(
    freshCompany.id,
    revParcial.id,
    { amount: 300, date: '2027-02-12', paymentMethod: 'Pix' },
    createIdempotencyKey('qa203-9s-r2-s2')
  );
  assert.equal(after500.status, 'pago');
  assert.equal(getTransactionPaidAmount(after500), 500);

  const stl300 = after500.settlements!.find((s) => !s.isReversal && s.amount === 300)!;
  const afterRev = await repo.reverseTransactionSettlement(
    freshCompany.id,
    revParcial.id,
    stl300.id,
    'Devolução bancária',
    { reversalDate: '2027-02-13', idempotencyKey: createIdempotencyKey('qa203-9s-r2-rev') }
  );
  assert.equal(afterRev.status, 'parcial');
  assert.equal(getTransactionPaidAmount(afterRev), 200);
  assert.equal(getTransactionRemainingAmount(afterRev), 300);

  const revCancel = await repo.addTransaction(
    freshCompany.id,
    {
      type: 'receita',
      description: 'Pedido Cancelado',
      category: 'Vendas de Produtos',
      amount: 900,
      date: '2027-02-14',
      dueDate: '2027-02-14',
      status: 'pendente',
      paymentMethod: 'Pix',
      activityBucket: 'comercio',
      isDemoData: true,
    },
    createIdempotencyKey('qa203-9s-r3')
  );
  await repo.cancelTransaction(
    freshCompany.id,
    revCancel.id,
    'Desistência',
    createIdempotencyKey('qa203-9s-r3-c')
  );

  const ws = (await repo.getCompanyWorkspace(freshCompany.id))!;
  const summary = calculatePeriodFinancialSummary(
    ws.company,
    ws.transactions,
    {
      id: 'current_year',
      label: '2027',
      shortLabel: '2027',
      startDate: '2027-01-01',
      endDate: '2027-12-31',
      referenceYear: 2027,
    },
    '2027-02-28'
  );
  const annual = calculateAnnualRevenueReport(ws.company, ws.transactions, 2027, '2027-02-28');

  assert.equal(summary.availableBalance, 1600);
  assert.equal(summary.receivablesOpen, 300);
  assert.equal(annual.accumulatedBilling, 1100);
});

test('QA 2.0.4 [Verificação 1.3 / PostgreSQL proconfig + rls_auto_enable]: 001 e 002 validam individualmente 30/37 funções SECURITY DEFINER com search_path="" e tratam rls_auto_enable estritamente sem liberar desconhecidas', () => {
  const m001 = readRepoFile('supabase/migrations/001_neo_mei_initial_schema.sql');
  const m002 = readRepoFile('supabase/migrations/002_qa2_phase1_security_integrity.sql');
  const check001 = readRepoFile('supabase/verification/001_post_install_checks.sql');
  const check002 = readRepoFile('supabase/verification/002_phase1_post_install_checks.sql');

  // 1. Todos os cinco arquivos SQL homologados preservam exatamente o SHA-256 original (normalizado em LF)
  for (const [relativePath, expectedHash] of Object.entries(HOMOLOGATED_SQL_SHA256)) {
    const actualHash = sha256NormalizedLf(readRepoFile(relativePath));
    assert.equal(
      actualHash,
      expectedHash,
      `O arquivo SQL homologado ${relativePath} divergiu do SHA-256 esperado (normalizado em LF)`
    );
  }

  // Extrai dinamicamente todas as funções SECURITY DEFINER das migrações 001 e 002
  const extractSecdefNames = (sql: string): string[] => {
    const names = new Set<string>();
    const blocks = sql.split(/create or replace function\s+/i).slice(1);
    for (const block of blocks) {
      const header = block.split(/as\s+\$\$/i)[0] ?? '';
      if (/security\s+definer/i.test(header)) {
        const match = header.match(/^public\.([a-zA-Z0-9_]+)/);
        if (match) names.add(match[1]);
      }
    }
    return Array.from(names).sort();
  };

  const secdef001 = extractSecdefNames(m001);
  const secdef001Plus002 = Array.from(new Set([...secdef001, ...extractSecdefNames(m002)])).sort();
  assert.equal(secdef001.length, 30, 'Migração 001 deve declarar exatamente 30 funções SECURITY DEFINER');
  assert.equal(secdef001Plus002.length, 37, 'Migrações 001+002 devem totalizar exatamente 37 funções SECURITY DEFINER');

  // 2. Ambos os scripts de verificação contêm o inventário individual completo (30 na 001, 37 na 002)
  for (const fn of secdef001) {
    assert.match(
      check001,
      new RegExp(`'${fn}'`),
      `001_post_install_checks.sql deve validar individualmente a função SECURITY DEFINER "${fn}"`
    );
  }
  for (const fn of secdef001Plus002) {
    assert.match(
      check002,
      new RegExp(`'${fn}'`),
      `002_phase1_post_install_checks.sql deve validar individualmente a função SECURITY DEFINER "${fn}"`
    );
  }

  // 3. Ambos os scripts usam a representação real do PostgreSQL ('search_path=""'),
  //    tratam rls_auto_enable apenas sob 4 invariantes estritas e rejeitam funções desconhecidas
  for (const [label, sql] of [
    ['001_post_install_checks.sql', check001],
    ['002_phase1_post_install_checks.sql', check002],
  ] as const) {
    assert.match(sql, /'search_path=""'\s*=\s*any\(coalesce\(p\.proconfig/i, `${label} deve validar 'search_path=""'` );
    assert.match(sql, /p\.proname\s*=\s*'rls_auto_enable'/i, `${label} deve tratar rls_auto_enable explicitamente`);
    assert.match(sql, /pg_catalog\.format_type\(p\.prorettype,\s*null\)\s*=\s*'event_trigger'/i, `${label} deve exigir retorno event_trigger para rls_auto_enable`);
    assert.match(sql, /p\.pronargs\s*=\s*0/i, `${label} deve exigir 0 argumentos para rls_auto_enable`);
    assert.match(sql, /'search_path=pg_catalog'\s*=\s*any\(coalesce\(p\.proconfig/i, `${label} deve aceitar search_path=pg_catalog exclusivamente para rls_auto_enable`);
    assert.match(sql, /FALHA 1\.3: Função\(ões\) SECURITY DEFINER desconhecida\(s\)/i, `${label} deve rejeitar funções SECURITY DEFINER desconhecidas`);
  }
});

test('QA 2.0.4 [Frontend Staging]: faixa discreta, prefixo [STAGING], noindex + X-Robots-Tag exclusivo de staging e redirecionamento OAuth exato', () => {
  const bannerSrc = readRepoFile('src/components/ui/StagingEnvironmentBanner.tsx');
  const appSrc = readRepoFile('src/App.tsx');
  const viteSrc = readRepoFile('vite.config.ts');
  const headersSrc = readRepoFile('public/_headers');
  const appCtxSrc = readRepoFile('src/contexts/AppContext.tsx');

  // 1. Faixa discreta + [STAGING] + meta noindex, nofollow exclusivos de staging (print:hidden)
  assert.match(bannerSrc, /IS_STAGING_ENVIRONMENT/);
  assert.match(bannerSrc, /if \(!IS_STAGING_ENVIRONMENT\)\s*\{\s*return null;/);
  assert.match(bannerSrc, /AMBIENTE DE TESTES \(STAGING\)/);
  assert.match(bannerSrc, /\[STAGING\] /);
  assert.match(bannerSrc, /noindex, nofollow/);
  assert.match(bannerSrc, /print:hidden/);

  // 2. Montado no topo de App.tsx cobrindo Login, Onboarding, Cliente, MASTER e erro
  assert.match(appSrc, /<StagingEnvironmentBanner \/>/);

  // 3. Cabeçalho HTTP X-Robots-Tag injetado SOMENTE em build staging, nunca em public/_headers base
  assert.doesNotMatch(headersSrc, /X-Robots-Tag/i);
  assert.match(viteSrc, /staging-noindex-http-header/);
  assert.match(viteSrc, /X-Robots-Tag: noindex, nofollow/);
  assert.match(viteSrc, /VITE_APP_ENV/);

  // 4. Redirect OAuth usa exatamente origin + pathname (compatível com Redirect URLs exatas sem wildcard)
  assert.match(appCtxSrc, /const redirectTo = `\$\{window\.location\.origin\}\$\{window\.location\.pathname\}`;/);
});

test('QA 2.0.4 [Regressão Integridade SQL / CRLF + Comentários]: aceita LF/CRLF equivalentes, rejeita alteração real no SQL e distingue DROP TABLE em comentários vs instruções executáveis', () => {
  // 1. Arquivos LF e CRLF equivalentes produzem o mesmo SHA-256 homologado
  for (const [relativePath, expectedHash] of Object.entries(HOMOLOGATED_SQL_SHA256)) {
    const lfContent = normalizeLineEndingsToLf(readRepoFile(relativePath));
    const crlfContent = lfContent.replace(/\n/g, '\r\n');

    assert.equal(
      sha256NormalizedLf(lfContent),
      expectedHash,
      `${relativePath} em LF deve corresponder ao hash homologado`
    );
    assert.equal(
      sha256NormalizedLf(crlfContent),
      expectedHash,
      `${relativePath} em CRLF equivalente deve corresponder ao mesmo hash homologado`
    );

    // 2. Qualquer alteração real no SQL (mesmo mínima) continua sendo rejeitada
    assert.notEqual(
      sha256NormalizedLf(`${lfContent} `),
      expectedHash,
      `Alteração real em ${relativePath} (LF) deve falhar na validação SHA-256`
    );
    assert.notEqual(
      sha256NormalizedLf(`${crlfContent}\r\n-- alteracao nao autorizada`),
      expectedHash,
      `Alteração real em ${relativePath} (CRLF) deve falhar na validação SHA-256`
    );
  }

  // 3. DROP TABLE dentro de comentários (LF, CRLF, bloco e bloco aninhado) NÃO gera falso positivo
  const rollbackLf = normalizeLineEndingsToLf(readRepoFile('supabase/rollbacks/002_rollback.sql'));
  const rollbackCrlf = rollbackLf.replace(/\n/g, '\r\n');
  assert.equal(containsExecutableDropTable(rollbackLf), false);
  assert.equal(containsExecutableDropTable(rollbackCrlf), false);

  const safeCommentCases = [
    '-- NÃO executa DROP TABLE em nenhuma tabela\nBEGIN;\nCOMMIT;\n',
    '-- NÃO executa DROP TABLE em nenhuma tabela\r\nBEGIN;\r\nCOMMIT;\r\n',
    '/* Política: nunca usar DROP TABLE public.transactions; */\r\nSELECT 1;',
    '/* bloco externo /* interno DROP TABLE public.companies; */ ainda comentário DROP TABLE */\nSELECT 1;',
    "DO $$\r\nBEGIN\r\n  -- comentário interno: DROP TABLE public.users;\r\n  PERFORM 1;\r\nEND;\r\n$$;",
  ];
  for (const sql of safeCommentCases) {
    assert.equal(
      containsExecutableDropTable(sql),
      false,
      `Comentário SQL não deve gerar falso positivo: ${sql}`
    );
  }

  // 4. DROP TABLE executável continua sendo detectado em qualquer formato (LF, CRLF, inline, multilinha, ofuscado)
  const dangerousExecutableCases = [
    'BEGIN;\nDROP TABLE public.platform_settings;\nCOMMIT;',
    'BEGIN;\r\n-- comentário antes\r\ndrop table if exists public.transactions cascade;\r\nCOMMIT;',
    'BEGIN;\r\nDROP\r\n  TABLE public.companies;\r\nCOMMIT;',
    'BEGIN;\nDROP/* tentativa de evasão */TABLE public.users;\nCOMMIT;',
    "SELECT '-- não é comentário'; DROP TABLE public.audit_logs;",
    'DO $$\r\nBEGIN\r\n  DROP TABLE public.customers;\r\nEND;\r\n$$;',
  ];
  for (const sql of dangerousExecutableCases) {
    assert.equal(
      containsExecutableDropTable(sql),
      true,
      `DROP TABLE executável precisa ser detectado: ${sql}`
    );
  }
});

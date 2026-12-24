import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalStringify,
  createIdempotencyKey,
  IdempotencyStorageLike,
  IdempotentSubmissionController,
} from './idempotencyController';
import { consumeStockAdjustedAtomically } from './atomicStockTracker';
import { calculatePeriodFinancialSummary } from './financialCalculationService';
import { DemoStorageRepository } from '../persistence/DemoStorageRepository';
import {
  DEFAULT_PLATFORM_SUPPORT_SETTINGS,
  FinancialTransaction,
} from '../../types/domain';

function createMemoryStorage(): IdempotencyStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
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

// ---------------------------------------------------------------------------
// BUG-001: Controlador síncrono de submissão e idempotência
// ---------------------------------------------------------------------------
test('BUG-001: bloqueia 10 cliques concorrentes no mesmo ciclo de evento e executa apenas 1 vez', async () => {
  const storage = createMemoryStorage();
  const controller = new IdempotentSubmissionController('tx-create', { storage });
  let executions = 0;
  const seenKeys: string[] = [];

  const payload = { description: 'Consultoria Mensal', amount: 1500 };

  const promises = Array.from({ length: 10 }, () =>
    controller.execute(payload, async (key) => {
      executions += 1;
      seenKeys.push(key);
      await new Promise((resolve) => setTimeout(resolve, 15));
      return 'tx-001';
    })
  );

  const results = await Promise.all(promises);

  assert.equal(executions, 1);
  assert.equal(seenKeys.length, 1);
  assert.equal(results.filter((r) => !r.skipped).length, 1);
  assert.equal(results.filter((r) => r.skipped).length, 9);
  assert.equal(controller.isInFlight(), false);
  assert.equal(storage.map.size, 0, 'Pendência deve ser limpa do storage após sucesso confirmado');
});

test('BUG-001: retry após falha de rede reutiliza exatamente a mesma idempotencyKey; alteração de payload rotaciona a chave', async () => {
  const storage = createMemoryStorage();
  const controller = new IdempotentSubmissionController('tx-create', { storage });
  const keysUsed: string[] = [];
  const payloadA = { description: 'Venda Projeto', amount: 2000 };

  // Tentativa 1 falha (ex.: timeout de rede / perda de resposta)
  await assert.rejects(
    controller.execute(payloadA, async (key) => {
      keysUsed.push(key);
      throw new Error('Network timeout');
    }),
    /Network timeout/
  );

  // Tentativa 2 com mesmo payload deve reutilizar a mesma chave
  const resSuccess = await controller.execute(payloadA, async (key) => {
    keysUsed.push(key);
    return 'ok';
  });

  assert.equal(resSuccess.skipped, false);
  assert.equal(keysUsed.length, 2);
  assert.equal(
    keysUsed[0],
    keysUsed[1],
    'Retry do mesmo payload deve reutilizar a mesma idempotencyKey'
  );

  // Após sucesso, nova submissão intencional com o mesmo payload gera nova chave distinta
  await controller.execute(payloadA, async (key) => {
    keysUsed.push(key);
    return 'ok-2';
  });
  assert.notEqual(
    keysUsed[2],
    keysUsed[1],
    'Nova submissão legítima após sucesso deve gerar nova chave'
  );

  // Se houver falha e o usuário editar o payload antes de tentar de novo, a chave deve rotacionar
  const editKeys: string[] = [];
  await assert.rejects(
    controller.execute({ amount: 100 }, async (key) => {
      editKeys.push(key);
      throw new Error('Falha 1');
    })
  );
  await controller.execute({ amount: 150 }, async (key) => {
    editKeys.push(key);
    return 'ok-edited';
  });
  assert.notEqual(
    editKeys[0],
    editKeys[1],
    'Alteração de payload após falha deve rotacionar a idempotencyKey'
  );
});

test('BUG-001 (QA 2.0.1): recarregamento durante operação pendente e envio simultâneo em duas abas reutilizam a mesma chave; após TTL ou sucesso rotaciona', async () => {
  let fakeNow = 1_700_000_000_000;
  const sharedStorage = createMemoryStorage();
  const payload = { description: 'Serviço Cross-Tab', amount: 890 };

  // Simula Aba 1 enviando enquanto resposta fica pendente (ou usuário recarrega a página)
  const tab1 = new IdempotentSubmissionController('tx-create', {
    storage: sharedStorage,
    ttlMs: 60_000,
    now: () => fakeNow,
  });

  let releaseTab1!: () => void;
  const tab1Keys: string[] = [];
  const tab1Promise = tab1.execute(payload, async (key) => {
    tab1Keys.push(key);
    await new Promise<void>((resolve) => {
      releaseTab1 = resolve;
    });
    return 'committed-id-1';
  });

  // Enquanto Aba 1 está em voo (ou após reload de página sem confirmação), Aba 2 inicia o mesmo envio
  const tab2 = new IdempotentSubmissionController('tx-create', {
    storage: sharedStorage,
    ttlMs: 60_000,
    now: () => fakeNow + 1_000,
  });

  const tab2Keys: string[] = [];
  const tab2Result = await tab2.execute(payload, async (key) => {
    tab2Keys.push(key);
    return 'committed-id-1';
  });

  assert.equal(tab2Result.skipped, false);
  assert.equal(
    tab2Keys[0],
    tab1Keys[0],
    'Aba 2 / pós-reload deve herdar exatamente a mesma idempotencyKey pendente da Aba 1'
  );

  releaseTab1();
  await tab1Promise;

  // Como a operação foi concluída, pendência foi removida -> próxima operação legítima idêntica gera nova chave
  const afterSuccessKeys: string[] = [];
  await tab2.execute(payload, async (key) => {
    afterSuccessKeys.push(key);
    return 'committed-id-2';
  });
  assert.notEqual(
    afterSuccessKeys[0],
    tab1Keys[0],
    'Após confirmação de sucesso, nova operação idêntica legítima deve receber nova chave'
  );

  // Fechar e reabrir modal após erro de rede preserva a mesma chave MESMO após > 5 minutos
  // (DEFECT-07: nunca rotaciona silenciosamente enquanto o resultado no servidor for desconhecido)
  const modalController = new IdempotentSubmissionController('tx-create', {
    storage: sharedStorage,
    retentionMs: 24 * 60 * 60 * 1000,
    now: () => fakeNow,
  });
  let failedKey = '';
  await assert.rejects(
    modalController.execute(payload, async (key) => {
      failedKey = key;
      throw new Error('Perda de conexão');
    })
  );
  // Usuário fecha modal (reset de memória) e reabre após 10 minutos (> 5 min)
  fakeNow += 10 * 60 * 1000;
  modalController.reset();
  let retriedKey = '';
  await assert.rejects(
    modalController.execute(payload, async (key) => {
      retriedKey = key;
      throw new Error('Ainda sem conexão');
    })
  );
  assert.equal(
    retriedKey,
    failedKey,
    'Fechar e reabrir formulário após perda de resposta (> 5 min) deve preservar a chave pendente sem rotacionar'
  );

  // Reconciliação confirma que o servidor já havia gravado -> conclui sem reenviar e libera chave para próxima operação
  let runnerCalledOnReconcile = false;
  const reconciled = await modalController.execute(
    payload,
    async () => {
      runnerCalledOnReconcile = true;
      return 'should-not-run';
    },
    {
      reconcile: async (pendingKey) => {
        assert.equal(pendingKey, failedKey);
        return { state: 'completed', value: 'server-committed-value' };
      },
    }
  );
  assert.equal(runnerCalledOnReconcile, false);
  assert.equal(reconciled.reconciled, true);
  assert.equal(reconciled.value, 'server-committed-value');

  // Após reconciliação bem-sucedida, nova operação legítima idêntica recebe nova chave
  let freshAfterReconcileKey = '';
  await modalController.execute(payload, async (key) => {
    freshAfterReconcileKey = key;
    return 'ok-new-legit';
  });
  assert.notEqual(
    freshAfterReconcileKey,
    failedKey,
    'Nova operação legítima após reconciliação confirmada deve gerar nova chave'
  );
});

test('BUG-001: canonicalStringify normaliza ordem de chaves de objetos', () => {
  assert.equal(
    canonicalStringify({ b: 2, a: { y: 1, x: 0 } }),
    canonicalStringify({ a: { x: 0, y: 1 }, b: 2 })
  );
  const k = createIdempotencyKey('test');
  assert.ok(k.startsWith('test-'));
  assert.ok(k.length >= 16);
});

test('BUG-001 (QA 2.0.1): baixa de estoque é atômica com a idempotência (replay nunca desconta estoque 2x) e totalBilled do cliente sincroniza automaticamente', async () => {
  installMemoryLocalStorage();
  const repo = new DemoStorageRepository();
  const companies = await repo.listCompanies();
  const companyId = companies[0].id;

  const customer = await repo.addCustomer(companyId, {
    name: 'Cliente Estoque QA 2.0.1',
    documentType: 'CPF',
    documentNumber: '111.222.333-44',
    email: 'estoque@cliente.mei',
    phone: '11988887777',
    city: 'Curitiba',
    status: 'ativo',
    totalBilled: 9999, // deve ser ignorado
    isDemoData: true,
  });
  assert.equal(customer.totalBilled, 0);

  const product = await repo.addCatalogItem(companyId, {
    type: 'produto',
    sku: 'PROD-IDEM-01',
    name: 'Kit Artesanal',
    category: 'Vendas',
    unit: 'un',
    unitCost: 20,
    salePrice: 50,
    trackStock: true,
    stockQuantity: 10,
    minStock: 2,
    description: 'Produto controlado em estoque',
    active: true,
    isDemoData: true,
  });

  const salePayload: Omit<FinancialTransaction, 'id' | 'companyId'> = {
    type: 'receita',
    description: 'Venda 3x Kit Artesanal',
    category: 'Venda de Produtos',
    catalogItemId: product.id,
    catalogItemName: product.name,
    quantity: 3,
    unitPrice: 50,
    amount: 150,
    date: '2026-12-20',
    dueDate: '2026-12-20',
    settlements: [],
    status: 'pendente',
    paymentMethod: 'Pix',
    customerId: customer.id,
    customerName: customer.name,
    activityBucket: 'comercio',
    isDemoData: true,
  };

  // Chamada original + replay idempotente com mesma chave
  const idemKey = createIdempotencyKey('sale-stock');
  const first = await repo.addTransaction(companyId, salePayload, idemKey);
  assert.equal(
    consumeStockAdjustedAtomically(first.id),
    true,
    'DemoStorageRepository deve sinalizar ajuste atômico de estoque para AppContext'
  );

  const replay = await repo.addTransaction(companyId, salePayload, idemKey);
  assert.equal(replay.id, first.id);
  assert.equal(consumeStockAdjustedAtomically(replay.id), true);

  let ws = await repo.getCompanyWorkspace(companyId);
  assert.ok(ws);
  const stockAfterReplay = ws.catalog.find((i) => i.id === product.id)?.stockQuantity;
  assert.equal(stockAfterReplay, 7, 'Estoque deve cair de 10 para 7 (nunca 4 após replay)');
  const billedAfterSale = ws.customers.find((c) => c.id === customer.id)?.totalBilled;
  assert.equal(billedAfterSale, 150, 'totalBilled deve refletir automaticamente a receita de R$ 150');

  // Segunda venda legítima com chave diferente -> reduz estoque novamente (7 -> 4) e soma totalBilled (150 -> 300)
  const second = await repo.addTransaction(
    companyId,
    salePayload,
    createIdempotencyKey('sale-stock-2')
  );
  consumeStockAdjustedAtomically(second.id);

  ws = await repo.getCompanyWorkspace(companyId);
  assert.ok(ws);
  assert.equal(ws.catalog.find((i) => i.id === product.id)?.stockQuantity, 4);
  assert.equal(ws.customers.find((c) => c.id === customer.id)?.totalBilled, 300);

  // Cancelamento da 2ª venda reduz automaticamente totalBilled de 300 para 150
  await repo.cancelTransaction(companyId, second.id, 'Pedido desistido', createIdempotencyKey('cancel-sale-2'));
  ws = await repo.getCompanyWorkspace(companyId);
  assert.ok(ws);
  assert.equal(ws.customers.find((c) => c.id === customer.id)?.totalBilled, 150);

  // Exclusão da 1ª venda (pendente sem baixas) zera automaticamente totalBilled
  await repo.deleteTransaction(companyId, first.id, createIdempotencyKey('del-sale-1'));
  ws = await repo.getCompanyWorkspace(companyId);
  assert.ok(ws);
  assert.equal(ws.customers.find((c) => c.id === customer.id)?.totalBilled, 0);
});

test('BUG-001: repositório rejeita duplicidade no replay da mesma chave, bloqueia colisão de payload e permite 2 lançamentos intencionais iguais', async () => {
  installMemoryLocalStorage();
  const repo = new DemoStorageRepository();
  const companies = await repo.listCompanies();
  const companyId = companies[0].id;

  const wsBefore = await repo.getCompanyWorkspace(companyId);
  assert.ok(wsBefore);
  const before = wsBefore.transactions.length;

  const payload: Omit<FinancialTransaction, 'id' | 'companyId'> = {
    type: 'receita',
    description: 'Serviço Recorrente Igual',
    category: 'Prestação de Serviços',
    amount: 450,
    date: '2026-12-20',
    dueDate: '2026-12-20',
    settlementDate: '2026-12-20',
    settlements: [
      {
        id: 'stl-1',
        amount: 450,
        date: '2026-12-20',
        paymentMethod: 'Pix',
        createdAt: '2026-12-20T12:00:00.000Z',
      },
    ],
    status: 'pago',
    paymentMethod: 'Pix',
    activityBucket: 'servicos',
    isDemoData: true,
  };

  const replayKey = createIdempotencyKey('create-tx');
  const first = await repo.addTransaction(companyId, payload, replayKey);
  const replay = await repo.addTransaction(companyId, payload, replayKey);

  // Replay devolve o mesmo registro sem duplicar
  assert.equal(replay.id, first.id);
  const wsAfterReplay = await repo.getCompanyWorkspace(companyId);
  assert.ok(wsAfterReplay);
  assert.equal(wsAfterReplay.transactions.length, before + 1);

  // Mesma chave com payload diferente é rejeitada
  await assert.rejects(
    repo.addTransaction(companyId, { ...payload, amount: 999 }, replayKey),
    /conteúdo diferente/i
  );

  // Segundo lançamento intencionalmente idêntico com chave distinta é permitido
  const secondKey = createIdempotencyKey('create-tx');
  const second = await repo.addTransaction(companyId, payload, secondKey);
  assert.notEqual(second.id, first.id);
  const wsAfterSecond = await repo.getCompanyWorkspace(companyId);
  assert.ok(wsAfterSecond);
  assert.equal(wsAfterSecond.transactions.length, before + 2);

  // Exclusão de lançamento com baixa registrada continua bloqueada (preserva auditoria)
  await assert.rejects(
    repo.deleteTransaction(companyId, second.id, createIdempotencyKey('del-settled')),
    /histórico de baixas/i
  );

  // Exclusão idempotente de lançamento pendente sem baixas funciona e não falha no replay
  const deletable = await repo.addTransaction(
    companyId,
    {
      ...payload,
      status: 'pendente',
      settlementDate: undefined,
      settlements: [],
    },
    createIdempotencyKey('create-deletable')
  );
  const delKey = createIdempotencyKey('del-tx');
  await repo.deleteTransaction(companyId, deletable.id, delKey);
  await repo.deleteTransaction(companyId, deletable.id, delKey);
  const wsAfterDelete = await repo.getCompanyWorkspace(companyId);
  assert.ok(wsAfterDelete);
  assert.equal(wsAfterDelete.transactions.length, before + 2);
});

// ---------------------------------------------------------------------------
// BUG-003: Suporte institucional exclusivo do MASTER
// ---------------------------------------------------------------------------
test('BUG-003: suporte institucional padrão é neomeioficial@gmail.com, cliente não altera via preferences e MASTER valida URL/email', async () => {
  installMemoryLocalStorage();
  const repo = new DemoStorageRepository();

  const initialSupport = await repo.getPlatformSupportSettings();
  assert.equal(
    initialSupport.supportChannelLabel,
    DEFAULT_PLATFORM_SUPPORT_SETTINGS.supportChannelLabel
  );
  assert.equal(initialSupport.supportEmail, 'neomeioficial@gmail.com');

  // Cliente tenta injetar campos institucionais em company.preferences -> ignorados/removidos
  const companies = await repo.listCompanies();
  const targetCompany = companies[0];
  const updatedCompany = await repo.updateCompany(targetCompany.id, {
    preferences: {
      defaultPeriod: 'last_3_months',
      welcomeNoticeDismissed: true,
      supportChannelLabel: 'Suporte Hacker',
      supportChannelContact: 'golpe@evil.example',
    } as unknown as typeof targetCompany.preferences,
  });

  assert.equal(updatedCompany.preferences?.defaultPeriod, 'last_3_months');
  assert.equal(updatedCompany.preferences?.welcomeNoticeDismissed, true);
  assert.equal(
    'supportChannelContact' in (updatedCompany.preferences ?? {}),
    false,
    'Campo institucional não deve ser persistido em preferences da empresa'
  );

  // Suporte institucional global permanece intacto
  const supportAfterClientAttempt = await repo.getPlatformSupportSettings();
  assert.equal(supportAfterClientAttempt.supportEmail, 'neomeioficial@gmail.com');

  // MASTER pode atualizar com dados válidos
  const updatedByMaster = await repo.updatePlatformSupportSettings({
    supportChannelLabel: 'Atendimento Oficial NEO MEI',
    supportEmail: 'suporte@neomei.com.br',
    supportWhatsapp: '+55 11 99999-0000',
    supportUrl: 'https://ajuda.neomei.com.br',
    supportHours: 'Seg a Sex, 9h às 18h',
  });
  assert.equal(updatedByMaster.supportEmail, 'suporte@neomei.com.br');
  assert.equal(updatedByMaster.supportUrl, 'https://ajuda.neomei.com.br');

  // Rejeita URL insegura (javascript: / http:)
  await assert.rejects(
    repo.updatePlatformSupportSettings({
      supportChannelLabel: 'Suporte',
      supportEmail: 'suporte@neomei.com.br',
      supportWhatsapp: '',
      supportUrl: 'javascript:alert(1)',
      supportHours: '',
    }),
    /https:\/\//i
  );

  // Rejeita email inválido
  await assert.rejects(
    repo.updatePlatformSupportSettings({
      supportChannelLabel: 'Suporte',
      supportEmail: 'email-invalido',
      supportWhatsapp: '',
      supportUrl: '',
      supportHours: '',
    }),
    /e-mail/i
  );
});

// ---------------------------------------------------------------------------
// BUG-006: Proteção de colunas sensíveis contra alteração direta pelo cliente
// ---------------------------------------------------------------------------
test('BUG-006: updateCompany/addCustomer/updateCustomer bloqueiam mutação indevida de status, onboardingCompleted, openingBalance e totalBilled', async () => {
  installMemoryLocalStorage();
  const repo = new DemoStorageRepository();
  const companies = await repo.listCompanies();
  const company = companies[0];

  const afterCompanyPatch = await repo.updateCompany(company.id, {
    tradeName: 'Nome Comercial Permitido',
    status: 'inativa',
    onboardingCompleted: false,
    openingBalance: 999999,
    openingBalanceDate: '2099-01-01',
    ownerUserId: 'atacante-uid',
  });

  assert.equal(afterCompanyPatch.tradeName, 'Nome Comercial Permitido');
  assert.equal(afterCompanyPatch.status, company.status, 'Cliente não pode alterar status da empresa');
  assert.equal(
    afterCompanyPatch.onboardingCompleted,
    company.onboardingCompleted,
    'Cliente não pode alterar onboardingCompleted'
  );
  assert.equal(
    afterCompanyPatch.openingBalance,
    company.openingBalance,
    'Cliente não pode alterar openingBalance fora da RPC auditável'
  );
  assert.equal(afterCompanyPatch.ownerUserId, company.ownerUserId);

  // MASTER pode alterar status via operação dedicada
  await repo.updateCompanyStatusFromMaster(
    company.id,
    'inativa',
    'Teste administrativo QA 2.0'
  );
  const refreshedCompanies = await repo.listCompanies();
  const reloaded = refreshedCompanies.find((c) => c.id === company.id);
  assert.equal(reloaded?.status, 'inativa');

  // Cliente não pode forjar totalBilled em customers
  const createdCustomer = await repo.addCustomer(company.id, {
    name: 'Cliente Teste Protegido',
    documentType: 'CPF',
    documentNumber: '123.456.789-01',
    email: 'cliente@teste.mei',
    phone: '11999998888',
    city: 'São Paulo',
    status: 'ativo',
    totalBilled: 50000,
    isDemoData: true,
  });
  assert.equal(createdCustomer.totalBilled, 0, 'totalBilled deve iniciar em 0 no cadastro');

  const updatedCustomer = await repo.updateCustomer(company.id, createdCustomer.id, {
    name: 'Cliente Teste Atualizado',
    totalBilled: 88888,
  });
  assert.equal(updatedCustomer.name, 'Cliente Teste Atualizado');
  assert.equal(updatedCustomer.totalBilled, 0, 'totalBilled não pode ser alterado manualmente');
});

// ---------------------------------------------------------------------------
// CENÁRIO FINANCEIRO OBRIGATÓRIO DE 9 ETAPAS (Regressão Financeira Completa)
// ---------------------------------------------------------------------------
test('Regressão financeira obrigatória (9 etapas): saldo inicial -> receitas/despesas -> baixa parcial -> bloqueio excesso -> quitação -> estorno', async () => {
  installMemoryLocalStorage();
  const repo = new DemoStorageRepository();

  const onboardingPayload = {
    ownerUserId: 'usr-qa-01',
    legalName: 'QA 2.0 Serviços Digitais LTDA',
    tradeName: 'QA 2.0 Studio',
    cnpj: '12.345.678/0001-90',
    activityType: 'servicos' as const,
    cnaeDescription: 'Serviços de consultoria',
    city: 'São Paulo',
    state: 'SP',
    email: 'qa@neomei.test',
    phone: '11999990000',
    openingBalance: 10000,
    openingBalanceDate: '2026-01-01',
    status: 'ativa' as const,
    onboardingCompleted: true,
    fiscalParameters: {
      annualRevenueLimitReference: 81000,
      alertThresholdPercent: 80,
      dasDueDay: 20,
      estimatedMonthlyDasReference: 80.9,
      referenceYear: 2026,
      isOfficiallyValidated: false,
      lastUpdatedAt: '2026-01-01',
      note: 'Parâmetro de referência configurável',
    },
    isDemoData: false,
  };

  // Criar empresa limpa via onboarding idempotente com saldo inicial R$ 10.000,00
  const onboardingKey = createIdempotencyKey('onb-qa');
  const company = await repo.createCompany(onboardingPayload, onboardingKey);

  // Replay do onboarding com mesma chave devolve a mesma empresa sem duplicar
  const companyReplay = await repo.createCompany(onboardingPayload, onboardingKey);
  assert.equal(companyReplay.id, company.id);

  // Etapa 1: Receita imediata +R$ 1.500,00
  await repo.addTransaction(
    company.id,
    {
      type: 'receita',
      description: 'Projeto Web Imediato',
      category: 'Prestação de Serviços',
      amount: 1500,
      date: '2026-06-05',
      dueDate: '2026-06-05',
      settlementDate: '2026-06-05',
      settlements: [
        {
          id: 'stl-r1',
          amount: 1500,
          date: '2026-06-05',
          paymentMethod: 'Pix',
          createdAt: '2026-06-05T10:00:00.000Z',
        },
      ],
      status: 'pago',
      paymentMethod: 'Pix',
      activityBucket: 'servicos',
      isDemoData: false,
    },
    createIdempotencyKey('step1')
  );

  // Etapa 2: Despesa imediata -R$ 350,00
  await repo.addTransaction(
    company.id,
    {
      type: 'despesa',
      description: 'Hospedagem e Domínio',
      category: 'Software e Ferramentas',
      amount: 350,
      date: '2026-06-06',
      dueDate: '2026-06-06',
      settlementDate: '2026-06-06',
      settlements: [
        {
          id: 'stl-d1',
          amount: 350,
          date: '2026-06-06',
          paymentMethod: 'Pix',
          createdAt: '2026-06-06T10:00:00.000Z',
        },
      ],
      status: 'pago',
      paymentMethod: 'Pix',
      isDemoData: false,
    },
    createIdempotencyKey('step2')
  );

  // Etapa 3: Receita pendente R$ 2.000,00
  const pendingRev = await repo.addTransaction(
    company.id,
    {
      type: 'receita',
      description: 'Consultoria Parcelada',
      category: 'Consultoria / Projetos',
      amount: 2000,
      date: '2026-06-07',
      dueDate: '2026-06-25',
      settlements: [],
      status: 'pendente',
      paymentMethod: 'Boleto',
      activityBucket: 'servicos',
      isDemoData: false,
    },
    createIdempotencyKey('step3')
  );

  // Etapa 4: Despesa pendente R$ 800,00 (vencimento futuro para reabrir como pendente após estorno)
  const pendingExp = await repo.addTransaction(
    company.id,
    {
      type: 'despesa',
      description: 'Fornecedor Equipamento',
      category: 'Fornecedores / Estoque',
      amount: 800,
      date: '2026-06-08',
      dueDate: '2026-12-30',
      settlements: [],
      status: 'pendente',
      paymentMethod: 'Boleto',
      isDemoData: false,
    },
    createIdempotencyKey('step4')
  );

  // Etapa 5: Baixa parcial +R$ 500,00 na receita pendente (com replay idempotente)
  const partialKey = createIdempotencyKey('step5');
  const afterPartial = await repo.recordTransactionSettlement(
    company.id,
    pendingRev.id,
    { amount: 500, date: '2026-06-10', paymentMethod: 'Pix', notes: 'Entrada' },
    partialKey
  );
  assert.equal(afterPartial.status, 'parcial');
  // Replay da mesma baixa não duplica
  const afterPartialReplay = await repo.recordTransactionSettlement(
    company.id,
    pendingRev.id,
    { amount: 500, date: '2026-06-10', paymentMethod: 'Pix', notes: 'Entrada' },
    partialKey
  );
  assert.equal(afterPartialReplay.settlements?.length, 1);

  // Etapa 6: Bloqueio de baixa excedente (+R$ 1.600,00 quando restam R$ 1.500,00)
  await assert.rejects(
    repo.recordTransactionSettlement(
      company.id,
      pendingRev.id,
      { amount: 1600, date: '2026-06-11', paymentMethod: 'Pix' },
      createIdempotencyKey('step6-excess')
    ),
    /excede o saldo pendente/i
  );

  // Etapa 7: Quitação do saldo restante +R$ 1.500,00
  const settledRev = await repo.recordTransactionSettlement(
    company.id,
    pendingRev.id,
    { amount: 1500, date: '2026-06-12', paymentMethod: 'Pix', notes: 'Quitação' },
    createIdempotencyKey('step7')
  );
  assert.equal(settledRev.status, 'pago');

  // Etapa 8: Pagamento total da despesa pendente -R$ 800,00
  const paidExp = await repo.recordTransactionSettlement(
    company.id,
    pendingExp.id,
    { amount: 800, date: '2026-06-13', paymentMethod: 'Pix', notes: 'Pagamento total' },
    createIdempotencyKey('step8')
  );
  assert.equal(paidExp.status, 'pago');
  const expSettlementId = paidExp.settlements?.[0]?.id;
  assert.ok(expSettlementId);

  // Etapa 9: Estorno da baixa da despesa (+R$ 800,00 volta ao caixa, despesa volta a pendente)
  const reversedExp = await repo.reverseTransactionSettlement(
    company.id,
    pendingExp.id,
    expSettlementId,
    'Pagamento devolvido pelo banco',
    '2026-06-14',
    createIdempotencyKey('step9')
  );
  assert.equal(reversedExp.status, 'pendente');

  // Verificação final consolidada
  const workspace = await repo.getCompanyWorkspace(company.id);
  assert.ok(workspace);
  const summary = calculatePeriodFinancialSummary(
    workspace.company,
    workspace.transactions,
    {
      id: 'current_year',
      label: 'Ano 2026',
      shortLabel: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      referenceYear: 2026,
    },
    '2026-06-15'
  );

  // Saldo em caixa: 10000 + 1500 - 350 + 500 + 1500 - 800 + 800 = 13150
  assert.equal(summary.availableBalance, 13150);
  // Faturamento anual (competência): 1500 + 2000 = 3500
  assert.equal(summary.annualBilling, 3500);
  // Contas a receber: 0
  assert.equal(summary.receivablesOpen, 0);
  // Contas a pagar: 800 (reaberta pelo estorno)
  assert.equal(summary.payablesOpen, 800);
});

// ---------------------------------------------------------------------------
// Verificação estática da migração SQL incremental 002 (QA 2.0.1)
// ---------------------------------------------------------------------------
test('Migração 002 (QA 2.0.1): garante ausência de pg_catalog.current_user e presença de todas as proteções estruturais, idempotência obrigatória, UPSERT e reload PostgREST', () => {
  const sqlPath = path.resolve(
    process.cwd(),
    'supabase/migrations/002_qa2_phase1_security_integrity.sql'
  );
  const sql = fs.readFileSync(sqlPath, 'utf8');

  // Regra histórica: nunca usar pg_catalog.current_user
  assert.equal(sql.includes('pg_catalog.current_user'), false);

  // BUG-003: tabela platform_settings + RLS + RPC MASTER + limpeza de preferences
  assert.match(sql, /create table if not exists public\.platform_settings/i);
  assert.match(sql, /alter table public\.platform_settings enable row level security/i);
  assert.match(sql, /rpc_master_update_platform_support_settings/i);
  assert.match(sql, /neomeioficial@gmail\.com/i);
  assert.match(sql, /supportChannelContact/);
  assert.match(sql, /supportChannelLabel/);

  // BUG-006: INSERT/UPDATE column-level grants + triggers de guarda + UPSERT compatível + recálculo total_billed_cents + sync auth email
  assert.match(sql, /revoke update on public\.companies from authenticated/i);
  assert.match(sql, /revoke insert, update on public\.customers from authenticated/i);
  assert.match(sql, /revoke insert, update on public\.catalog_items from authenticated/i);
  assert.match(sql, /revoke insert, update on public\.pricing_simulations from authenticated/i);
  assert.match(sql, /revoke insert, update on public\.fiscal_obligations from authenticated/i);
  assert.match(sql, /revoke insert, update on public\.company_fiscal_references_by_year from authenticated/i);
  assert.match(sql, /revoke insert, update on public\.irpf_year_records from authenticated/i);
  assert.match(sql, /revoke update on public\.user_profiles from authenticated/i);
  assert.match(sql, /guard_company_protected_columns/i);
  assert.match(sql, /guard_customer_protected_columns/i);
  assert.match(sql, /guard_tenant_row_identity/i);
  assert.match(sql, /guard_company_fiscal_ref_identity/i);
  assert.match(sql, /guard_irpf_record_identity/i);
  assert.match(sql, /_recalculate_customer_total_billed/i);
  assert.match(sql, /trg_transactions_sync_customer_billed/i);
  assert.match(sql, /handle_auth_user_email_updated/i);
  assert.match(sql, /on_auth_user_updated_neo_mei/i);
  assert.match(sql, /rpc_master_update_company_status/i);
  assert.match(
    sql,
    /'current_month',\s*'previous_month',\s*'last_3_months',\s*'last_6_months',\s*'current_year'/
  );

  // BUG-001 (QA 2.0.1): delete_transaction na lista v_requires_key e sem default null
  assert.match(sql, /'cancel_transaction',\s*'delete_transaction'/);
  assert.match(
    sql,
    /create or replace function public\.rpc_delete_transaction\(\s*p_company_id uuid,\s*p_transaction_id uuid,\s*p_idempotency_key text\s*\)/i
  );
  assert.equal(
    /rpc_delete_transaction\([\s\S]{0,160}default null/i.test(sql),
    false,
    'rpc_delete_transaction não pode mais aceitar p_idempotency_key default null'
  );
  assert.match(
    sql,
    /grant execute on function public\.rpc_delete_transaction\(uuid, uuid, text\) to authenticated/i
  );

  // Ciclo de vida atômico de estoque (DEFECT-06) + reconciliação (DEFECT-07) + SHA-256 completo (DEFECT-05)
  assert.match(sql, /create or replace function public\._apply_atomic_stock_transition\(/i);
  assert.match(sql, /create or replace function public\.rpc_create_transaction\(/i);
  assert.match(sql, /create or replace function public\.rpc_update_transaction\(/i);
  assert.match(sql, /create or replace function public\.rpc_cancel_transaction\(/i);
  assert.match(sql, /create or replace function public\.rpc_check_idempotency_status\(/i);
  assert.match(sql, /stock_adjusted_atomically/i);

  // Recarga do cache PostgREST após commit
  assert.match(sql, /notify pgrst,\s*'reload schema';/i);
});

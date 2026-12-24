import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySettlementToTransaction,
  buildCashFlowSeries,
  buildCashLedgerMovements,
  buildRecurringExpenseDrafts,
  calculateAdvancedPricing,
  calculateAnnualRevenueReport,
  calculateAvailableCashBalance,
  calculateCatalogItemPerformance,
  calculateCustomerFinancialProfile,
  calculateIrpfSupportSummary,
  calculatePeriodFinancialSummary,
  calculateTransactionLineTotal,
  deriveTransactionStatus,
  getTransactionPaidAmount,
  getTransactionRemainingAmount,
  resolvePeriodRange,
  reverseSettlementOnTransaction,
  validateSettlementAmount,
} from './financialCalculationService';
import { CatalogItem, Company, Customer, FinancialTransaction } from '../../types/domain';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp-test',
    ownerUserId: 'user-1',
    legalName: 'Teste MEI',
    tradeName: 'Teste MEI',
    cnpj: '12.345.678/0001-90',
    activityType: 'comercio_servicos',
    cnaeDescription: 'Serviços',
    city: 'São Paulo',
    state: 'SP',
    email: 'teste@mei.br',
    phone: '11999999999',
    openingBalance: 1000,
    openingBalanceDate: '2026-01-01',
    status: 'ativa',
    onboardingCompleted: true,
    fiscalParameters: {
      annualRevenueLimitReference: 81000,
      alertThresholdPercent: 80,
      dasDueDay: 20,
      estimatedMonthlyDasReference: 76.9,
      referenceYear: 2026,
      isOfficiallyValidated: false,
      lastUpdatedAt: '2026-01-01',
      note: 'Parâmetro de referência configurável',
    },
    createdAt: '2026-01-01',
    isDemoData: false,
    ...overrides,
  };
}

function makeTx(overrides: Partial<FinancialTransaction> = {}): FinancialTransaction {
  return {
    id: 'tx-1',
    companyId: 'comp-test',
    type: 'receita',
    description: 'Serviço teste',
    category: 'Prestação de Serviços',
    amount: 500,
    date: '2026-03-10',
    dueDate: '2026-03-20',
    status: 'pendente',
    paymentMethod: 'Pix',
    activityBucket: 'servicos',
    isDemoData: false,
    ...overrides,
  };
}

test('Saldo inicial nunca compõe faturamento e respeita data de referência no caixa', () => {
  const company = makeCompany({ openingBalance: 2500.5, openingBalanceDate: '2026-03-01' });
  const txs: FinancialTransaction[] = [
    makeTx({
      id: 'tx-before',
      amount: 300,
      date: '2026-02-15',
      dueDate: '2026-02-15',
      settlementDate: '2026-02-15',
      status: 'pago',
    }),
    makeTx({
      id: 'tx-after',
      amount: 100.1,
      date: '2026-03-05',
      dueDate: '2026-03-05',
      settlementDate: '2026-03-05',
      status: 'pago',
    }),
    makeTx({
      id: 'tx-exp',
      type: 'despesa',
      amount: 50.2,
      date: '2026-03-06',
      dueDate: '2026-03-06',
      settlementDate: '2026-03-06',
      status: 'pago',
    }),
  ];

  const period = resolvePeriodRange('current_month', '2026-03-15');
  const summary = calculatePeriodFinancialSummary(company, txs, period, '2026-03-15');

  assert.equal(summary.periodBilling, 100.1);
  assert.equal(summary.availableBalance, 2550.4); // 2500.50 + 100.10 - 50.20 (ignora 2026-02-15)
  assert.equal(summary.annualBilling, 400.1); // 300 + 100.10 (não soma 2500.50 de saldo inicial)
});

test('Recebimento parcial, total e bloqueio de baixa acima do saldo pendente', () => {
  const tx = makeTx({ amount: 300.3, status: 'pendente' });

  const overValidation = validateSettlementAmount(tx, 300.31);
  assert.equal(overValidation.valid, false);

  const partial = applySettlementToTransaction(
    tx,
    { amount: 100.1, date: '2026-03-12', paymentMethod: 'Pix' },
    '2026-03-15'
  );
  assert.equal(partial.status, 'parcial');
  assert.equal(getTransactionPaidAmount(partial), 100.1);
  assert.equal(getTransactionRemainingAmount(partial), 200.2);

  // Tentar baixar mais do que o saldo restante deve lançar erro
  assert.throws(() =>
    applySettlementToTransaction(
      partial,
      { amount: 200.21, date: '2026-03-14', paymentMethod: 'Pix' },
      '2026-03-15'
    )
  );

  const full = applySettlementToTransaction(
    partial,
    { amount: 200.2, date: '2026-03-15', paymentMethod: 'Pix' },
    '2026-03-15'
  );
  assert.equal(full.status, 'pago');
  assert.equal(getTransactionPaidAmount(full), 300.3);
  assert.equal(getTransactionRemainingAmount(full), 0);
});

test('Estorno exige justificativa, recalcula status e ajusta saldo de caixa sem duplicação', () => {
  const company = makeCompany({ openingBalance: 1000, openingBalanceDate: '2026-01-01' });
  const tx = makeTx({ amount: 400, date: '2026-03-10', dueDate: '2026-03-25', status: 'pendente' });

  const settled = applySettlementToTransaction(
    tx,
    { amount: 400, date: '2026-03-12', paymentMethod: 'Pix' },
    '2026-03-15'
  );
  assert.equal(calculateAvailableCashBalance(company, [settled]), 1400);

  const settlementId = settled.settlements![0].id;

  // Estorno sem justificativa deve falhar
  assert.throws(() => reverseSettlementOnTransaction(settled, settlementId, '   ', '2026-03-13'));

  const reversed = reverseSettlementOnTransaction(
    settled,
    settlementId,
    'Pix devolvido pelo cliente',
    '2026-03-13',
    '2026-03-15'
  );
  assert.equal(reversed.status, 'pendente');
  assert.equal(getTransactionPaidAmount(reversed), 0);
  assert.equal(getTransactionRemainingAmount(reversed), 400);
  assert.equal(calculateAvailableCashBalance(company, [reversed]), 1000);

  // Não pode estornar a mesma baixa duas vezes
  assert.throws(() =>
    reverseSettlementOnTransaction(reversed, settlementId, 'Tentativa duplicada', '2026-03-14')
  );
});

test('Cancelamento exclui lançamento do faturamento, caixa e saldos em aberto', () => {
  const company = makeCompany({ openingBalance: 500, openingBalanceDate: '2026-01-01' });
  const active = makeTx({ id: 'tx-ok', amount: 200, status: 'pago', settlementDate: '2026-03-10' });
  const cancelled = makeTx({
    id: 'tx-cancel',
    amount: 900,
    status: 'cancelado',
    settlementDate: '2026-03-11',
  });

  const period = resolvePeriodRange('current_month', '2026-03-15');
  const summary = calculatePeriodFinancialSummary(company, [active, cancelled], period, '2026-03-15');

  assert.equal(summary.periodBilling, 200);
  assert.equal(summary.availableBalance, 700);
  assert.equal(summary.receivablesOpen, 0);
  assert.equal(summary.cancelledTransactionCount, 1);
  assert.equal(deriveTransactionStatus(cancelled, '2026-03-15'), 'cancelado');
});

test('Despesas recorrentes evitam duplicidade na mesma competência', () => {
  const baseExpense: Omit<FinancialTransaction, 'id' | 'companyId'> = {
    type: 'despesa',
    description: 'Internet Fibra',
    category: 'Aluguel e Utilidades',
    amount: 129.9,
    date: '2026-01-10',
    dueDate: '2026-01-15',
    status: 'pendente',
    paymentMethod: 'Boleto',
    isDemoData: false,
  };

  const firstRun = buildRecurringExpenseDrafts(baseExpense, 'mensal', 3, []);
  assert.equal(firstRun.length, 3);
  assert.equal(firstRun[0].date, '2026-01-10');
  assert.equal(firstRun[1].date, '2026-02-10');
  assert.equal(firstRun[2].date, '2026-03-10');

  const persisted: FinancialTransaction[] = firstRun.map((d, idx) => ({
    ...d,
    id: `tx-rec-${idx}`,
    companyId: 'comp-test',
  }));

  // Segunda geração idêntica deve criar 0 duplicatas
  const secondRun = buildRecurringExpenseDrafts(baseExpense, 'mensal', 3, persisted);
  assert.equal(secondRun.length, 0);

  // Expandir para 5 meses cria apenas os 2 meses novos (abril e maio)
  const expanded = buildRecurringExpenseDrafts(baseExpense, 'mensal', 5, persisted);
  assert.equal(expanded.length, 2);
  assert.equal(expanded[0].date, '2026-04-10');
  assert.equal(expanded[1].date, '2026-05-10');
});

test('Precificação diferencia corretamente Margem de Lucro vs Markup e valida limites', () => {
  const res = calculateAdvancedPricing({
    unitCost: 80,
    additionalCosts: 20, // custo base = 100
    proportionalExpensesPercent: 10,
    salesFeesPercent: 5,
    commissionPercent: 5,
    desiredProfitMarginPercent: 30, // total = 50%, divisor = 0.5 => preço = 200
  });

  assert.equal(res.isValid, true);
  assert.equal(res.baseCost, 100);
  assert.equal(res.suggestedPrice, 200);
  assert.equal(res.estimatedUnitProfit, 60);
  assert.equal(Math.round(res.effectiveProfitMarginPercent), 30); // 60 / 200 = 30%
  assert.equal(Math.round(res.markupPercent), 100); // (200 - 100) / 100 = 100%
  assert.equal(res.markupMultiplier, 2);
  assert.equal(res.scenarios.length, 6);

  const invalid = calculateAdvancedPricing({
    unitCost: 100,
    additionalCosts: 0,
    proportionalExpensesPercent: 30,
    salesFeesPercent: 30,
    commissionPercent: 10,
    desiredProfitMarginPercent: 30, // soma = 100% >= 95%
  });
  assert.equal(invalid.isValid, false);
});

test('Cálculo de linha de receita (quantidade × unitário − desconto) com precisão de centavos', () => {
  assert.equal(calculateTransactionLineTotal(3, 33.33, 0.99), 99);
  assert.equal(calculateTransactionLineTotal(2, 50, 150), 0); // nunca negativo
});

test('Faturamento anual calcula limite proporcional e exclui transferências internas', () => {
  const company = makeCompany({
    fiscalParametersByYear: {
      2026: {
        annualRevenueLimitReference: 81000,
        proportionalStartMonth: 7, // jul..dez = 6 meses => 40500
        alertThresholdPercent: 80,
        dasDueDay: 20,
        estimatedMonthlyDasReference: 76.9,
        referenceYear: 2026,
        isOfficiallyValidated: false,
        lastUpdatedAt: '2026-07-01',
        note: 'Abertura em julho',
      },
    },
  });

  const txs: FinancialTransaction[] = [
    makeTx({ id: 't1', amount: 10000, date: '2026-07-10', activityBucket: 'servicos' }),
    makeTx({ id: 't2', amount: 5000, date: '2026-08-10', activityBucket: 'comercio' }),
    makeTx({
      id: 't3-transfer',
      amount: 9000,
      date: '2026-08-15',
      isInternalTransfer: true,
    }),
  ];

  const report = calculateAnnualRevenueReport(company, txs, 2026, '2026-08-20');
  assert.equal(report.isProportional, true);
  assert.equal(report.effectiveLimit, 40500);
  assert.equal(report.accumulatedBilling, 15000); // exclui transferência interna
  assert.equal(report.commerceBilling, 5000);
  assert.equal(report.servicesBilling, 10000);
  assert.equal(report.remainingAmount, 25500);
});

test('Fluxo de caixa separa realizado de projetado e suporta filtros e granularidades', () => {
  const company = makeCompany({ openingBalance: 1000, openingBalanceDate: '2026-01-01' });
  const txs: FinancialTransaction[] = [
    makeTx({
      id: 'real-in',
      amount: 500,
      category: 'Serviços',
      date: '2026-03-05',
      dueDate: '2026-03-05',
      settlementDate: '2026-03-05',
      status: 'pago',
    }),
    makeTx({
      id: 'proj-in',
      amount: 300,
      category: 'Serviços',
      date: '2026-03-06',
      dueDate: '2026-03-25',
      status: 'pendente',
    }),
    makeTx({
      id: 'other-cat',
      type: 'despesa',
      amount: 200,
      category: 'Aluguel',
      date: '2026-03-07',
      dueDate: '2026-03-07',
      settlementDate: '2026-03-07',
      status: 'pago',
    }),
  ];

  const period = resolvePeriodRange('current_month', '2026-03-15');
  const monthly = buildCashFlowSeries(company, txs, 'mensal', period, 'Serviços');
  const march = monthly[2];
  assert.equal(march.realizadoEntradas, 500);
  assert.equal(march.projetadoEntradas, 300);
  assert.equal(march.realizadoSaidas, 0); // filtrado fora Aluguel

  const daily = buildCashFlowSeries(company, txs, 'diario', period);
  assert.equal(daily.length, 31);

  const annual = buildCashFlowSeries(company, txs, 'anual', period);
  assert.equal(annual.length, 3);

  const ledgerWithProj = buildCashLedgerMovements(txs, { includeProjected: true });
  assert.equal(ledgerWithProj.filter((m) => m.isProjected).length, 1);
  assert.equal(ledgerWithProj.filter((m) => !m.isProjected).length, 2);
});

test('Ficha de cliente, desempenho de item do catálogo e salvaguarda do IRPF não validado', () => {
  const company = makeCompany(); // 2026 não validado oficialmente
  const customer: Customer = {
    id: 'c1',
    companyId: 'comp-test',
    name: 'Cliente Alfa',
    documentType: 'CNPJ',
    documentNumber: '11.222.333/0001-44',
    email: 'alfa@teste.com',
    phone: '11988887777',
    city: 'São Paulo',
    status: 'ativo',
    totalBilled: 0,
    createdAt: '2026-01-01',
    isDemoData: false,
  };
  const item: CatalogItem = {
    id: 'cat-1',
    companyId: 'comp-test',
    type: 'servico',
    sku: 'SRV-01',
    name: 'Consultoria',
    category: 'Serviços',
    unit: 'h',
    unitCost: 50,
    salePrice: 200,
    active: true,
    isDemoData: false,
  };

  const txs: FinancialTransaction[] = [
    makeTx({
      id: 'sale-1',
      customerId: 'c1',
      customerName: 'Cliente Alfa',
      catalogItemId: 'cat-1',
      catalogItemName: 'Consultoria',
      quantity: 2,
      amount: 400,
      date: '2026-02-01',
      dueDate: '2026-02-10',
      status: 'pendente',
    }),
  ];

  const profile = calculateCustomerFinancialProfile(customer, txs, '2026-03-15');
  assert.equal(profile.totalPurchased, 400);
  assert.equal(profile.pendingBalance, 400);
  assert.equal(profile.isDelinquent, true);

  const perf = calculateCatalogItemPerformance(item, txs);
  assert.equal(perf.unitsSold, 2);
  assert.equal(perf.grossRevenue, 400);
  assert.equal(perf.estimatedProfit, 300);

  // IRPF para ano não validado oficialmente deve desabilitar parcela isenta/tributável
  const irpfUnvalidated = calculateIrpfSupportSummary(company, txs, undefined, 2027);
  assert.equal(irpfUnvalidated.calculationsEnabled, false);
  assert.equal(irpfUnvalidated.estimatedExemptShare, null);
  assert.equal(irpfUnvalidated.estimatedTaxableShare, null);
});

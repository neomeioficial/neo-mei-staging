import {
  CatalogItem,
  Company,
  Customer,
  FinancialTransaction,
  FiscalParameters,
  IrpfYearRecord,
  PaymentMethod,
  PeriodPresetId,
  PeriodRange,
  TransactionSettlement,
  TransactionStatus,
} from '../../types/domain';
import {
  addMoney,
  fromCents,
  mulMoney,
  roundMoney,
  subMoney,
  toCents,
} from '../../domain/money';
import { formatBRL, formatPercent, getMonthFullLabel, getMonthShortLabel } from '../../domain/formatters';

export interface PeriodFinancialSummary {
  openingBalance: number;
  openingBalanceDate: string;
  availableBalance: number;

  // Período selecionado — Competência vs Caixa
  periodBilling: number; // Faturamento registrado no período (competência, exclui cancelados, transferências internas e saldo inicial)
  periodCashReceipts: number; // Recebimentos efetivos no período (inclui parciais e abate estornos)
  periodRegisteredExpenses: number; // Despesas registradas no período (competência)
  periodCashPayments: number; // Pagamentos efetivos no período (inclui parciais e abate estornos)

  // Resultados
  periodAccrualResult: number;
  periodAccrualMarginPercent: number;
  periodCashResult: number;

  // Saldo em aberto (considera baixas parciais e exclui cancelados)
  receivablesOpen: number;
  receivablesOverdue: number;
  receivablesOpenCount: number;
  payablesOpen: number;
  payablesOverdue: number;
  payablesOpenCount: number;

  // Faturamento anual (competência no exercício, versionado por ano)
  annualBilling: number;
  annualCashReceipts: number;
  annualLimitReference: number;
  annualProportionalLimit: number;
  annualLimitUsagePercent: number;
  annualRemainingReference: number;
  fiscalParametersForYear: FiscalParameters;

  activeTransactionCount: number;
  cancelledTransactionCount: number;
}

export interface MonthlyFinancialPoint {
  monthKey: string; // YYYY-MM
  label: string;
  faturamento: number;
  despesasRegistradas: number;
  resultadoCompetencia: number;
  recebimentos: number;
  pagamentos: number;
  resultadoCaixa: number;
  saldoCaixa: number;
  projetadoEntradas: number;
  projetadoSaidas: number;
  saldoProjetado: number;
  comercio: number;
  servicos: number;
}

export type CashFlowGranularity = 'diario' | 'mensal' | 'anual';

export interface CashFlowPoint {
  key: string;
  label: string;
  realizadoEntradas: number;
  realizadoSaidas: number;
  saldoRealizado: number;
  projetadoEntradas: number;
  projetadoSaidas: number;
  saldoProjetado: number;
}

export interface CashLedgerMovement {
  id: string;
  transactionId: string;
  date: string;
  type: 'receita' | 'despesa';
  description: string;
  category: string;
  paymentMethod: PaymentMethod;
  amount: number;
  isReversal: boolean;
  isProjected: boolean;
  reason?: string;
}

export interface FinancialAlert {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  actionModule:
    | 'contas-pagar'
    | 'contas-receber'
    | 'faturamento-anual'
    | 'fluxo-caixa'
    | 'fiscal-tributario';
  actionLabel: string;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  sharePercent: number;
}

export interface CustomerFinancialProfile {
  customer: Customer;
  purchaseHistory: FinancialTransaction[];
  totalPurchased: number;
  totalReceived: number;
  pendingBalance: number;
  overdueBalance: number;
  isDelinquent: boolean;
  lastPurchaseDate: string | null;
}

export interface CatalogItemPerformance {
  item: CatalogItem;
  salesHistory: FinancialTransaction[];
  unitsSold: number;
  grossRevenue: number;
  estimatedTotalCost: number;
  estimatedProfit: number;
  grossMarginPercent: number;
}

export interface AdvancedPricingInput {
  unitCost: number;
  additionalCosts: number;
  proportionalExpensesPercent: number;
  salesFeesPercent: number;
  commissionPercent: number;
  desiredProfitMarginPercent: number;
}

export interface PricingScenario {
  label: string;
  price: number;
  totalDeductions: number;
  netProfit: number;
  profitMarginPercent: number;
  markupPercent: number;
}

export interface AdvancedPricingOutput {
  baseCost: number;
  suggestedPrice: number;
  proportionalExpensesValue: number;
  salesFeesValue: number;
  commissionValue: number;
  estimatedUnitProfit: number;
  effectiveProfitMarginPercent: number;
  markupPercent: number; // (Preço - CustoBase) / CustoBase * 100
  markupMultiplier: number; // Preço / CustoBase
  scenarios: PricingScenario[];
  isValid: boolean;
  validationMessage?: string;
}

export interface AnnualRevenueReport {
  year: number;
  parameters: FiscalParameters;
  monthly: MonthlyFinancialPoint[];
  accumulatedBilling: number;
  accumulatedCashReceipts: number;
  commerceBilling: number;
  servicesBilling: number;
  annualReferenceLimit: number;
  effectiveLimit: number;
  isProportional: boolean;
  usagePercent: number;
  remainingAmount: number;
  projectedAnnualBilling: number;
  averageMonthlyBilling: number;
}

export interface IrpfSupportSummary {
  year: number;
  annualRevenues: number;
  commerceRevenues: number;
  servicesRevenues: number;
  registeredExpenses: number;
  estimatedMeiProfit: number;
  ownerWithdrawals: number;
  profitDistributions: number;
  hasFormalAccounting: boolean;
  calculationsEnabled: boolean;
  disabledReason?: string;
  estimatedExemptShare: number | null;
  estimatedTaxableShare: number | null;
}

function toIsoDate(year: number, monthIndexZeroBased: number, day: number): string {
  const m = String(monthIndexZeroBased + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function getLastDayOfMonth(year: number, monthIndexZeroBased: number): number {
  return new Date(year, monthIndexZeroBased + 1, 0).getDate();
}

export function resolvePeriodRange(
  preset: PeriodPresetId,
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): PeriodRange {
  const [yStr, mStr] = referenceDateIso.split('-');
  const refYear = Number(yStr) || new Date().getFullYear();
  const refMonth = (Number(mStr) || new Date().getMonth() + 1) - 1;

  if (preset === 'current_month') {
    const lastDay = getLastDayOfMonth(refYear, refMonth);
    return {
      id: preset,
      label: `${getMonthFullLabel(refMonth)} de ${refYear}`,
      shortLabel: `${getMonthShortLabel(refMonth)}/${refYear}`,
      startDate: toIsoDate(refYear, refMonth, 1),
      endDate: toIsoDate(refYear, refMonth, lastDay),
      referenceYear: refYear,
    };
  }

  if (preset === 'previous_month') {
    const prevDate = new Date(refYear, refMonth - 1, 1);
    const py = prevDate.getFullYear();
    const pm = prevDate.getMonth();
    const lastDay = getLastDayOfMonth(py, pm);
    return {
      id: preset,
      label: `${getMonthFullLabel(pm)} de ${py}`,
      shortLabel: `${getMonthShortLabel(pm)}/${py}`,
      startDate: toIsoDate(py, pm, 1),
      endDate: toIsoDate(py, pm, lastDay),
      referenceYear: py,
    };
  }

  if (preset === 'last_3_months') {
    const startRef = new Date(refYear, refMonth - 2, 1);
    const lastDay = getLastDayOfMonth(refYear, refMonth);
    return {
      id: preset,
      label: `Últimos 3 meses (${getMonthShortLabel(startRef.getMonth())}/${startRef.getFullYear()} – ${getMonthShortLabel(refMonth)}/${refYear})`,
      shortLabel: 'Últimos 3 meses',
      startDate: toIsoDate(startRef.getFullYear(), startRef.getMonth(), 1),
      endDate: toIsoDate(refYear, refMonth, lastDay),
      referenceYear: refYear,
    };
  }

  if (preset === 'last_6_months') {
    const startRef = new Date(refYear, refMonth - 5, 1);
    const lastDay = getLastDayOfMonth(refYear, refMonth);
    return {
      id: preset,
      label: `Últimos 6 meses (${getMonthShortLabel(startRef.getMonth())}/${startRef.getFullYear()} – ${getMonthShortLabel(refMonth)}/${refYear})`,
      shortLabel: 'Últimos 6 meses',
      startDate: toIsoDate(startRef.getFullYear(), startRef.getMonth(), 1),
      endDate: toIsoDate(refYear, refMonth, lastDay),
      referenceYear: refYear,
    };
  }

  return {
    id: 'current_year',
    label: `Ano completo (${refYear})`,
    shortLabel: `Ano ${refYear}`,
    startDate: `${refYear}-01-01`,
    endDate: `${refYear}-12-31`,
    referenceYear: refYear,
  };
}

export function isDateInRange(isoDate: string, startDate: string, endDate: string): boolean {
  const normalized = (isoDate || '').slice(0, 10);
  return normalized >= startDate && normalized <= endDate;
}

export function getCompetenceDate(tx: FinancialTransaction): string {
  return (tx.date || '').slice(0, 10);
}

export function getOpeningBalanceReferenceDate(company: Company): string {
  return (company.openingBalanceDate || company.createdAt || '1970-01-01').slice(0, 10);
}

/**
 * Retorna os parâmetros fiscais versionados para o ano informado.
 * Nunca inventa validação oficial para 2027.
 */
export function getFiscalParametersForYear(company: Company, year: number): FiscalParameters {
  const fromMap = company.fiscalParametersByYear?.[year];
  if (fromMap) return fromMap;
  if (company.fiscalParameters.referenceYear === year) {
    return {
      ...company.fiscalParameters,
      officialSource:
        company.fiscalParameters.officialSource ??
        'Parâmetro configurável — sujeito à validação oficial',
      isOfficiallyValidated: company.fiscalParameters.isOfficiallyValidated ?? false,
    };
  }
  return {
    annualRevenueLimitReference: company.fiscalParameters.annualRevenueLimitReference,
    alertThresholdPercent: company.fiscalParameters.alertThresholdPercent,
    dasDueDay: company.fiscalParameters.dasDueDay,
    estimatedMonthlyDasReference: company.fiscalParameters.estimatedMonthlyDasReference,
    referenceYear: year,
    officialSource:
      year >= 2027
        ? 'Parâmetro configurável — aguardando publicação oficial para 2027'
        : 'Parâmetro de referência configurável pelo titular',
    isOfficiallyValidated: false,
    lastUpdatedAt: company.fiscalParameters.lastUpdatedAt,
    note: `Parâmetro configurável para o exercício ${year}, sujeito à confirmação oficial.`,
  };
}

/**
 * Retorna os eventos efetivos de liquidação/estorno de uma transação.
 * Mantém compatibilidade com lançamentos antigos sem array `settlements`.
 */
export function getTransactionSettlements(tx: FinancialTransaction): TransactionSettlement[] {
  if (tx.settlements && tx.settlements.length > 0) {
    return tx.settlements;
  }
  if (tx.status === 'pago') {
    return [
      {
        id: `legacy-stl-${tx.id}`,
        amount: roundMoney(tx.amount),
        date: (tx.settlementDate || tx.date).slice(0, 10),
        paymentMethod: tx.paymentMethod,
        createdAt: tx.settlementDate || tx.date,
      },
    ];
  }
  return [];
}

/**
 * Total efetivamente recebido/pago (em centavos precisos), descontando estornos.
 * Registros cancelados sempre retornam 0.
 */
export function getTransactionPaidAmount(tx: FinancialTransaction): number {
  if (tx.status === 'cancelado') return 0;
  const settlements = getTransactionSettlements(tx);
  let netCents = 0;
  for (const s of settlements) {
    netCents += s.isReversal ? -toCents(s.amount) : toCents(s.amount);
  }
  const clamped = Math.max(0, Math.min(toCents(tx.amount), netCents));
  return fromCents(clamped);
}

export function getTransactionRemainingAmount(tx: FinancialTransaction): number {
  if (tx.status === 'cancelado') return 0;
  const remainingCents = Math.max(0, toCents(tx.amount) - toCents(getTransactionPaidAmount(tx)));
  return fromCents(remainingCents);
}

export function getEffectiveSettlementDate(tx: FinancialTransaction): string {
  const activeSettlements = getTransactionSettlements(tx).filter((s) => !s.isReversal);
  if (activeSettlements.length > 0) {
    return activeSettlements
      .map((s) => s.date.slice(0, 10))
      .sort()
      .slice(-1)[0];
  }
  return (tx.settlementDate || tx.date || '').slice(0, 10);
}

export function deriveTransactionStatus(
  tx: Pick<FinancialTransaction, 'status' | 'amount' | 'dueDate' | 'settlements' | 'date' | 'settlementDate' | 'paymentMethod' | 'id'>,
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): TransactionStatus {
  if (tx.status === 'cancelado') return 'cancelado';

  const fullTx = tx as FinancialTransaction;
  const paidCents = toCents(getTransactionPaidAmount(fullTx));
  const totalCents = toCents(tx.amount);

  if (totalCents > 0 && paidCents >= totalCents) {
    return 'pago';
  }
  if (paidCents > 0 && paidCents < totalCents) {
    return 'parcial';
  }
  if (tx.dueDate && tx.dueDate.slice(0, 10) < referenceDateIso) {
    return 'atrasado';
  }
  return 'pendente';
}

export function validateSettlementAmount(
  tx: FinancialTransaction,
  amount: number
): { valid: boolean; error?: string; remaining: number } {
  if (tx.status === 'cancelado') {
    return {
      valid: false,
      error: 'Não é possível registrar baixa em um lançamento cancelado.',
      remaining: 0,
    };
  }
  const remaining = getTransactionRemainingAmount(tx);
  const amountCents = toCents(amount);
  const remainingCents = toCents(remaining);

  if (!Number.isFinite(amount) || amountCents <= 0) {
    return {
      valid: false,
      error: 'Informe um valor de baixa maior que zero.',
      remaining,
    };
  }
  if (amountCents > remainingCents) {
    return {
      valid: false,
      error: `O valor informado (${formatBRL(amount)}) excede o saldo pendente (${formatBRL(remaining)}).`,
      remaining,
    };
  }
  return { valid: true, remaining };
}

export function applySettlementToTransaction(
  tx: FinancialTransaction,
  input: {
    amount: number;
    date: string;
    paymentMethod: PaymentMethod;
    notes?: string;
  },
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): FinancialTransaction {
  const validation = validateSettlementAmount(tx, input.amount);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const existing = getTransactionSettlements(tx);
  const newSettlement: TransactionSettlement = {
    id: `stl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    amount: roundMoney(input.amount),
    date: input.date.slice(0, 10),
    paymentMethod: input.paymentMethod,
    notes: input.notes?.trim() || undefined,
    createdAt: new Date().toISOString(),
  };

  const nextSettlements = [...existing, newSettlement];
  const updated: FinancialTransaction = {
    ...tx,
    settlements: nextSettlements,
    settlementDate: newSettlement.date,
  };
  updated.status = deriveTransactionStatus(updated, referenceDateIso);
  return updated;
}

export function reverseSettlementOnTransaction(
  tx: FinancialTransaction,
  settlementId: string,
  reason: string,
  reversalDate: string = new Date().toISOString().slice(0, 10),
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): FinancialTransaction {
  if (!reason.trim()) {
    throw new Error('Informe uma justificativa para realizar o estorno.');
  }
  const existing = getTransactionSettlements(tx);
  const target = existing.find((s) => s.id === settlementId && !s.isReversal);
  if (!target) {
    throw new Error('Registro de baixa não encontrado para estorno.');
  }
  const alreadyReversed = existing.some(
    (s) => s.isReversal && s.reversedSettlementId === settlementId
  );
  if (alreadyReversed) {
    throw new Error('Esta baixa já foi estornada anteriormente.');
  }

  const reversal: TransactionSettlement = {
    id: `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    amount: roundMoney(target.amount),
    date: reversalDate.slice(0, 10),
    paymentMethod: target.paymentMethod,
    isReversal: true,
    reversedSettlementId: target.id,
    reason: reason.trim(),
    createdAt: new Date().toISOString(),
  };

  const nextSettlements = [...existing, reversal];
  const updated: FinancialTransaction = {
    ...tx,
    settlements: nextSettlements,
  };
  updated.status = deriveTransactionStatus(updated, referenceDateIso);
  updated.settlementDate =
    getTransactionPaidAmount(updated) > 0 ? getEffectiveSettlementDate(updated) : undefined;
  return updated;
}

export function calculateTransactionLineTotal(
  quantity: number,
  unitPrice: number,
  discount: number
): number {
  const gross = mulMoney(unitPrice, quantity);
  return Math.max(0, subMoney(gross, Math.max(0, discount)));
}

/**
 * Gera ocorrências de despesa recorrente evitando duplicidades via `recurrenceKey`.
 */
export function buildRecurringExpenseDrafts(
  baseTx: Omit<FinancialTransaction, 'id' | 'companyId'>,
  frequency: 'mensal' | 'trimestral' | 'anual',
  occurrences: number,
  existingTransactions: FinancialTransaction[],
  templateKey?: string
): Omit<FinancialTransaction, 'id' | 'companyId'>[] {
  const count = Math.min(24, Math.max(1, Math.floor(occurrences)));
  const stepMonths = frequency === 'mensal' ? 1 : frequency === 'trimestral' ? 3 : 12;
  const normalizedBaseKey =
    templateKey ||
    `${baseTx.description.trim().toLowerCase().replace(/\s+/g, '-')}-${baseTx.category.toLowerCase()}-${toCents(baseTx.amount)}`;

  const existingKeys = new Set(
    existingTransactions
      .map((t) => t.recurrence?.recurrenceKey)
      .filter((k): k is string => Boolean(k))
  );

  const [compY, compM, compD] = baseTx.date.split('-').map(Number);
  const [dueY, dueM, dueD] = baseTx.dueDate.split('-').map(Number);

  const drafts: Omit<FinancialTransaction, 'id' | 'companyId'>[] = [];

  for (let i = 0; i < count; i++) {
    const offset = i * stepMonths;
    const targetComp = new Date(compY, compM - 1 + offset, 1);
    const targetCompLast = getLastDayOfMonth(targetComp.getFullYear(), targetComp.getMonth());
    const compIso = toIsoDate(
      targetComp.getFullYear(),
      targetComp.getMonth(),
      Math.min(compD || 1, targetCompLast)
    );

    const targetDue = new Date(dueY, dueM - 1 + offset, 1);
    const targetDueLast = getLastDayOfMonth(targetDue.getFullYear(), targetDue.getMonth());
    const dueIso = toIsoDate(
      targetDue.getFullYear(),
      targetDue.getMonth(),
      Math.min(dueD || 1, targetDueLast)
    );

    const recurrenceKey = `${normalizedBaseKey}::${compIso.slice(0, 7)}`;
    if (existingKeys.has(recurrenceKey)) continue;
    existingKeys.add(recurrenceKey);

    const isFirst = i === 0;
    const occStatus: TransactionStatus = isFirst ? baseTx.status : 'pendente';

    drafts.push({
      ...baseTx,
      description:
        count > 1 ? `${baseTx.description} (${i + 1}/${count})` : baseTx.description,
      date: compIso,
      dueDate: dueIso,
      status: occStatus,
      settlements: isFirst ? baseTx.settlements : [],
      settlementDate: isFirst ? baseTx.settlementDate : undefined,
      recurrence: {
        frequency,
        recurrenceKey,
        occurrenceIndex: i + 1,
        totalOccurrences: count,
      },
    });
  }

  return drafts;
}

/**
 * Saldo de caixa efetivo em centavos inteiros:
 * - Parte do saldo inicial na data de referência (nunca receita)
 * - Soma recebimentos líquidos e subtrai pagamentos líquidos cuja data efetiva >= data de referência
 * - Exclui registros cancelados
 */
export function calculateAvailableCashBalance(
  company: Company,
  transactions: FinancialTransaction[],
  upToDateIso?: string
): number {
  const openingDate = getOpeningBalanceReferenceDate(company);
  let cents = toCents(company.openingBalance);

  for (const tx of transactions) {
    if (tx.status === 'cancelado') continue;
    const settlements = getTransactionSettlements(tx);
    for (const s of settlements) {
      const sDate = s.date.slice(0, 10);
      if (!sDate || sDate < openingDate) continue;
      if (upToDateIso && sDate > upToDateIso) continue;
      const sign = s.isReversal ? -1 : 1;
      const dir = tx.type === 'receita' ? 1 : -1;
      cents += dir * sign * toCents(s.amount);
    }
  }

  return fromCents(cents);
}

/**
 * Consolida os indicadores financeiros principais no período selecionado.
 */
export function calculatePeriodFinancialSummary(
  company: Company,
  transactions: FinancialTransaction[],
  period: PeriodRange,
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): PeriodFinancialSummary {
  const openingBalance = roundMoney(company.openingBalance);
  const openingBalanceDate = getOpeningBalanceReferenceDate(company);
  const fiscalParametersForYear = getFiscalParametersForYear(company, period.referenceYear);

  const activeTransactions = transactions.filter((t) => t.status !== 'cancelado');
  const cancelledTransactionCount = transactions.length - activeTransactions.length;

  const availableBalance = calculateAvailableCashBalance(company, activeTransactions);

  let periodBillingCents = 0;
  let periodCashReceiptsCents = 0;
  let periodRegisteredExpensesCents = 0;
  let periodCashPaymentsCents = 0;

  let receivablesOpenCents = 0;
  let receivablesOverdueCents = 0;
  let receivablesOpenCount = 0;

  let payablesOpenCents = 0;
  let payablesOverdueCents = 0;
  let payablesOpenCount = 0;

  let annualBillingCents = 0;
  let annualCashReceiptsCents = 0;

  const yearStart = `${period.referenceYear}-01-01`;
  const yearEnd = `${period.referenceYear}-12-31`;

  for (const tx of activeTransactions) {
    const compDate = getCompetenceDate(tx);
    const remainingCents = toCents(getTransactionRemainingAmount(tx));
    const derived = deriveTransactionStatus(tx, referenceDateIso);
    const settlements = getTransactionSettlements(tx);

    if (tx.type === 'receita') {
      if (!tx.isInternalTransfer && isDateInRange(compDate, period.startDate, period.endDate)) {
        periodBillingCents += toCents(tx.amount);
      }
      if (!tx.isInternalTransfer && isDateInRange(compDate, yearStart, yearEnd)) {
        annualBillingCents += toCents(tx.amount);
      }

      for (const s of settlements) {
        const sDate = s.date.slice(0, 10);
        const delta = (s.isReversal ? -1 : 1) * toCents(s.amount);
        if (isDateInRange(sDate, period.startDate, period.endDate)) {
          periodCashReceiptsCents += delta;
        }
        if (!tx.isInternalTransfer && isDateInRange(sDate, yearStart, yearEnd)) {
          annualCashReceiptsCents += delta;
        }
      }

      if (remainingCents > 0) {
        receivablesOpenCents += remainingCents;
        receivablesOpenCount += 1;
        if (derived === 'atrasado' || tx.dueDate.slice(0, 10) < referenceDateIso) {
          receivablesOverdueCents += remainingCents;
        }
      }
    } else {
      if (!tx.isInternalTransfer && isDateInRange(compDate, period.startDate, period.endDate)) {
        periodRegisteredExpensesCents += toCents(tx.amount);
      }

      for (const s of settlements) {
        const sDate = s.date.slice(0, 10);
        const delta = (s.isReversal ? -1 : 1) * toCents(s.amount);
        if (isDateInRange(sDate, period.startDate, period.endDate)) {
          periodCashPaymentsCents += delta;
        }
      }

      if (remainingCents > 0) {
        payablesOpenCents += remainingCents;
        payablesOpenCount += 1;
        if (derived === 'atrasado' || tx.dueDate.slice(0, 10) < referenceDateIso) {
          payablesOverdueCents += remainingCents;
        }
      }
    }
  }

  const periodBilling = fromCents(periodBillingCents);
  const periodCashReceipts = fromCents(Math.max(0, periodCashReceiptsCents));
  const periodRegisteredExpenses = fromCents(periodRegisteredExpensesCents);
  const periodCashPayments = fromCents(Math.max(0, periodCashPaymentsCents));
  const periodAccrualResult = subMoney(periodBilling, periodRegisteredExpenses);
  const periodAccrualMarginPercent =
    periodBilling > 0 ? (periodAccrualResult / periodBilling) * 100 : 0;
  const periodCashResult = subMoney(periodCashReceipts, periodCashPayments);

  const annualBilling = fromCents(annualBillingCents);
  const annualCashReceipts = fromCents(Math.max(0, annualCashReceiptsCents));

  const annualLimitReference = Math.max(1, fiscalParametersForYear.annualRevenueLimitReference);
  const propMonth = fiscalParametersForYear.proportionalStartMonth;
  const annualProportionalLimit =
    propMonth && propMonth >= 2 && propMonth <= 12
      ? roundMoney((annualLimitReference / 12) * (13 - propMonth))
      : annualLimitReference;

  const annualLimitUsagePercent = (annualBilling / annualProportionalLimit) * 100;
  const annualRemainingReference = Math.max(0, subMoney(annualProportionalLimit, annualBilling));

  return {
    openingBalance,
    openingBalanceDate,
    availableBalance,
    periodBilling,
    periodCashReceipts,
    periodRegisteredExpenses,
    periodCashPayments,
    periodAccrualResult,
    periodAccrualMarginPercent,
    periodCashResult,
    receivablesOpen: fromCents(receivablesOpenCents),
    receivablesOverdue: fromCents(receivablesOverdueCents),
    receivablesOpenCount,
    payablesOpen: fromCents(payablesOpenCents),
    payablesOverdue: fromCents(payablesOverdueCents),
    payablesOpenCount,
    annualBilling,
    annualCashReceipts,
    annualLimitReference,
    annualProportionalLimit,
    annualLimitUsagePercent,
    annualRemainingReference,
    fiscalParametersForYear,
    activeTransactionCount: activeTransactions.length,
    cancelledTransactionCount,
  };
}

/**
 * Série mensal de 12 meses diferenciando competência, caixa realizado e projeção futura.
 */
export function buildYearlyMonthlySeries(
  company: Company,
  transactions: FinancialTransaction[],
  year: number,
  categoryFilter?: string
): MonthlyFinancialPoint[] {
  const active = transactions.filter((t) => {
    if (t.status === 'cancelado') return false;
    if (categoryFilter && categoryFilter !== 'todas' && t.category !== categoryFilter) return false;
    return true;
  });
  const openingDate = getOpeningBalanceReferenceDate(company);
  const openingYearMonth = openingDate.slice(0, 7);

  let runningCashCents = 0;
  let runningProjectedCents = 0;
  let openingApplied = false;

  if (openingYearMonth < `${year}-01`) {
    runningCashCents = toCents(calculateAvailableCashBalance(company, active, `${year - 1}-12-31`));
    runningProjectedCents = runningCashCents;
    openingApplied = true;
  }

  const points: MonthlyFinancialPoint[] = [];

  for (let m = 0; m < 12; m++) {
    const monthKey = `${year}-${String(m + 1).padStart(2, '0')}`;
    const monthStart = `${monthKey}-01`;
    const monthEnd = `${monthKey}-${String(getLastDayOfMonth(year, m)).padStart(2, '0')}`;

    if (!openingApplied && monthKey >= openingYearMonth) {
      runningCashCents = toCents(company.openingBalance);
      runningProjectedCents = runningCashCents;
      openingApplied = true;
    }

    let faturamentoCents = 0;
    let despesasRegCents = 0;
    let recebimentosCents = 0;
    let pagamentosCents = 0;
    let comercioCents = 0;
    let servicosCents = 0;
    let cashDeltaPostOpening = 0;
    let projInCents = 0;
    let projOutCents = 0;

    for (const tx of active) {
      const compDate = getCompetenceDate(tx);
      const dueDate = (tx.dueDate || tx.date).slice(0, 10);
      const remainingCents = toCents(getTransactionRemainingAmount(tx));

      if (!tx.isInternalTransfer && isDateInRange(compDate, monthStart, monthEnd)) {
        if (tx.type === 'receita') {
          faturamentoCents += toCents(tx.amount);
          if (tx.activityBucket === 'comercio') {
            comercioCents += toCents(tx.amount);
          } else {
            servicosCents += toCents(tx.amount);
          }
        } else {
          despesasRegCents += toCents(tx.amount);
        }
      }

      const settlements = getTransactionSettlements(tx);
      for (const s of settlements) {
        const sDate = s.date.slice(0, 10);
        if (!isDateInRange(sDate, monthStart, monthEnd)) continue;
        const delta = (s.isReversal ? -1 : 1) * toCents(s.amount);
        if (tx.type === 'receita') {
          recebimentosCents += delta;
        } else {
          pagamentosCents += delta;
        }
        if (sDate >= openingDate) {
          cashDeltaPostOpening += (tx.type === 'receita' ? 1 : -1) * delta;
        }
      }

      // Valores projetados (saldo ainda em aberto por data de vencimento)
      if (remainingCents > 0 && isDateInRange(dueDate, monthStart, monthEnd)) {
        if (tx.type === 'receita') {
          projInCents += remainingCents;
        } else {
          projOutCents += remainingCents;
        }
      }
    }

    if (openingApplied) {
      runningCashCents += cashDeltaPostOpening;
      runningProjectedCents += cashDeltaPostOpening + projInCents - projOutCents;
    }

    points.push({
      monthKey,
      label: getMonthShortLabel(m),
      faturamento: fromCents(faturamentoCents),
      despesasRegistradas: fromCents(despesasRegCents),
      resultadoCompetencia: fromCents(faturamentoCents - despesasRegCents),
      recebimentos: fromCents(Math.max(0, recebimentosCents)),
      pagamentos: fromCents(Math.max(0, pagamentosCents)),
      resultadoCaixa: fromCents(recebimentosCents - pagamentosCents),
      saldoCaixa: openingApplied ? fromCents(runningCashCents) : 0,
      projetadoEntradas: fromCents(projInCents),
      projetadoSaidas: fromCents(projOutCents),
      saldoProjetado: openingApplied ? fromCents(runningProjectedCents) : 0,
      comercio: fromCents(comercioCents),
      servicos: fromCents(servicosCents),
    });
  }

  return points;
}

/**
 * Fluxo de caixa configurável por granularidade (diário, mensal, anual) e filtro de categoria.
 */
export function buildCashFlowSeries(
  company: Company,
  transactions: FinancialTransaction[],
  granularity: CashFlowGranularity,
  period: PeriodRange,
  categoryFilter?: string
): CashFlowPoint[] {
  const active = transactions.filter((t) => {
    if (t.status === 'cancelado') return false;
    if (categoryFilter && categoryFilter !== 'todas' && t.category !== categoryFilter) return false;
    return true;
  });

  if (granularity === 'mensal') {
    const yearly = buildYearlyMonthlySeries(company, active, period.referenceYear, categoryFilter);
    return yearly.map((p) => ({
      key: p.monthKey,
      label: p.label,
      realizadoEntradas: p.recebimentos,
      realizadoSaidas: p.pagamentos,
      saldoRealizado: p.saldoCaixa,
      projetadoEntradas: p.projetadoEntradas,
      projetadoSaidas: p.projetadoSaidas,
      saldoProjetado: p.saldoProjetado,
    }));
  }

  if (granularity === 'anual') {
    const years = [period.referenceYear - 1, period.referenceYear, period.referenceYear + 1];
    return years.map((yr) => {
      const series = buildYearlyMonthlySeries(company, active, yr, categoryFilter);
      const last = series[11];
      return {
        key: String(yr),
        label: String(yr),
        realizadoEntradas: fromCents(series.reduce((s, p) => s + toCents(p.recebimentos), 0)),
        realizadoSaidas: fromCents(series.reduce((s, p) => s + toCents(p.pagamentos), 0)),
        saldoRealizado: last?.saldoCaixa ?? 0,
        projetadoEntradas: fromCents(series.reduce((s, p) => s + toCents(p.projetadoEntradas), 0)),
        projetadoSaidas: fromCents(series.reduce((s, p) => s + toCents(p.projetadoSaidas), 0)),
        saldoProjetado: last?.saldoProjetado ?? 0,
      };
    });
  }

  // Granularidade diária dentro do mês/período (limitada a 31 dias mais recentes do range)
  const openingDate = getOpeningBalanceReferenceDate(company);
  const endDateObj = new Date(`${period.endDate}T12:00:00`);
  const startDateObj = new Date(`${period.startDate}T12:00:00`);
  const diffDays = Math.round((endDateObj.getTime() - startDateObj.getTime()) / 86400000);
  const effectiveStartObj =
    diffDays > 30 ? new Date(endDateObj.getTime() - 30 * 86400000) : startDateObj;

  const dayBeforeStart = new Date(effectiveStartObj.getTime() - 86400000).toISOString().slice(0, 10);
  let runningCashCents =
    dayBeforeStart >= openingDate
      ? toCents(calculateAvailableCashBalance(company, active, dayBeforeStart))
      : 0;
  let runningProjCents = runningCashCents;
  let openingApplied = dayBeforeStart >= openingDate;

  const points: CashFlowPoint[] = [];
  const cursor = new Date(effectiveStartObj);

  while (cursor <= endDateObj) {
    const iso = cursor.toISOString().slice(0, 10);
    if (!openingApplied && iso >= openingDate) {
      runningCashCents = toCents(company.openingBalance);
      runningProjCents = runningCashCents;
      openingApplied = true;
    }

    let inCents = 0;
    let outCents = 0;
    let projIn = 0;
    let projOut = 0;

    for (const tx of active) {
      for (const s of getTransactionSettlements(tx)) {
        if (s.date.slice(0, 10) !== iso) continue;
        const delta = (s.isReversal ? -1 : 1) * toCents(s.amount);
        if (tx.type === 'receita') inCents += delta;
        else outCents += delta;
      }
      const rem = toCents(getTransactionRemainingAmount(tx));
      if (rem > 0 && tx.dueDate.slice(0, 10) === iso) {
        if (tx.type === 'receita') projIn += rem;
        else projOut += rem;
      }
    }

    if (openingApplied) {
      runningCashCents += inCents - outCents;
      runningProjCents += inCents - outCents + projIn - projOut;
    }

    points.push({
      key: iso,
      label: `${iso.slice(8, 10)}/${iso.slice(5, 7)}`,
      realizadoEntradas: fromCents(Math.max(0, inCents)),
      realizadoSaidas: fromCents(Math.max(0, outCents)),
      saldoRealizado: openingApplied ? fromCents(runningCashCents) : 0,
      projetadoEntradas: fromCents(projIn),
      projetadoSaidas: fromCents(projOut),
      saldoProjetado: openingApplied ? fromCents(runningProjCents) : 0,
    });

    cursor.setDate(cursor.getDate() + 1);
  }

  return points;
}

/**
 * Lista extrato real de movimentações de caixa (e opcionalmente itens projetados em aberto).
 */
export function buildCashLedgerMovements(
  transactions: FinancialTransaction[],
  options: {
    includeProjected?: boolean;
    categoryFilter?: string;
    typeFilter?: 'todos' | 'receita' | 'despesa';
    startDate?: string;
    endDate?: string;
  } = {}
): CashLedgerMovement[] {
  const movements: CashLedgerMovement[] = [];

  for (const tx of transactions) {
    if (tx.status === 'cancelado') continue;
    if (options.typeFilter && options.typeFilter !== 'todos' && tx.type !== options.typeFilter) {
      continue;
    }
    if (
      options.categoryFilter &&
      options.categoryFilter !== 'todas' &&
      tx.category !== options.categoryFilter
    ) {
      continue;
    }

    for (const s of getTransactionSettlements(tx)) {
      const sDate = s.date.slice(0, 10);
      if (options.startDate && sDate < options.startDate) continue;
      if (options.endDate && sDate > options.endDate) continue;
      movements.push({
        id: s.id,
        transactionId: tx.id,
        date: sDate,
        type: tx.type,
        description: s.isReversal ? `Estorno — ${tx.description}` : tx.description,
        category: tx.category,
        paymentMethod: s.paymentMethod,
        amount: roundMoney(s.amount),
        isReversal: Boolean(s.isReversal),
        isProjected: false,
        reason: s.reason,
      });
    }

    if (options.includeProjected) {
      const remaining = getTransactionRemainingAmount(tx);
      const due = tx.dueDate.slice(0, 10);
      if (remaining > 0) {
        if (options.startDate && due < options.startDate) continue;
        if (options.endDate && due > options.endDate) continue;
        movements.push({
          id: `proj-${tx.id}`,
          transactionId: tx.id,
          date: due,
          type: tx.type,
          description: tx.description,
          category: tx.category,
          paymentMethod: tx.paymentMethod,
          amount: remaining,
          isReversal: false,
          isProjected: true,
        });
      }
    }
  }

  return movements.sort((a, b) => b.date.localeCompare(a.date));
}

export function calculateExpenseBreakdownByCategory(
  transactions: FinancialTransaction[],
  mode: 'competencia' | 'caixa' = 'competencia',
  range?: { startDate: string; endDate: string }
): CategoryBreakdownItem[] {
  const totals = new Map<string, number>();
  let grandTotalCents = 0;

  for (const tx of transactions) {
    if (tx.type !== 'despesa' || tx.status === 'cancelado') continue;

    if (mode === 'competencia') {
      const compDate = getCompetenceDate(tx);
      if (range && !isDateInRange(compDate, range.startDate, range.endDate)) continue;
      const c = toCents(tx.amount);
      totals.set(tx.category, (totals.get(tx.category) ?? 0) + c);
      grandTotalCents += c;
    } else {
      for (const s of getTransactionSettlements(tx)) {
        const sDate = s.date.slice(0, 10);
        if (range && !isDateInRange(sDate, range.startDate, range.endDate)) continue;
        const c = (s.isReversal ? -1 : 1) * toCents(s.amount);
        totals.set(tx.category, (totals.get(tx.category) ?? 0) + c);
        grandTotalCents += c;
      }
    }
  }

  return Array.from(totals.entries())
    .filter(([, cents]) => cents > 0)
    .map(([category, cents]) => ({
      category,
      amount: fromCents(cents),
      sharePercent: grandTotalCents > 0 ? (cents / grandTotalCents) * 100 : 0,
    }))
    .sort((a, b) => b.amount - a.amount);
}

/**
 * Ficha financeira consolidada de um cliente (compras, recebidos, pendências e inadimplência).
 */
export function calculateCustomerFinancialProfile(
  customer: Customer,
  transactions: FinancialTransaction[],
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): CustomerFinancialProfile {
  const matches = transactions
    .filter((t) => {
      if (t.type !== 'receita' || t.status === 'cancelado') return false;
      if (t.customerId && t.customerId === customer.id) return true;
      if (
        t.customerName &&
        t.customerName.trim().toLowerCase() === customer.name.trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  let totalPurchasedCents = 0;
  let totalReceivedCents = 0;
  let pendingCents = 0;
  let overdueCents = 0;

  for (const tx of matches) {
    totalPurchasedCents += toCents(tx.amount);
    totalReceivedCents += toCents(getTransactionPaidAmount(tx));
    const rem = toCents(getTransactionRemainingAmount(tx));
    pendingCents += rem;
    if (rem > 0 && tx.dueDate.slice(0, 10) < referenceDateIso) {
      overdueCents += rem;
    }
  }

  return {
    customer,
    purchaseHistory: matches,
    totalPurchased: fromCents(totalPurchasedCents),
    totalReceived: fromCents(totalReceivedCents),
    pendingBalance: fromCents(pendingCents),
    overdueBalance: fromCents(overdueCents),
    isDelinquent: overdueCents > 0,
    lastPurchaseDate: matches[0]?.date ?? null,
  };
}

/**
 * Histórico de vendas e indicadores de desempenho por produto/serviço.
 */
export function calculateCatalogItemPerformance(
  item: CatalogItem,
  transactions: FinancialTransaction[]
): CatalogItemPerformance {
  const salesHistory = transactions
    .filter((t) => {
      if (t.type !== 'receita' || t.status === 'cancelado') return false;
      if (t.catalogItemId && t.catalogItemId === item.id) return true;
      if (
        t.catalogItemName &&
        t.catalogItemName.trim().toLowerCase() === item.name.trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  let unitsSold = 0;
  let grossRevenueCents = 0;

  for (const tx of salesHistory) {
    unitsSold += tx.quantity && tx.quantity > 0 ? tx.quantity : 1;
    grossRevenueCents += toCents(tx.amount);
  }

  const grossRevenue = fromCents(grossRevenueCents);
  const estimatedTotalCost = mulMoney(item.unitCost, unitsSold);
  const estimatedProfit = subMoney(grossRevenue, estimatedTotalCost);
  const grossMarginPercent =
    item.salePrice > 0 ? ((item.salePrice - item.unitCost) / item.salePrice) * 100 : 0;

  return {
    item,
    salesHistory,
    unitsSold,
    grossRevenue,
    estimatedTotalCost,
    estimatedProfit,
    grossMarginPercent,
  };
}

/**
 * Calculadora de precificação diferenciando corretamente Margem de Lucro vs Markup,
 * com simulação de múltiplos preços.
 */
export function calculateAdvancedPricing(input: AdvancedPricingInput): AdvancedPricingOutput {
  const baseCost = addMoney(Math.max(0, input.unitCost), Math.max(0, input.additionalCosts));
  const propPct = Math.max(0, input.proportionalExpensesPercent);
  const feePct = Math.max(0, input.salesFeesPercent);
  const commPct = Math.max(0, input.commissionPercent);
  const marginPct = Math.max(0, input.desiredProfitMarginPercent);

  const totalRatePct = propPct + feePct + commPct + marginPct;

  if (totalRatePct >= 95) {
    return {
      baseCost,
      suggestedPrice: 0,
      proportionalExpensesValue: 0,
      salesFeesValue: 0,
      commissionValue: 0,
      estimatedUnitProfit: 0,
      effectiveProfitMarginPercent: 0,
      markupPercent: 0,
      markupMultiplier: 0,
      scenarios: [],
      isValid: false,
      validationMessage:
        'A soma de despesas proporcionais, taxas, comissão e margem desejada deve ser inferior a 95%.',
    };
  }

  const divisor = 1 - totalRatePct / 100;
  const suggestedPrice = baseCost > 0 ? roundMoney(baseCost / divisor) : 0;
  const proportionalExpensesValue = roundMoney((suggestedPrice * propPct) / 100);
  const salesFeesValue = roundMoney((suggestedPrice * feePct) / 100);
  const commissionValue = roundMoney((suggestedPrice * commPct) / 100);

  const variableTotal = addMoney(
    addMoney(proportionalExpensesValue, salesFeesValue),
    commissionValue
  );
  const estimatedUnitProfit = subMoney(subMoney(suggestedPrice, baseCost), variableTotal);
  const effectiveProfitMarginPercent =
    suggestedPrice > 0 ? (estimatedUnitProfit / suggestedPrice) * 100 : 0;
  const markupMultiplier = baseCost > 0 ? suggestedPrice / baseCost : 0;
  const markupPercent = baseCost > 0 ? ((suggestedPrice - baseCost) / baseCost) * 100 : 0;

  const variablePctSum = propPct + feePct + commPct;
  const factors = [
    { label: 'Desconto 10%', factor: 0.9 },
    { label: 'Desconto 5%', factor: 0.95 },
    { label: 'Preço sugerido', factor: 1.0 },
    { label: 'Acréscimo 5%', factor: 1.05 },
    { label: 'Acréscimo 10%', factor: 1.1 },
    { label: 'Acréscimo 20%', factor: 1.2 },
  ];

  const scenarios: PricingScenario[] =
    suggestedPrice > 0
      ? factors.map((f) => {
          const price = roundMoney(suggestedPrice * f.factor);
          const deductions = roundMoney((price * variablePctSum) / 100);
          const netProfit = subMoney(subMoney(price, baseCost), deductions);
          return {
            label: f.label,
            price,
            totalDeductions: deductions,
            netProfit,
            profitMarginPercent: price > 0 ? (netProfit / price) * 100 : 0,
            markupPercent: baseCost > 0 ? ((price - baseCost) / baseCost) * 100 : 0,
          };
        })
      : [];

  return {
    baseCost,
    suggestedPrice,
    proportionalExpensesValue,
    salesFeesValue,
    commissionValue,
    estimatedUnitProfit,
    effectiveProfitMarginPercent,
    markupPercent,
    markupMultiplier,
    scenarios,
    isValid: true,
  };
}

/**
 * Relatório completo de Faturamento Anual por exercício com limite proporcional e projeção.
 */
export function calculateAnnualRevenueReport(
  company: Company,
  transactions: FinancialTransaction[],
  year: number,
  referenceDateIso: string = new Date().toISOString().slice(0, 10)
): AnnualRevenueReport {
  const parameters = getFiscalParametersForYear(company, year);
  const monthly = buildYearlyMonthlySeries(company, transactions, year);

  const accumulatedBilling = fromCents(monthly.reduce((s, p) => s + toCents(p.faturamento), 0));
  const accumulatedCashReceipts = fromCents(
    monthly.reduce((s, p) => s + toCents(p.recebimentos), 0)
  );
  const commerceBilling = fromCents(monthly.reduce((s, p) => s + toCents(p.comercio), 0));
  const servicesBilling = fromCents(monthly.reduce((s, p) => s + toCents(p.servicos), 0));

  const annualReferenceLimit = Math.max(1, parameters.annualRevenueLimitReference);
  const propStart = parameters.proportionalStartMonth;
  const isProportional = Boolean(propStart && propStart >= 2 && propStart <= 12);
  const activeExerciseMonths = isProportional ? 13 - (propStart as number) : 12;
  const effectiveLimit = isProportional
    ? roundMoney((annualReferenceLimit / 12) * activeExerciseMonths)
    : annualReferenceLimit;

  const usagePercent = (accumulatedBilling / effectiveLimit) * 100;
  const remainingAmount = Math.max(0, subMoney(effectiveLimit, accumulatedBilling));

  const monthsWithRevenue = monthly.filter((m) => m.faturamento > 0).length;
  const currentYear = Number(referenceDateIso.slice(0, 4));
  const currentMonthNum = Number(referenceDateIso.slice(5, 7));
  const elapsedMonths =
    year < currentYear
      ? activeExerciseMonths
      : year === currentYear
        ? Math.max(1, Math.min(activeExerciseMonths, currentMonthNum - (isProportional ? (propStart as number) - 1 : 0)))
        : Math.max(1, monthsWithRevenue);

  const divisorMonths = Math.max(1, monthsWithRevenue > 0 ? Math.min(elapsedMonths, monthsWithRevenue) : 1);
  const averageMonthlyBilling =
    monthsWithRevenue > 0 ? roundMoney(accumulatedBilling / divisorMonths) : 0;
  const projectedAnnualBilling =
    monthsWithRevenue > 0 ? roundMoney(averageMonthlyBilling * activeExerciseMonths) : 0;

  return {
    year,
    parameters,
    monthly,
    accumulatedBilling,
    accumulatedCashReceipts,
    commerceBilling,
    servicesBilling,
    annualReferenceLimit,
    effectiveLimit,
    isProportional,
    usagePercent,
    remainingAmount,
    projectedAnnualBilling,
    averageMonthlyBilling,
  };
}

/**
 * Módulo de apoio ao IRPF do titular MEI.
 * Nunca confunde faturamento do CNPJ com rendimento tributável do CPF.
 * Desabilita estimativas de parcelas isenta/tributável quando o exercício não tem parâmetros oficiais validados.
 */
export function calculateIrpfSupportSummary(
  company: Company,
  transactions: FinancialTransaction[],
  record: IrpfYearRecord | undefined,
  year: number
): IrpfSupportSummary {
  const params = getFiscalParametersForYear(company, year);
  const annual = calculateAnnualRevenueReport(company, transactions, year);

  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const registeredExpenses = fromCents(
    transactions
      .filter(
        (t) =>
          t.type === 'despesa' &&
          t.status !== 'cancelado' &&
          !t.isInternalTransfer &&
          isDateInRange(getCompetenceDate(t), yearStart, yearEnd)
      )
      .reduce((s, t) => s + toCents(t.amount), 0)
  );

  const estimatedMeiProfit = subMoney(annual.accumulatedBilling, registeredExpenses);
  const ownerWithdrawals = roundMoney(record?.ownerWithdrawals ?? 0);
  const profitDistributions = roundMoney(record?.profitDistributions ?? 0);
  const hasFormalAccounting = Boolean(record?.hasFormalAccounting);

  if (!params.isOfficiallyValidated) {
    return {
      year,
      annualRevenues: annual.accumulatedBilling,
      commerceRevenues: annual.commerceBilling,
      servicesRevenues: annual.servicesBilling,
      registeredExpenses,
      estimatedMeiProfit,
      ownerWithdrawals,
      profitDistributions,
      hasFormalAccounting,
      calculationsEnabled: false,
      disabledReason: `Parâmetros fiscais oficiais para ${year} não estão validados. Habilite a validação oficial em Configurações > Parâmetros fiscais após conferência na Receita Federal ou consulte seu contador.`,
      estimatedExemptShare: null,
      estimatedTaxableShare: null,
    };
  }

  // Com escrituração contábil formal, a apuração de lucro isento segue a contabilidade regular;
  // sem escrituração, aplica percentuais de presunção configurados (8% comércio / 32% serviços) apenas sobre parâmetros validados.
  const presumedExempt = hasFormalAccounting
    ? Math.max(0, estimatedMeiProfit)
    : addMoney(
        roundMoney(annual.commerceBilling * 0.08),
        roundMoney(annual.servicesBilling * 0.32)
      );

  const netPositiveProfit = Math.max(0, estimatedMeiProfit);
  const estimatedExemptShare = Math.min(netPositiveProfit, presumedExempt);
  const estimatedTaxableShare = Math.max(0, subMoney(netPositiveProfit, estimatedExemptShare));

  return {
    year,
    annualRevenues: annual.accumulatedBilling,
    commerceRevenues: annual.commerceBilling,
    servicesRevenues: annual.servicesBilling,
    registeredExpenses,
    estimatedMeiProfit,
    ownerWithdrawals,
    profitDistributions,
    hasFormalAccounting,
    calculationsEnabled: true,
    estimatedExemptShare,
    estimatedTaxableShare,
  };
}

/**
 * Gera alertas financeiros relevantes excluindo registros cancelados.
 */
export function generateFinancialAlerts(
  company: Company,
  transactions: FinancialTransaction[],
  summary: PeriodFinancialSummary,
  referenceDateIso: string = new Date().toISOString().slice(0, 10),
  maskValues = false
): FinancialAlert[] {
  const alerts: FinancialAlert[] = [];
  const active = transactions.filter((t) => t.status !== 'cancelado');
  const fmt = (v: number) => (maskValues ? 'R$ •••••' : formatBRL(v));

  if (summary.payablesOverdue > 0) {
    const count = active.filter(
      (t) =>
        t.type === 'despesa' &&
        getTransactionRemainingAmount(t) > 0 &&
        t.dueDate.slice(0, 10) < referenceDateIso
    ).length;
    alerts.push({
      id: 'alert-payables-overdue',
      severity: 'critical',
      title: `${count} ${count === 1 ? 'conta a pagar vencida' : 'contas a pagar vencidas'}`,
      description: `Saldo em atraso de ${fmt(summary.payablesOverdue)}. Regularize para manter o caixa em dia.`,
      actionModule: 'contas-pagar',
      actionLabel: 'Ver contas a pagar',
    });
  }

  if (summary.receivablesOverdue > 0) {
    const count = active.filter(
      (t) =>
        t.type === 'receita' &&
        getTransactionRemainingAmount(t) > 0 &&
        t.dueDate.slice(0, 10) < referenceDateIso
    ).length;
    alerts.push({
      id: 'alert-receivables-overdue',
      severity: 'warning',
      title: `${count} ${count === 1 ? 'recebimento em atraso' : 'recebimentos em atraso'}`,
      description: `Há ${fmt(summary.receivablesOverdue)} pendentes após o vencimento.`,
      actionModule: 'contas-receber',
      actionLabel: 'Acompanhar cobranças',
    });
  }

  const refTime = new Date(`${referenceDateIso}T12:00:00`).getTime();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const dueSoonPayables = active.filter((t) => {
    if (t.type !== 'despesa' || getTransactionRemainingAmount(t) <= 0) return false;
    const dueTime = new Date(`${t.dueDate.slice(0, 10)}T12:00:00`).getTime();
    return dueTime >= refTime && dueTime - refTime <= sevenDaysMs;
  });

  if (dueSoonPayables.length > 0) {
    const dueSoonTotal = fromCents(
      dueSoonPayables.reduce((s, t) => s + toCents(getTransactionRemainingAmount(t)), 0)
    );
    alerts.push({
      id: 'alert-payables-soon',
      severity: 'info',
      title: `${dueSoonPayables.length} ${dueSoonPayables.length === 1 ? 'compromisso vence' : 'compromissos vencem'} nos próximos 7 dias`,
      description: `Valor pendente de ${fmt(dueSoonTotal)} com vencimento próximo.`,
      actionModule: 'contas-pagar',
      actionLabel: 'Revisar vencimentos',
    });
  }

  if (summary.availableBalance < 0) {
    alerts.push({
      id: 'alert-negative-balance',
      severity: 'critical',
      title: 'Saldo disponível negativo',
      description: `Caixa consolidado em ${fmt(summary.availableBalance)}. Revise pagamentos e cobranças.`,
      actionModule: 'fluxo-caixa',
      actionLabel: 'Analisar fluxo de caixa',
    });
  } else if (summary.payablesOpen > 0 && summary.availableBalance < summary.payablesOpen) {
    alerts.push({
      id: 'alert-balance-below-payables',
      severity: 'warning',
      title: 'Saldo abaixo das contas a pagar',
      description: `Saldo atual (${fmt(summary.availableBalance)}) inferior às obrigações em aberto (${fmt(summary.payablesOpen)}).`,
      actionModule: 'fluxo-caixa',
      actionLabel: 'Planejar caixa',
    });
  }

  if (
    summary.annualBilling > 0 &&
    summary.annualLimitUsagePercent >= summary.fiscalParametersForYear.alertThresholdPercent
  ) {
    alerts.push({
      id: 'alert-annual-limit',
      severity: summary.annualLimitUsagePercent >= 100 ? 'critical' : 'warning',
      title:
        summary.annualLimitUsagePercent >= 100
          ? 'Parâmetro de faturamento anual ultrapassado'
          : `Faturamento anual em ${formatPercent(summary.annualLimitUsagePercent)} da referência`,
      description: `Acumulado de ${fmt(summary.annualBilling)} sobre ${fmt(summary.annualProportionalLimit)} (${summary.fiscalParametersForYear.referenceYear}).`,
      actionModule: 'faturamento-anual',
      actionLabel: 'Conferir faturamento anual',
    });
  }

  return alerts;
}

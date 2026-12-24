import {
  DEFAULT_GLOBAL_FISCAL_REFERENCES,
  DEMO_CATALOG,
  DEMO_COMPANIES,
  DEMO_CUSTOMERS,
  DEMO_OBLIGATIONS,
  DEMO_TRANSACTIONS,
} from '../../data/demoSeed';
import { roundMoney } from '../../domain/money';
import {
  CatalogItem,
  Company,
  CompanyPreferences,
  CompanyWorkspaceData,
  Customer,
  DEFAULT_PLATFORM_SUPPORT_SETTINGS,
  FinancialTransaction,
  FiscalObligation,
  FiscalParameters,
  GlobalFiscalReferenceDefaults,
  IrpfYearRecord,
  MasterAnnouncement,
  MasterPlatformUser,
  OpeningBalanceAuditEntry,
  PeriodPresetId,
  PlatformSupportSettings,
  PricingSimulation,
} from '../../types/domain';
import {
  applySettlementToTransaction,
  getTransactionPaidAmount,
  reverseSettlementOnTransaction,
} from '../financial/financialCalculationService';
import { canonicalStringify } from '../financial/idempotencyController';
import { markStockAdjustedAtomically } from '../financial/atomicStockTracker';
import {
  AccountAccessStatus,
  DataRepository,
  IdempotencyStatusResult,
  PlatformOperationalStats,
  ReverseSettlementOptions,
  SettlementInput,
} from './DataRepository';
import {
  readWithLegacyMigration,
  STORAGE_KEYS,
  writeStorageValue,
} from './storageMigration';

const STORAGE_KEY = STORAGE_KEYS.DEMO_STORE;
const MAX_IDEMPOTENCY_ENTRIES = 500;

interface StoredIdempotencyRecord {
  payloadHash: string;
  response: unknown;
  createdAt: string;
}

interface DemoDatabaseSnapshot {
  companies: Company[];
  transactions: FinancialTransaction[];
  customers: Customer[];
  catalog: CatalogItem[];
  obligations: FiscalObligation[];
  pricingSimulations: PricingSimulation[];
  irpfRecordsByCompany: Record<string, Record<number, IrpfYearRecord>>;
  masterUsers: MasterPlatformUser[];
  masterAnnouncements: MasterAnnouncement[];
  globalFiscalDefaults: GlobalFiscalReferenceDefaults;
  platformSupportSettings: PlatformSupportSettings;
  idempotencyRecords: Record<string, StoredIdempotencyRecord>;
}

const VALID_PERIOD_PRESETS: ReadonlySet<string> = new Set([
  'current_month',
  'previous_month',
  'last_3_months',
  'last_6_months',
  'current_year',
]);

function sanitizeClientPreferences(raw: unknown): CompanyPreferences {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const defaultPeriod =
    typeof obj.defaultPeriod === 'string' && VALID_PERIOD_PRESETS.has(obj.defaultPeriod)
      ? (obj.defaultPeriod as PeriodPresetId)
      : 'current_month';
  return {
    defaultPeriod,
    welcomeNoticeDismissed: Boolean(obj.welcomeNoticeDismissed),
  };
}

const INITIAL_MASTER_USERS: MasterPlatformUser[] = [
  {
    id: 'usr-demo-01',
    name: 'Clara Mendes',
    email: 'clara.mendes@demonstracao.mei',
    accessStatus: 'ativo',
    companiesCount: 1,
    createdAt: '2026-12-01',
    lastActiveAt: '2026-12-18',
  },
  {
    id: 'usr-demo-02',
    name: 'Rafael Oliveira',
    email: 'rafael.oliveira@exemplo.mei',
    accessStatus: 'ativo',
    companiesCount: 1,
    createdAt: '2026-11-22',
    lastActiveAt: '2026-12-16',
  },
  {
    id: 'usr-demo-03',
    name: 'Juliana Costa',
    email: 'juliana.costa@exemplo.mei',
    accessStatus: 'convidado',
    companiesCount: 0,
    createdAt: '2026-12-14',
    lastActiveAt: '2026-12-14',
  },
];

const INITIAL_MASTER_ANNOUNCEMENTS: MasterAnnouncement[] = [
  {
    id: 'ann-demo-01',
    title: 'Parâmetros fiscais configuráveis por exercício',
    message:
      'Revise os limites de referência em Configurações > Parâmetros fiscais assim que houver publicação oficial para o próximo exercício.',
    audience: 'todos',
    active: true,
    publishedAt: '2026-12-10',
  },
  {
    id: 'ann-demo-02',
    title: 'Novo módulo de apoio à organização do IRPF',
    message:
      'Agora é possível consolidar receitas, despesas, retiradas e checklists anuais em Fiscal e Tributário > IRPF.',
    audience: 'ativos',
    active: true,
    publishedAt: '2026-12-15',
  },
];

function generateId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}

function createInitialSnapshot(): DemoDatabaseSnapshot {
  return {
    companies: structuredClone(DEMO_COMPANIES).map((c) => ({
      ...c,
      preferences: c.preferences ? sanitizeClientPreferences(c.preferences) : undefined,
    })),
    transactions: structuredClone(DEMO_TRANSACTIONS),
    customers: structuredClone(DEMO_CUSTOMERS),
    catalog: structuredClone(DEMO_CATALOG),
    obligations: structuredClone(DEMO_OBLIGATIONS),
    pricingSimulations: [],
    irpfRecordsByCompany: {},
    masterUsers: structuredClone(INITIAL_MASTER_USERS),
    masterAnnouncements: structuredClone(INITIAL_MASTER_ANNOUNCEMENTS),
    globalFiscalDefaults: structuredClone(DEFAULT_GLOBAL_FISCAL_REFERENCES),
    platformSupportSettings: {
      ...DEFAULT_PLATFORM_SUPPORT_SETTINGS,
      updatedAt: new Date().toISOString().slice(0, 10),
    },
    idempotencyRecords: {},
  };
}

export class DemoStorageRepository implements DataRepository {
  readonly providerName = 'demo-local-storage' as const;

  async getAccountStatus(): Promise<AccountAccessStatus> {
    return { accessStatus: 'ativo', isMaster: false };
  }

  private readStore(): DemoDatabaseSnapshot {
    try {
      const raw = readWithLegacyMigration(STORAGE_KEY);
      if (!raw) {
        const initial = createInitialSnapshot();
        this.writeStore(initial);
        return initial;
      }
      const parsed = JSON.parse(raw) as Partial<DemoDatabaseSnapshot>;
      if (!Array.isArray(parsed.companies) || parsed.companies.length === 0) {
        const initial = createInitialSnapshot();
        this.writeStore(initial);
        return initial;
      }
      const normalizedCompanies = parsed.companies.map((c) => ({
        ...c,
        preferences: c.preferences ? sanitizeClientPreferences(c.preferences) : undefined,
      }));
      return {
        companies: normalizedCompanies,
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        customers: Array.isArray(parsed.customers) ? parsed.customers : [],
        catalog: Array.isArray(parsed.catalog) ? parsed.catalog : [],
        obligations: Array.isArray(parsed.obligations) ? parsed.obligations : [],
        pricingSimulations: Array.isArray(parsed.pricingSimulations)
          ? parsed.pricingSimulations
          : [],
        irpfRecordsByCompany:
          parsed.irpfRecordsByCompany && typeof parsed.irpfRecordsByCompany === 'object'
            ? parsed.irpfRecordsByCompany
            : {},
        masterUsers:
          Array.isArray(parsed.masterUsers) && parsed.masterUsers.length > 0
            ? parsed.masterUsers
            : structuredClone(INITIAL_MASTER_USERS),
        masterAnnouncements: Array.isArray(parsed.masterAnnouncements)
          ? parsed.masterAnnouncements
          : structuredClone(INITIAL_MASTER_ANNOUNCEMENTS),
        globalFiscalDefaults:
          parsed.globalFiscalDefaults ?? structuredClone(DEFAULT_GLOBAL_FISCAL_REFERENCES),
        platformSupportSettings:
          parsed.platformSupportSettings && typeof parsed.platformSupportSettings === 'object'
            ? {
                ...DEFAULT_PLATFORM_SUPPORT_SETTINGS,
                ...parsed.platformSupportSettings,
              }
            : {
                ...DEFAULT_PLATFORM_SUPPORT_SETTINGS,
                updatedAt: new Date().toISOString().slice(0, 10),
              },
        idempotencyRecords:
          parsed.idempotencyRecords && typeof parsed.idempotencyRecords === 'object'
            ? parsed.idempotencyRecords
            : {},
      };
    } catch {
      const initial = createInitialSnapshot();
      this.writeStore(initial);
      return initial;
    }
  }

  private writeStore(snapshot: DemoDatabaseSnapshot): void {
    const keys = Object.keys(snapshot.idempotencyRecords);
    if (keys.length > MAX_IDEMPOTENCY_ENTRIES) {
      const sorted = keys.sort((a, b) =>
        snapshot.idempotencyRecords[a].createdAt.localeCompare(
          snapshot.idempotencyRecords[b].createdAt
        )
      );
      for (const oldKey of sorted.slice(0, keys.length - MAX_IDEMPOTENCY_ENTRIES)) {
        delete snapshot.idempotencyRecords[oldKey];
      }
    }
    writeStorageValue(STORAGE_KEY, JSON.stringify(snapshot));
  }

  private runIdempotent<T>(
    operation: string,
    idempotencyKey: string | undefined,
    payload: unknown,
    executor: (db: DemoDatabaseSnapshot) => T
  ): T {
    const db = this.readStore();
    const cleanKey = idempotencyKey?.trim();
    const compositeKey = cleanKey ? `${operation}:${cleanKey}` : null;
    const payloadHash = cleanKey ? canonicalStringify(payload) : null;

    if (cleanKey && (cleanKey.length < 8 || cleanKey.length > 160)) {
      throw new Error('Chave de idempotência deve ter entre 8 e 160 caracteres.');
    }

    if (compositeKey && payloadHash) {
      const existing = db.idempotencyRecords[compositeKey];
      if (existing) {
        if (existing.payloadHash !== payloadHash) {
          throw new Error(
            `Chave de idempotência "${cleanKey}" já foi utilizada com conteúdo diferente para a operação "${operation}".`
          );
        }
        return structuredClone(existing.response) as T;
      }
    }

    const response = executor(db);

    if (compositeKey && payloadHash) {
      db.idempotencyRecords[compositeKey] = {
        payloadHash,
        response: structuredClone(response),
        createdAt: new Date().toISOString(),
      };
    }

    this.writeStore(db);
    return response;
  }

  async checkIdempotencyStatus(
    operation: string,
    idempotencyKey: string
  ): Promise<IdempotencyStatusResult> {
    const cleanKey = idempotencyKey.trim();
    if (!cleanKey) {
      return { found: false, status: 'not_found' };
    }
    const db = this.readStore();
    const record = db.idempotencyRecords[`${operation}:${cleanKey}`];
    if (!record) {
      return { found: false, status: 'not_found' };
    }
    return {
      found: true,
      status: 'completed',
      response: structuredClone(record.response),
      createdAt: record.createdAt,
    };
  }

  private normalizeTxForIdempotencyHash(
    tx: Omit<FinancialTransaction, 'id' | 'companyId'>
  ): Record<string, unknown> {
    // Remove campos voláteis gerados no cliente (`settlements[].id`, `createdAt`)
    // para que retries com a mesma chave não disparem falso conflito de conteúdo (DEFECT-07).
    const normalizedSettlements = (tx.settlements ?? []).map((s) => ({
      amount: roundMoney(s.amount),
      date: s.date.slice(0, 10),
      paymentMethod: s.paymentMethod,
      notes: s.notes ?? '',
      isReversal: Boolean(s.isReversal),
    }));
    return {
      ...tx,
      settlements: normalizedSettlements,
    };
  }

  private resolveEffectiveStockConsumption(
    tx: Pick<FinancialTransaction, 'type' | 'status' | 'catalogItemId' | 'quantity'> | null
  ): { catalogItemId: string; quantity: number } | null {
    if (!tx) return null;
    if (tx.type !== 'receita' || tx.status === 'cancelado' || !tx.catalogItemId) {
      return null;
    }
    const qty = tx.quantity && tx.quantity > 0 ? tx.quantity : 1;
    return { catalogItemId: tx.catalogItemId, quantity: qty };
  }

  /**
   * Política atômica de estoque (DEFECT-06 / QA 2.0.3):
   * - Produtos com `trackStock === true`: bloqueia venda com estoque insuficiente (sem truncamento silencioso)
   *   e aplica ajuste/recomposição atômica em criação, edição (quantidade/produto/tipo), cancelamento e exclusão.
   * - Serviços e produtos sem controle de estoque permanecem inalterados e sempre permitidos.
   */
  private applyAtomicStockTransition(
    db: DemoDatabaseSnapshot,
    companyId: string,
    previousTx: Pick<FinancialTransaction, 'type' | 'status' | 'catalogItemId' | 'quantity'> | null,
    nextTx: Pick<FinancialTransaction, 'type' | 'status' | 'catalogItemId' | 'quantity'> | null
  ): void {
    const prev = this.resolveEffectiveStockConsumption(previousTx);
    const next = this.resolveEffectiveStockConsumption(nextTx);

    const findTrackedProduct = (itemId: string): CatalogItem | null => {
      const item = db.catalog.find((i) => i.id === itemId && i.companyId === companyId);
      if (!item || item.type !== 'produto' || !item.trackStock) return null;
      return item;
    };

    const prevItem = prev ? findTrackedProduct(prev.catalogItemId) : null;
    const nextItem = next ? findTrackedProduct(next.catalogItemId) : null;

    if (prev && next && prev.catalogItemId === next.catalogItemId) {
      if (!nextItem) return;
      const delta = next.quantity - prev.quantity;
      if (delta === 0) return;
      const available = nextItem.stockQuantity ?? 0;
      if (delta > 0 && available < delta) {
        throw new Error(
          `Estoque insuficiente para "${nextItem.name}" (disponível: ${available}, adicional solicitado: ${delta}).`
        );
      }
      nextItem.stockQuantity = available - delta;
      return;
    }

    // Valida disponibilidade do novo produto ANTES de mutar o produto anterior (atomicidade)
    if (next && nextItem) {
      const available = nextItem.stockQuantity ?? 0;
      if (available < next.quantity) {
        throw new Error(
          `Estoque insuficiente para "${nextItem.name}" (disponível: ${available}, solicitado: ${next.quantity}).`
        );
      }
    }

    if (prev && prevItem) {
      prevItem.stockQuantity = (prevItem.stockQuantity ?? 0) + prev.quantity;
    }
    if (next && nextItem) {
      nextItem.stockQuantity = (nextItem.stockQuantity ?? 0) - next.quantity;
    }
  }

  async listCompanies(): Promise<Company[]> {
    return this.readStore().companies;
  }

  async getCompanyWorkspace(companyId: string): Promise<CompanyWorkspaceData | null> {
    const db = this.readStore();
    const company = db.companies.find((c) => c.id === companyId);
    if (!company) return null;

    return {
      company,
      transactions: db.transactions.filter((t) => t.companyId === companyId),
      customers: db.customers.filter((c) => c.companyId === companyId),
      catalog: db.catalog.filter((i) => i.companyId === companyId),
      obligations: db.obligations.filter((o) => o.companyId === companyId),
      pricingSimulations: db.pricingSimulations.filter((s) => s.companyId === companyId),
      irpfRecords: db.irpfRecordsByCompany[companyId] ?? {},
    };
  }

  async createCompany(
    input: Omit<Company, 'id' | 'createdAt'>,
    idempotencyKey?: string
  ): Promise<Company> {
    return this.runIdempotent('complete_company_onboarding', idempotencyKey, input, (db) => {
      const refYear = input.fiscalParameters.referenceYear;
      const created: Company = {
        ...input,
        id: generateId('comp'),
        createdAt: new Date().toISOString().slice(0, 10),
        openingBalance: roundMoney(input.openingBalance ?? 0),
        openingBalanceDate: input.openingBalanceDate ?? new Date().toISOString().slice(0, 10),
        openingBalanceHistory: input.openingBalanceHistory ?? [],
        preferences: sanitizeClientPreferences(input.preferences),
        fiscalParametersByYear: {
          ...(input.fiscalParametersByYear ?? {}),
          [refYear]: input.fiscalParameters,
        },
      };
      db.companies.unshift(created);
      return created;
    });
  }

  async updateCompany(companyId: string, patch: Partial<Company>): Promise<Company> {
    const db = this.readStore();
    const idx = db.companies.findIndex((c) => c.id === companyId);
    if (idx === -1) throw new Error('Empresa não encontrada.');
    const current = db.companies[idx];

    // Proteção alinhada ao banco (BUG-003 e BUG-006): ignora colunas protegidas em update direto
    const safePatch: Partial<Company> = { ...patch };
    delete safePatch.id;
    delete safePatch.ownerUserId;
    delete safePatch.openingBalance;
    delete safePatch.openingBalanceDate;
    delete safePatch.openingBalanceHistory;
    delete safePatch.status;
    delete safePatch.onboardingCompleted;
    delete safePatch.createdAt;

    if (safePatch.preferences !== undefined) {
      safePatch.preferences = sanitizeClientPreferences(safePatch.preferences);
    }

    db.companies[idx] = { ...current, ...safePatch, id: companyId };
    this.writeStore(db);
    return db.companies[idx];
  }

  async updateCompanyStatusFromMaster(
    companyId: string,
    status: Company['status'],
    _reason?: string
  ): Promise<void> {
    const db = this.readStore();
    const idx = db.companies.findIndex((c) => c.id === companyId);
    if (idx === -1) throw new Error('Empresa não encontrada.');
    db.companies[idx] = { ...db.companies[idx], status };
    this.writeStore(db);
  }

  async updateOpeningBalance(
    companyId: string,
    newBalance: number,
    referenceDate: string,
    reason: string,
    idempotencyKey?: string
  ): Promise<Company> {
    const cleanReason = reason.trim();
    if (cleanReason.length < 3) {
      throw new Error('Informe uma justificativa de pelo menos 3 caracteres.');
    }

    return this.runIdempotent(
      'update_opening_balance',
      idempotencyKey,
      {
        companyId,
        newBalance: roundMoney(newBalance),
        referenceDate: referenceDate.slice(0, 10),
        reason: cleanReason,
      },
      (db) => {
        const idx = db.companies.findIndex((c) => c.id === companyId);
        if (idx === -1) throw new Error('Empresa não encontrada.');
        const current = db.companies[idx];
        const entry: OpeningBalanceAuditEntry = {
          id: generateId('ob'),
          previousBalance: roundMoney(current.openingBalance),
          newBalance: roundMoney(newBalance),
          referenceDate: referenceDate.slice(0, 10),
          reason: cleanReason,
          changedAt: new Date().toISOString(),
        };
        db.companies[idx] = {
          ...current,
          openingBalance: roundMoney(newBalance),
          openingBalanceDate: referenceDate.slice(0, 10),
          openingBalanceHistory: [entry, ...(current.openingBalanceHistory ?? [])],
        };
        return db.companies[idx];
      }
    );
  }

  async deleteCompany(companyId: string, _reason?: string): Promise<void> {
    const db = this.readStore();
    db.companies = db.companies.filter((c) => c.id !== companyId);
    db.transactions = db.transactions.filter((t) => t.companyId !== companyId);
    db.customers = db.customers.filter((c) => c.companyId !== companyId);
    db.catalog = db.catalog.filter((i) => i.companyId !== companyId);
    db.obligations = db.obligations.filter((o) => o.companyId !== companyId);
    db.pricingSimulations = db.pricingSimulations.filter((s) => s.companyId !== companyId);
    delete db.irpfRecordsByCompany[companyId];
    this.writeStore(db);
  }

  async updateFiscalParameters(companyId: string, params: FiscalParameters): Promise<Company> {
    return this.updateFiscalParametersForYear(companyId, params.referenceYear, params);
  }

  async updateFiscalParametersForYear(
    companyId: string,
    year: number,
    params: FiscalParameters
  ): Promise<Company> {
    const db = this.readStore();
    const idx = db.companies.findIndex((c) => c.id === companyId);
    if (idx === -1) throw new Error('Empresa não encontrada.');

    const updatedParams: FiscalParameters = {
      ...params,
      referenceYear: year,
      lastUpdatedAt: new Date().toISOString().slice(0, 10),
    };

    const current = db.companies[idx];
    const nextByYear = {
      ...(current.fiscalParametersByYear ?? {}),
      [year]: updatedParams,
    };

    db.companies[idx] = {
      ...current,
      fiscalParameters:
        current.fiscalParameters.referenceYear === year ? updatedParams : current.fiscalParameters,
      fiscalParametersByYear: nextByYear,
    };

    this.writeStore(db);
    return db.companies[idx];
  }

  private recalculateCustomerTotalBilled(
    db: DemoDatabaseSnapshot,
    companyId: string,
    customerId?: string
  ): void {
    if (!customerId) return;
    const customer = db.customers.find((c) => c.id === customerId && c.companyId === companyId);
    if (!customer) return;
    const total = db.transactions
      .filter(
        (t) =>
          t.companyId === companyId &&
          t.customerId === customerId &&
          t.type === 'receita' &&
          t.status !== 'cancelado' &&
          !t.isInternalTransfer
      )
      .reduce((acc, t) => acc + Number(t.amount || 0), 0);
    customer.totalBilled = Math.round(total * 100) / 100;
  }

  async addTransaction(
    companyId: string,
    tx: Omit<FinancialTransaction, 'id' | 'companyId'>,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    const result = this.runIdempotent(
      'create_transaction',
      idempotencyKey,
      { companyId, tx: this.normalizeTxForIdempotencyHash(tx) },
      (db) => {
        const created: FinancialTransaction = {
          ...tx,
          id: generateId('tx'),
          companyId,
        };

        // Valida e aplica baixa de estoque atomicamente ANTES de persistir o lançamento
        this.applyAtomicStockTransition(db, companyId, null, created);

        db.transactions.unshift(created);
        this.recalculateCustomerTotalBilled(db, companyId, created.customerId);
        return created;
      }
    );
    markStockAdjustedAtomically(result.id);
    return result;
  }

  async addTransactionsBatch(
    companyId: string,
    txs: Omit<FinancialTransaction, 'id' | 'companyId'>[],
    idempotencyKey?: string
  ): Promise<FinancialTransaction[]> {
    return this.runIdempotent(
      'create_recurring_transactions',
      idempotencyKey,
      { companyId, txs: txs.map((item) => this.normalizeTxForIdempotencyHash(item)) },
      (db) => {
        const existingKeys = new Set(
          db.transactions
            .filter(
              (t) =>
                t.companyId === companyId &&
                t.status !== 'cancelado' &&
                t.recurrence?.recurrenceKey
            )
            .map((t) => t.recurrence!.recurrenceKey)
        );
        const createdList: FinancialTransaction[] = [];
        const touchedCustomers = new Set<string>();
        for (const tx of txs) {
          const key = tx.recurrence?.recurrenceKey;
          if (key && existingKeys.has(key)) continue;
          if (key) existingKeys.add(key);
          const created: FinancialTransaction = {
            ...tx,
            id: generateId('tx'),
            companyId,
          };
          createdList.push(created);
          if (created.customerId) touchedCustomers.add(created.customerId);
        }
        db.transactions = [...createdList, ...db.transactions];
        touchedCustomers.forEach((cid) => this.recalculateCustomerTotalBilled(db, companyId, cid));
        return createdList;
      }
    );
  }

  async updateTransaction(
    companyId: string,
    txId: string,
    patch: Partial<FinancialTransaction>,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    return this.runIdempotent(
      'update_transaction',
      idempotencyKey,
      { companyId, txId, patch },
      (db) => {
        const idx = db.transactions.findIndex((t) => t.id === txId && t.companyId === companyId);
        if (idx === -1) throw new Error('Lançamento não encontrado.');
        const current = db.transactions[idx];
        if (current.status === 'cancelado') {
          throw new Error('Lançamentos cancelados são imutáveis e não podem ser editados.');
        }
        const safePatch: Partial<FinancialTransaction> = { ...patch };
        delete safePatch.id;
        delete safePatch.companyId;
        delete safePatch.status;
        delete safePatch.settlements;
        delete safePatch.settlementDate;
        delete safePatch.cancelledAt;
        delete safePatch.cancellationReason;
        if (safePatch.amount !== undefined && safePatch.amount < getTransactionPaidAmount(current)) {
          throw new Error('O valor total não pode ser inferior ao total já liquidado.');
        }
        const updated: FinancialTransaction = { ...current, ...safePatch, id: txId, companyId };

        // Aplica delta/troca/recomposição atômica de estoque na edição (DEFECT-06)
        this.applyAtomicStockTransition(db, companyId, current, updated);

        const prevCustomerId = current.customerId;
        db.transactions[idx] = updated;
        this.recalculateCustomerTotalBilled(db, companyId, prevCustomerId);
        this.recalculateCustomerTotalBilled(db, companyId, db.transactions[idx].customerId);
        return db.transactions[idx];
      }
    );
  }

  async recordTransactionSettlement(
    companyId: string,
    txId: string,
    input: SettlementInput,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    return this.runIdempotent(
      'record_settlement',
      idempotencyKey,
      { companyId, txId, input },
      (db) => {
        const idx = db.transactions.findIndex((t) => t.id === txId && t.companyId === companyId);
        if (idx === -1) throw new Error('Lançamento não encontrado.');
        const updated = applySettlementToTransaction(db.transactions[idx], input);
        db.transactions[idx] = updated;
        return updated;
      }
    );
  }

  async reverseTransactionSettlement(
    companyId: string,
    txId: string,
    settlementId: string,
    reason: string,
    reversalDateOrOptions?: string | ReverseSettlementOptions,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    const rawDate =
      typeof reversalDateOrOptions === 'object' && reversalDateOrOptions !== null
        ? reversalDateOrOptions.reversalDate
        : reversalDateOrOptions;
    const resolvedKey =
      typeof reversalDateOrOptions === 'object' && reversalDateOrOptions !== null
        ? reversalDateOrOptions.idempotencyKey ?? idempotencyKey
        : idempotencyKey;

    if (rawDate !== undefined && rawDate !== '' && !/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
      throw new Error(
        `Data de estorno inválida ("${rawDate}"). Utilize o formato ISO YYYY-MM-DD ou objeto tipado { reversalDate, idempotencyKey }.`
      );
    }

    const resolvedDate = (rawDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    return this.runIdempotent(
      'reverse_settlement',
      resolvedKey,
      { companyId, txId, settlementId, reason: reason.trim(), reversalDate: resolvedDate },
      (db) => {
        const idx = db.transactions.findIndex((t) => t.id === txId && t.companyId === companyId);
        if (idx === -1) throw new Error('Lançamento não encontrado.');
        const updated = reverseSettlementOnTransaction(
          db.transactions[idx],
          settlementId,
          reason,
          resolvedDate
        );
        db.transactions[idx] = updated;
        return updated;
      }
    );
  }

  async cancelTransaction(
    companyId: string,
    txId: string,
    reason: string,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    const cleanReason = reason.trim() || 'Cancelado pelo usuário';
    return this.runIdempotent(
      'cancel_transaction',
      idempotencyKey,
      { companyId, txId, reason: cleanReason },
      (db) => {
        const idx = db.transactions.findIndex((t) => t.id === txId && t.companyId === companyId);
        if (idx === -1) throw new Error('Lançamento não encontrado.');
        const target = db.transactions[idx];
        if (target.status === 'cancelado') {
          throw new Error('Este lançamento já se encontra cancelado.');
        }
        if (getTransactionPaidAmount(target) > 0) {
          throw new Error('Estorne todas as baixas ativas antes de cancelar este lançamento.');
        }
        const cancelled: FinancialTransaction = {
          ...target,
          status: 'cancelado',
          settlementDate: undefined,
          cancelledAt: new Date().toISOString().slice(0, 10),
          cancellationReason: cleanReason,
        };

        // Recompõe estoque atomicamente no cancelamento de receita vinculada a produto controlado (DEFECT-06)
        this.applyAtomicStockTransition(db, companyId, target, cancelled);

        db.transactions[idx] = cancelled;
        this.recalculateCustomerTotalBilled(db, companyId, target.customerId);
        return db.transactions[idx];
      }
    );
  }

  async deleteTransaction(
    companyId: string,
    txId: string,
    idempotencyKey?: string
  ): Promise<void> {
    this.runIdempotent('delete_transaction', idempotencyKey, { companyId, txId }, (db) => {
      const target = db.transactions.find((t) => t.id === txId && t.companyId === companyId);
      if (!target) {
        throw new Error('Lançamento financeiro não encontrado.');
      }
      if (target.status === 'cancelado') {
        throw new Error(
          'Lançamentos cancelados integram a trilha de auditoria e não podem ser excluídos.'
        );
      }
      if ((target.settlements?.length ?? 0) > 0) {
        throw new Error(
          'Não é permitido excluir lançamento com histórico de baixas ou estornos. Estorne e cancele para preservar a auditoria.'
        );
      }

      // Recompõe estoque atomicamente na exclusão de receita vinculada a produto controlado (DEFECT-06)
      this.applyAtomicStockTransition(db, companyId, target, null);

      db.transactions = db.transactions.filter(
        (t) => !(t.id === txId && t.companyId === companyId)
      );
      this.recalculateCustomerTotalBilled(db, companyId, target.customerId);
      return { deleted: true, transactionId: txId };
    });
  }

  async addCustomer(
    companyId: string,
    customer: Omit<Customer, 'id' | 'companyId' | 'createdAt'>
  ): Promise<Customer> {
    const db = this.readStore();
    const created: Customer = {
      ...customer,
      totalBilled: 0,
      id: generateId('cust'),
      companyId,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    db.customers.unshift(created);
    this.writeStore(db);
    return created;
  }

  async updateCustomer(
    companyId: string,
    customerId: string,
    patch: Partial<Customer>
  ): Promise<Customer> {
    const db = this.readStore();
    const idx = db.customers.findIndex((c) => c.id === customerId && c.companyId === companyId);
    if (idx === -1) throw new Error('Cliente não encontrado.');
    const safePatch: Partial<Customer> = { ...patch };
    delete safePatch.id;
    delete safePatch.companyId;
    delete safePatch.totalBilled;
    delete safePatch.createdAt;
    db.customers[idx] = { ...db.customers[idx], ...safePatch, id: customerId, companyId };
    this.writeStore(db);
    return db.customers[idx];
  }

  async deleteCustomer(companyId: string, customerId: string): Promise<void> {
    const db = this.readStore();
    db.customers = db.customers.filter((c) => !(c.id === customerId && c.companyId === companyId));
    this.writeStore(db);
  }

  async addCatalogItem(
    companyId: string,
    item: Omit<CatalogItem, 'id' | 'companyId'>
  ): Promise<CatalogItem> {
    const db = this.readStore();
    const created: CatalogItem = {
      ...item,
      id: generateId('cat'),
      companyId,
    };
    db.catalog.unshift(created);
    this.writeStore(db);
    return created;
  }

  async updateCatalogItem(
    companyId: string,
    itemId: string,
    patch: Partial<CatalogItem>
  ): Promise<CatalogItem> {
    const db = this.readStore();
    const idx = db.catalog.findIndex((i) => i.id === itemId && i.companyId === companyId);
    if (idx === -1) throw new Error('Item do catálogo não encontrado.');
    db.catalog[idx] = { ...db.catalog[idx], ...patch, id: itemId, companyId };
    this.writeStore(db);
    return db.catalog[idx];
  }

  async deleteCatalogItem(companyId: string, itemId: string): Promise<void> {
    const db = this.readStore();
    db.catalog = db.catalog.filter((i) => !(i.id === itemId && i.companyId === companyId));
    this.writeStore(db);
  }

  async addPricingSimulation(
    companyId: string,
    simulation: Omit<PricingSimulation, 'id' | 'companyId' | 'createdAt'>
  ): Promise<PricingSimulation> {
    const db = this.readStore();
    const created: PricingSimulation = {
      ...simulation,
      id: generateId('sim'),
      companyId,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    db.pricingSimulations.unshift(created);
    this.writeStore(db);
    return created;
  }

  async deletePricingSimulation(companyId: string, simulationId: string): Promise<void> {
    const db = this.readStore();
    db.pricingSimulations = db.pricingSimulations.filter(
      (s) => !(s.id === simulationId && s.companyId === companyId)
    );
    this.writeStore(db);
  }

  async addObligation(
    companyId: string,
    obligation: Omit<FiscalObligation, 'id' | 'companyId'>
  ): Promise<FiscalObligation> {
    const db = this.readStore();
    const created: FiscalObligation = {
      ...obligation,
      id: generateId('obg'),
      companyId,
    };
    db.obligations.unshift(created);
    this.writeStore(db);
    return created;
  }

  async updateObligation(
    companyId: string,
    obligationId: string,
    patch: Partial<FiscalObligation>
  ): Promise<FiscalObligation> {
    const db = this.readStore();
    const idx = db.obligations.findIndex((o) => o.id === obligationId && o.companyId === companyId);
    if (idx === -1) throw new Error('Obrigação fiscal não encontrada.');
    db.obligations[idx] = { ...db.obligations[idx], ...patch, id: obligationId, companyId };
    this.writeStore(db);
    return db.obligations[idx];
  }

  async saveIrpfRecord(companyId: string, record: IrpfYearRecord): Promise<IrpfYearRecord> {
    const db = this.readStore();
    if (!db.irpfRecordsByCompany[companyId]) {
      db.irpfRecordsByCompany[companyId] = {};
    }
    const updated: IrpfYearRecord = {
      ...record,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    db.irpfRecordsByCompany[companyId][record.year] = updated;
    this.writeStore(db);
    return updated;
  }

  async getGlobalFiscalDefaults(): Promise<GlobalFiscalReferenceDefaults> {
    return this.readStore().globalFiscalDefaults;
  }

  async updateGlobalFiscalDefaults(
    defaults: GlobalFiscalReferenceDefaults
  ): Promise<GlobalFiscalReferenceDefaults> {
    const db = this.readStore();
    db.globalFiscalDefaults = {
      ...defaults,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    this.writeStore(db);
    return db.globalFiscalDefaults;
  }

  async getPlatformSupportSettings(): Promise<PlatformSupportSettings> {
    return this.readStore().platformSupportSettings;
  }

  async updatePlatformSupportSettings(
    settings: Omit<PlatformSupportSettings, 'updatedAt'>
  ): Promise<PlatformSupportSettings> {
    const label = settings.supportChannelLabel.trim();
    const email = settings.supportEmail.trim().toLowerCase();
    const whatsapp = settings.supportWhatsapp.trim();
    const url = settings.supportUrl.trim();
    const hours = settings.supportHours.trim();

    if (label.length < 2 || label.length > 120) {
      throw new Error('Informe um nome institucional de suporte entre 2 e 120 caracteres.');
    }
    if (!/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)) {
      throw new Error('Informe um endereço de e-mail institucional válido.');
    }
    if (url && !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?(\/.*)?$/i.test(url)) {
      throw new Error('O link institucional deve iniciar com https://.');
    }

    const db = this.readStore();
    db.platformSupportSettings = {
      supportChannelLabel: label,
      supportEmail: email,
      supportWhatsapp: whatsapp.slice(0, 40),
      supportUrl: url,
      supportHours: hours.slice(0, 160),
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    this.writeStore(db);
    return db.platformSupportSettings;
  }

  async listMasterUsers(): Promise<MasterPlatformUser[]> {
    return this.readStore().masterUsers;
  }

  async updateMasterUserStatus(
    userId: string,
    accessStatus: MasterPlatformUser['accessStatus']
  ): Promise<MasterPlatformUser> {
    const db = this.readStore();
    const idx = db.masterUsers.findIndex((u) => u.id === userId);
    if (idx === -1) throw new Error('Usuário não encontrado.');
    db.masterUsers[idx] = { ...db.masterUsers[idx], accessStatus };
    this.writeStore(db);
    return db.masterUsers[idx];
  }

  async listMasterAnnouncements(): Promise<MasterAnnouncement[]> {
    return this.readStore().masterAnnouncements;
  }

  async createMasterAnnouncement(
    announcement: Omit<MasterAnnouncement, 'id' | 'publishedAt'>
  ): Promise<MasterAnnouncement> {
    const db = this.readStore();
    const created: MasterAnnouncement = {
      ...announcement,
      id: generateId('ann'),
      publishedAt: new Date().toISOString().slice(0, 10),
    };
    db.masterAnnouncements.unshift(created);
    this.writeStore(db);
    return created;
  }

  async toggleMasterAnnouncement(id: string, active: boolean): Promise<MasterAnnouncement> {
    const db = this.readStore();
    const idx = db.masterAnnouncements.findIndex((a) => a.id === id);
    if (idx === -1) throw new Error('Comunicado não encontrado.');
    db.masterAnnouncements[idx] = { ...db.masterAnnouncements[idx], active };
    this.writeStore(db);
    return db.masterAnnouncements[idx];
  }

  async getPlatformAggregateStats(): Promise<PlatformOperationalStats> {
    const db = this.readStore();
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);

    return {
      totalUsers: db.masterUsers.length,
      activeUsers: db.masterUsers.filter((u) => u.accessStatus === 'ativo').length,
      suspendedUsers: db.masterUsers.filter((u) => u.accessStatus === 'suspenso').length,
      newSignups30d: db.masterUsers.filter((u) => u.createdAt >= thirtyDaysAgo).length,
      totalCompanies: db.companies.length,
      activeCompanies: db.companies.filter((c) => c.status === 'ativa').length,
      activeAnnouncements: db.masterAnnouncements.filter((a) => a.active).length,
    };
  }

  async resetDemoData(): Promise<void> {
    const initial = createInitialSnapshot();
    this.writeStore(initial);
  }
}

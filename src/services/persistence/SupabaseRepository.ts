import { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_GLOBAL_FISCAL_REFERENCES } from '../../data/demoSeed';
import { fromCents, toCents } from '../../domain/money';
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
  MeiActivityType,
  OpeningBalanceAuditEntry,
  PeriodPresetId,
  PlatformSupportSettings,
  PricingSimulation,
  TransactionSettlement,
} from '../../types/domain';
import {
  AccountAccessStatus,
  DataRepository,
  IdempotencyStatusResult,
  PlatformOperationalStats,
  ReverseSettlementOptions,
  SettlementInput,
} from './DataRepository';
import { markStockAdjustedAtomically } from '../financial/atomicStockTracker';

/**
 * Implementação real da camada DataRepository utilizando Supabase PostgreSQL + RLS + RPCs transacionais.
 *
 * Alinhada à migração `supabase/migrations/001_neo_mei_initial_schema.sql`:
 * - Operações financeiras (`transactions` e `transaction_settlements`), onboarding,
 *   saldo inicial e exclusão de empresa trafegam exclusivamente por RPCs transacionais
 *   com idempotência verificada por hash SHA-256.
 * - Fontes de verdade únicas e relacionais:
 *   - `transaction_settlements` para baixas e estornos;
 *   - `opening_balance_audits` para histórico de saldo inicial;
 *   - `official_fiscal_parameters_by_year` para parâmetros oficiais/globais versionados;
 *   - `company_fiscal_references_by_year` para referências editáveis do cliente.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

function generateIdempotencyKey(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}:${randomPart}`;
}

function isMasterPrivilegeError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '42501') return true;
  const msg = (error.message ?? '').toLowerCase();
  return msg.includes('administradores master') || msg.includes('permission denied');
}

function mapAnnouncementAudienceToDb(audience: MasterAnnouncement['audience']): 'todos' | 'ativos' | 'novos' {
  if (audience === 'novos_usuarios') return 'novos';
  return audience === 'ativos' ? 'ativos' : 'todos';
}

function mapAnnouncementAudienceFromDb(audience: unknown): MasterAnnouncement['audience'] {
  if (audience === 'novos' || audience === 'novos_usuarios') return 'novos_usuarios';
  if (audience === 'ativos') return 'ativos';
  return 'todos';
}

const VALID_PERIOD_PRESETS: ReadonlySet<string> = new Set([
  'current_month',
  'previous_month',
  'last_3_months',
  'last_6_months',
  'current_year',
]);

function sanitizeCompanyPreferences(raw: unknown): CompanyPreferences {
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

function mapPlatformSupportRow(row: any): PlatformSupportSettings {
  if (!row) return { ...DEFAULT_PLATFORM_SUPPORT_SETTINGS };
  return {
    supportChannelLabel:
      typeof row.support_channel_label === 'string' && row.support_channel_label.trim()
        ? row.support_channel_label.trim()
        : DEFAULT_PLATFORM_SUPPORT_SETTINGS.supportChannelLabel,
    supportEmail:
      typeof row.support_email === 'string' && row.support_email.trim()
        ? row.support_email.trim()
        : DEFAULT_PLATFORM_SUPPORT_SETTINGS.supportEmail,
    supportWhatsapp: typeof row.support_whatsapp === 'string' ? row.support_whatsapp.trim() : '',
    supportUrl: typeof row.support_url === 'string' ? row.support_url.trim() : '',
    supportHours: typeof row.support_hours === 'string' ? row.support_hours.trim() : '',
    updatedAt:
      typeof row.updated_at === 'string' ? row.updated_at.slice(0, 10) : '',
  };
}

function mapSettlementRow(row: any): TransactionSettlement {
  return {
    id: String(row.id),
    amount: fromCents(Number(row.amount_cents ?? 0)),
    date: String(row.settlement_date),
    paymentMethod: String(row.payment_method ?? 'Pix'),
    notes: row.notes ? String(row.notes) : undefined,
    isReversal: Boolean(row.is_reversal),
    reversedSettlementId: row.reversed_settlement_id
      ? String(row.reversed_settlement_id)
      : undefined,
    reason: row.reason ? String(row.reason) : undefined,
    createdAt:
      typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
  };
}

function mapOpeningBalanceAuditRow(row: any): OpeningBalanceAuditEntry {
  return {
    id: String(row.id),
    previousBalance: fromCents(Number(row.previous_balance_cents ?? 0)),
    newBalance: fromCents(Number(row.new_balance_cents ?? 0)),
    referenceDate: String(row.reference_date),
    reason: String(row.reason ?? ''),
    changedAt:
      typeof row.changed_at === 'string' ? row.changed_at : new Date().toISOString(),
  };
}

function resolveEstimatedDasForActivity(
  officialRow: any | undefined,
  activityType: MeiActivityType
): number {
  if (!officialRow) {
    if (activityType === 'comercio') return DEFAULT_GLOBAL_FISCAL_REFERENCES.estimatedDasComercio;
    if (activityType === 'comercio_servicos')
      return DEFAULT_GLOBAL_FISCAL_REFERENCES.estimatedDasMisto;
    return DEFAULT_GLOBAL_FISCAL_REFERENCES.estimatedDasServicos;
  }
  if (activityType === 'comercio') {
    return fromCents(Number(officialRow.estimated_das_comercio_cents ?? 7690));
  }
  if (activityType === 'comercio_servicos') {
    return fromCents(Number(officialRow.estimated_das_misto_cents ?? 8190));
  }
  return fromCents(Number(officialRow.estimated_das_servicos_cents ?? 8090));
}

function buildFiscalParametersByYear(
  activityType: MeiActivityType,
  activeYear: number,
  companyRefs: any[],
  officialByYear: Map<number, any>
): { current: FiscalParameters; byYear: Record<number, FiscalParameters> } {
  const byYear: Record<number, FiscalParameters> = {};

  for (const ref of companyRefs) {
    const year = Number(ref.reference_year);
    const official = officialByYear.get(year);
    byYear[year] = {
      annualRevenueLimitReference: fromCents(Number(ref.annual_revenue_limit_cents ?? 8100000)),
      alertThresholdPercent: Number(ref.alert_threshold_percent ?? 80),
      dasDueDay: Number(ref.das_due_day ?? 20),
      estimatedMonthlyDasReference: fromCents(Number(ref.estimated_monthly_das_cents ?? 8090)),
      referenceYear: year,
      // Validação oficial vem EXCLUSIVAMENTE da tabela oficial gerida pelo MASTER
      isOfficiallyValidated: Boolean(official?.is_officially_validated),
      officialSource: official?.is_officially_validated
        ? String(official.official_source ?? '')
        : undefined,
      proportionalStartMonth:
        ref.proportional_start_month !== null && ref.proportional_start_month !== undefined
          ? Number(ref.proportional_start_month)
          : undefined,
      lastUpdatedAt:
        typeof ref.updated_at === 'string'
          ? ref.updated_at.slice(0, 10)
          : new Date().toISOString().slice(0, 10),
      note:
        ref.custom_note ||
        official?.disclaimer ||
        DEFAULT_GLOBAL_FISCAL_REFERENCES.disclaimer,
    };
  }

  // Caso o ano ativo ainda não tenha customização própria, compõe referência a partir dos parâmetros oficiais/globais
  if (!byYear[activeYear]) {
    const official = officialByYear.get(activeYear);
    byYear[activeYear] = {
      annualRevenueLimitReference: official
        ? fromCents(Number(official.annual_revenue_limit_cents ?? 8100000))
        : DEFAULT_GLOBAL_FISCAL_REFERENCES.annualRevenueLimitReference,
      alertThresholdPercent: official
        ? Number(official.alert_threshold_percent ?? 80)
        : DEFAULT_GLOBAL_FISCAL_REFERENCES.alertThresholdPercent,
      dasDueDay: official
        ? Number(official.default_das_due_day ?? 20)
        : DEFAULT_GLOBAL_FISCAL_REFERENCES.defaultDasDueDay,
      estimatedMonthlyDasReference: resolveEstimatedDasForActivity(official, activityType),
      referenceYear: activeYear,
      isOfficiallyValidated: Boolean(official?.is_officially_validated),
      officialSource: official?.is_officially_validated
        ? String(official.official_source ?? '')
        : undefined,
      lastUpdatedAt:
        typeof official?.updated_at === 'string'
          ? official.updated_at.slice(0, 10)
          : new Date().toISOString().slice(0, 10),
      note: official?.disclaimer || DEFAULT_GLOBAL_FISCAL_REFERENCES.disclaimer,
    };
  }

  return { current: byYear[activeYear], byYear };
}

function mapRowToCompany(
  row: any,
  openingAudits: OpeningBalanceAuditEntry[],
  companyRefs: any[],
  officialByYear: Map<number, any>
): Company {
  const activityType: MeiActivityType =
    row.activity_type === 'comercio' || row.activity_type === 'comercio_servicos'
      ? row.activity_type
      : 'servicos';
  const activeFiscalYear = Number(row.active_fiscal_year ?? 2027);
  const { current, byYear } = buildFiscalParametersByYear(
    activityType,
    activeFiscalYear,
    companyRefs,
    officialByYear
  );

  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    ownerName: row.owner_name ?? undefined,
    legalName: row.legal_name ?? '',
    tradeName: row.trade_name,
    cnpj: row.cnpj ?? '',
    businessSegment: row.business_segment ?? undefined,
    activityType,
    cnaeDescription: row.cnae_description ?? '',
    city: row.city ?? '',
    state: row.state ?? '',
    email: row.email ?? '',
    phone: row.phone ?? '',
    openingBalance: fromCents(Number(row.opening_balance_cents ?? 0)),
    openingBalanceDate: row.opening_balance_date ?? undefined,
    openingBalanceHistory: openingAudits,
    primaryColor: row.primary_color ?? '#7C3AED',
    additionalInfo: row.additional_info ?? undefined,
    customRevenueCategories: Array.isArray(row.custom_revenue_categories)
      ? row.custom_revenue_categories
      : [],
    customExpenseCategories: Array.isArray(row.custom_expense_categories)
      ? row.custom_expense_categories
      : [],
    customPaymentMethods: Array.isArray(row.custom_payment_methods)
      ? row.custom_payment_methods
      : [],
    preferences: row.preferences ? sanitizeCompanyPreferences(row.preferences) : undefined,
    status: row.status ?? 'ativa',
    onboardingCompleted: Boolean(row.onboarding_completed),
    fiscalParameters: current,
    fiscalParametersByYear: byYear,
    createdAt:
      typeof row.created_at === 'string'
        ? row.created_at.slice(0, 10)
        : new Date().toISOString().slice(0, 10),
    isDemoData: false,
  };
}

function mapRowToTransaction(
  row: any,
  relationalSettlements?: TransactionSettlement[]
): FinancialTransaction {
  const settlements =
    relationalSettlements ??
    (Array.isArray(row.settlements) ? row.settlements.map(mapSettlementRow) : []);

  return {
    id: row.id,
    companyId: row.company_id,
    type: row.type,
    description: row.description,
    category: row.category,
    supplierName: row.supplier_name ?? undefined,
    catalogItemId: row.catalog_item_id ?? undefined,
    catalogItemName: row.catalog_item_name ?? undefined,
    quantity: row.quantity !== null && row.quantity !== undefined ? Number(row.quantity) : undefined,
    unitPrice:
      row.unit_price_cents !== null && row.unit_price_cents !== undefined
        ? fromCents(Number(row.unit_price_cents))
        : undefined,
    discount:
      row.discount_cents !== null && row.discount_cents !== undefined
        ? fromCents(Number(row.discount_cents))
        : undefined,
    amount: fromCents(Number(row.amount_cents ?? 0)),
    date: row.competence_date,
    dueDate: row.due_date,
    settlementDate: row.settlement_date ?? undefined,
    status: row.status,
    paymentMethod: row.payment_method,
    customerId: row.customer_id ?? undefined,
    customerName: row.customer_name ?? undefined,
    activityBucket: row.activity_bucket ?? undefined,
    isInternalTransfer: Boolean(row.is_internal_transfer),
    settlements,
    recurrence: row.recurrence ?? undefined,
    cancelledAt: row.cancelled_at ?? undefined,
    cancellationReason: row.cancellation_reason ?? undefined,
    notes: row.notes ?? undefined,
    isDemoData: false,
  };
}

function mapRowToCustomer(row: any): Customer {
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    documentType: row.document_type === 'CNPJ' ? 'CNPJ' : 'CPF',
    documentNumber: row.document_number ?? '',
    phone: row.phone ?? '',
    email: row.email ?? '',
    address: row.address ?? undefined,
    city: row.city ?? '',
    notes: row.notes ?? undefined,
    totalBilled: fromCents(Number(row.total_billed_cents ?? 0)),
    status: row.status ?? 'ativo',
    createdAt:
      typeof row.created_at === 'string'
        ? row.created_at.slice(0, 10)
        : new Date().toISOString().slice(0, 10),
    isDemoData: false,
  };
}

function mapRowToCatalogItem(row: any): CatalogItem {
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    type: row.type,
    sku: row.sku ?? '',
    category: row.category ?? '',
    unit: row.unit ?? 'un',
    unitCost: fromCents(Number(row.unit_cost_cents ?? 0)),
    salePrice: fromCents(Number(row.sale_price_cents ?? 0)),
    trackStock: Boolean(row.track_stock),
    stockQuantity:
      row.stock_quantity !== null && row.stock_quantity !== undefined
        ? Number(row.stock_quantity)
        : undefined,
    minStock:
      row.min_stock !== null && row.min_stock !== undefined ? Number(row.min_stock) : undefined,
    description: row.description ?? undefined,
    active: Boolean(row.active),
    isDemoData: false,
  };
}

function mapRowToSimulation(row: any): PricingSimulation {
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    catalogItemId: row.catalog_item_id ?? undefined,
    unitCost: fromCents(Number(row.unit_cost_cents ?? 0)),
    additionalCosts: fromCents(Number(row.additional_costs_cents ?? 0)),
    proportionalExpensesPercent: Number(row.proportional_expenses_percent ?? 0),
    salesFeesPercent: Number(row.sales_fees_percent ?? 0),
    commissionPercent: Number(row.commission_percent ?? 0),
    desiredProfitMarginPercent: Number(row.desired_profit_margin_percent ?? 0),
    suggestedPrice: fromCents(Number(row.suggested_price_cents ?? 0)),
    estimatedUnitProfit: fromCents(Number(row.estimated_unit_profit_cents ?? 0)),
    markupPercent: Number(row.markup_percent ?? 0),
    createdAt:
      typeof row.created_at === 'string'
        ? row.created_at.slice(0, 10)
        : new Date().toISOString().slice(0, 10),
  };
}

function mapRowToObligation(row: any): FiscalObligation {
  return {
    id: row.id,
    companyId: row.company_id,
    title: row.title,
    category: row.category,
    competence: row.competence,
    year: row.year !== null && row.year !== undefined ? Number(row.year) : undefined,
    dueDate: row.due_date,
    estimatedAmount: fromCents(Number(row.estimated_amount_cents ?? 0)),
    paidAt: row.paid_at ?? undefined,
    status: row.status,
    notes: row.notes ?? undefined,
    isDemoData: false,
  };
}

function mapRowToIrpf(row: any): IrpfYearRecord {
  return {
    year: Number(row.year),
    ownerWithdrawals: fromCents(Number(row.owner_withdrawals_cents ?? 0)),
    profitDistributions: fromCents(Number(row.profit_distributions_cents ?? 0)),
    hasFormalAccounting: Boolean(row.has_formal_accounting),
    questionnaireAnswers: row.questionnaire_answers ?? {},
    documentChecklist: row.document_checklist ?? {},
    dasnChecklist: row.dasn_checklist ?? {},
    notes: row.notes ?? '',
    updatedAt:
      typeof row.updated_at === 'string'
        ? row.updated_at.slice(0, 10)
        : new Date().toISOString().slice(0, 10),
  };
}

export class SupabaseRepository implements DataRepository {
  readonly providerName = 'supabase-postgres' as const;

  constructor(private readonly client: SupabaseClient) {}

  private async fetchOfficialParametersMap(): Promise<Map<number, any>> {
    const { data, error } = await this.client
      .from('official_fiscal_parameters_by_year')
      .select('*')
      .order('reference_year', { ascending: false });

    if (error) throw new Error(error.message);

    const map = new Map<number, any>();
    for (const row of data ?? []) {
      map.set(Number(row.reference_year), row);
    }
    return map;
  }

  private async hydrateCompanyById(companyId: string): Promise<Company> {
    const [compRes, auditRes, refRes, officialMap] = await Promise.all([
      this.client.from('companies').select('*').eq('id', companyId).single(),
      this.client
        .from('opening_balance_audits')
        .select('*')
        .eq('company_id', companyId)
        .order('changed_at', { ascending: false }),
      this.client
        .from('company_fiscal_references_by_year')
        .select('*')
        .eq('company_id', companyId),
      this.fetchOfficialParametersMap(),
    ]);

    if (compRes.error) throw new Error(compRes.error.message);
    if (auditRes.error) throw new Error(auditRes.error.message);
    if (refRes.error) throw new Error(refRes.error.message);

    return mapRowToCompany(
      compRes.data,
      (auditRes.data ?? []).map(mapOpeningBalanceAuditRow),
      refRes.data ?? [],
      officialMap
    );
  }

  async getAccountStatus(): Promise<AccountAccessStatus> {
    const { data, error } = await this.client.rpc('rpc_get_my_account_status');
    if (error) throw new Error(error.message);
    const status = data?.access_status;
    return {
      accessStatus:
        status === 'suspenso' || status === 'convidado' ? status : 'ativo',
      isMaster: Boolean(data?.is_master),
    };
  }

  async listCompanies(): Promise<Company[]> {
    const [compRes, auditRes, refRes, officialMap] = await Promise.all([
      this.client.from('companies').select('*').order('created_at', { ascending: false }),
      this.client
        .from('opening_balance_audits')
        .select('*')
        .order('changed_at', { ascending: false }),
      this.client.from('company_fiscal_references_by_year').select('*'),
      this.fetchOfficialParametersMap(),
    ]);

    if (compRes.error) throw new Error(compRes.error.message);
    if (auditRes.error) throw new Error(auditRes.error.message);
    if (refRes.error) throw new Error(refRes.error.message);

    const auditsByCompany = new Map<string, OpeningBalanceAuditEntry[]>();
    for (const row of auditRes.data ?? []) {
      const cid = String(row.company_id);
      const list = auditsByCompany.get(cid) ?? [];
      list.push(mapOpeningBalanceAuditRow(row));
      auditsByCompany.set(cid, list);
    }

    const refsByCompany = new Map<string, any[]>();
    for (const row of refRes.data ?? []) {
      const cid = String(row.company_id);
      const list = refsByCompany.get(cid) ?? [];
      list.push(row);
      refsByCompany.set(cid, list);
    }

    return (compRes.data ?? []).map((row: any) =>
      mapRowToCompany(
        row,
        auditsByCompany.get(String(row.id)) ?? [],
        refsByCompany.get(String(row.id)) ?? [],
        officialMap
      )
    );
  }

  async getCompanyWorkspace(companyId: string): Promise<CompanyWorkspaceData | null> {
    const [
      compRes,
      auditRes,
      refRes,
      officialMap,
      txRes,
      stlRes,
      custRes,
      catRes,
      oblRes,
      simRes,
      irpfRes,
    ] = await Promise.all([
      this.client.from('companies').select('*').eq('id', companyId).maybeSingle(),
      this.client
        .from('opening_balance_audits')
        .select('*')
        .eq('company_id', companyId)
        .order('changed_at', { ascending: false }),
      this.client
        .from('company_fiscal_references_by_year')
        .select('*')
        .eq('company_id', companyId),
      this.fetchOfficialParametersMap(),
      this.client
        .from('transactions')
        .select('*')
        .eq('company_id', companyId)
        .order('competence_date', { ascending: false }),
      this.client
        .from('transaction_settlements')
        .select('*')
        .eq('company_id', companyId)
        .order('created_at', { ascending: true }),
      this.client
        .from('customers')
        .select('*')
        .eq('company_id', companyId)
        .order('name', { ascending: true }),
      this.client
        .from('catalog_items')
        .select('*')
        .eq('company_id', companyId)
        .order('name', { ascending: true }),
      this.client
        .from('fiscal_obligations')
        .select('*')
        .eq('company_id', companyId)
        .order('due_date', { ascending: true }),
      this.client
        .from('pricing_simulations')
        .select('*')
        .eq('company_id', companyId)
        .order('created_at', { ascending: false }),
      this.client.from('irpf_year_records').select('*').eq('company_id', companyId),
    ]);

    if (compRes.error) throw new Error(compRes.error.message);
    if (!compRes.data) return null;

    if (auditRes.error) throw new Error(auditRes.error.message);
    if (refRes.error) throw new Error(refRes.error.message);
    if (txRes.error) throw new Error(txRes.error.message);
    if (stlRes.error) throw new Error(stlRes.error.message);
    if (custRes.error) throw new Error(custRes.error.message);
    if (catRes.error) throw new Error(catRes.error.message);
    if (oblRes.error) throw new Error(oblRes.error.message);
    if (simRes.error) throw new Error(simRes.error.message);
    if (irpfRes.error) throw new Error(irpfRes.error.message);

    // Fonte única de verdade das baixas/estornos: `public.transaction_settlements`
    const settlementsByTx = new Map<string, TransactionSettlement[]>();
    for (const row of stlRes.data ?? []) {
      const txId = String(row.transaction_id);
      const list = settlementsByTx.get(txId) ?? [];
      list.push(mapSettlementRow(row));
      settlementsByTx.set(txId, list);
    }

    const irpfRecords: Record<number, IrpfYearRecord> = {};
    for (const row of irpfRes.data ?? []) {
      const mapped = mapRowToIrpf(row);
      irpfRecords[mapped.year] = mapped;
    }

    return {
      company: mapRowToCompany(
        compRes.data,
        (auditRes.data ?? []).map(mapOpeningBalanceAuditRow),
        refRes.data ?? [],
        officialMap
      ),
      transactions: (txRes.data ?? []).map((row: any) =>
        mapRowToTransaction(row, settlementsByTx.get(String(row.id)) ?? [])
      ),
      customers: (custRes.data ?? []).map(mapRowToCustomer),
      catalog: (catRes.data ?? []).map(mapRowToCatalogItem),
      obligations: (oblRes.data ?? []).map(mapRowToObligation),
      pricingSimulations: (simRes.data ?? []).map(mapRowToSimulation),
      irpfRecords,
    };
  }

  async createCompany(
    company: Omit<Company, 'id' | 'createdAt'>,
    idempotencyKey?: string
  ): Promise<Company> {
    const { data, error } = await this.client.rpc('rpc_complete_company_onboarding', {
      p_trade_name: company.tradeName,
      p_business_segment: company.businessSegment ?? company.cnaeDescription ?? 'Serviços',
      p_owner_name: company.ownerName ?? '',
      p_cnpj: company.cnpj ?? '',
      p_activity_type: company.activityType,
      p_opening_balance_cents: toCents(company.openingBalance ?? 0),
      p_opening_balance_date:
        company.openingBalanceDate ?? new Date().toISOString().slice(0, 10),
      p_primary_color: company.primaryColor ?? '#7C3AED',
      p_reference_year: company.fiscalParameters?.referenceYear ?? 2027,
      p_idempotency_key: idempotencyKey ?? generateIdempotencyKey('onboarding'),
    });

    if (error) throw new Error(error.message);
    return this.hydrateCompanyById(String(data.id));
  }

  async updateCompany(companyId: string, patch: Partial<Company>): Promise<Company> {
    // Nunca envia colunas protegidas (`opening_balance_cents`, `opening_balance_date`,
    // `owner_user_id`, `status`, `onboarding_completed`) nem chaves institucionais em `preferences`.
    const dbPatch: Record<string, unknown> = {};
    if (patch.ownerName !== undefined) dbPatch.owner_name = patch.ownerName;
    if (patch.legalName !== undefined) dbPatch.legal_name = patch.legalName;
    if (patch.tradeName !== undefined) dbPatch.trade_name = patch.tradeName;
    if (patch.cnpj !== undefined) dbPatch.cnpj = patch.cnpj;
    if (patch.businessSegment !== undefined) dbPatch.business_segment = patch.businessSegment;
    if (patch.activityType !== undefined) dbPatch.activity_type = patch.activityType;
    if (patch.cnaeDescription !== undefined) dbPatch.cnae_description = patch.cnaeDescription;
    if (patch.city !== undefined) dbPatch.city = patch.city;
    if (patch.state !== undefined) dbPatch.state = patch.state;
    if (patch.email !== undefined) dbPatch.email = patch.email;
    if (patch.phone !== undefined) dbPatch.phone = patch.phone;
    if (patch.primaryColor !== undefined) dbPatch.primary_color = patch.primaryColor;
    if (patch.additionalInfo !== undefined) dbPatch.additional_info = patch.additionalInfo;
    if (patch.customRevenueCategories !== undefined)
      dbPatch.custom_revenue_categories = patch.customRevenueCategories;
    if (patch.customExpenseCategories !== undefined)
      dbPatch.custom_expense_categories = patch.customExpenseCategories;
    if (patch.customPaymentMethods !== undefined)
      dbPatch.custom_payment_methods = patch.customPaymentMethods;
    if (patch.preferences !== undefined) {
      dbPatch.preferences = sanitizeCompanyPreferences(patch.preferences);
    }
    if (patch.fiscalParameters?.referenceYear !== undefined) {
      dbPatch.active_fiscal_year = patch.fiscalParameters.referenceYear;
    }

    if (Object.keys(dbPatch).length > 0) {
      const { error } = await this.client
        .from('companies')
        .update(dbPatch)
        .eq('id', companyId);
      if (error) throw new Error(error.message);
    }

    return this.hydrateCompanyById(companyId);
  }

  async checkIdempotencyStatus(
    operation: string,
    idempotencyKey: string
  ): Promise<IdempotencyStatusResult> {
    const cleanKey = idempotencyKey.trim();
    if (!cleanKey) {
      return { found: false, status: 'not_found' };
    }
    const { data, error } = await this.client.rpc('rpc_check_idempotency_status', {
      p_operation: operation,
      p_idempotency_key: cleanKey,
    });
    if (error) {
      // Durante janela transitória antes de a migração 002 estar aplicada ou em queda de rede,
      // retorna 'unknown' para preservar a mesma chave pendente sem rotacioná-la.
      return { found: false, status: 'unknown' };
    }
    if (data && typeof data === 'object' && (data as Record<string, unknown>).found === true) {
      return {
        found: true,
        status: 'completed',
        response: (data as Record<string, unknown>).response,
        createdAt:
          typeof (data as Record<string, unknown>).created_at === 'string'
            ? String((data as Record<string, unknown>).created_at)
            : undefined,
      };
    }
    return { found: false, status: 'not_found' };
  }

  async updateCompanyStatusFromMaster(
    companyId: string,
    status: Company['status'],
    reason?: string
  ): Promise<void> {
    const { error } = await this.client.rpc('rpc_master_update_company_status', {
      p_company_id: companyId,
      p_status: status,
      p_reason: reason?.trim() || 'Atualizado via painel MASTER',
    });
    if (error) {
      if (error.code === 'PGRST202') {
        throw new Error(
          'A alteração administrativa de status da empresa requer a migração 002 aplicada no banco de dados.'
        );
      }
      throw new Error(error.message);
    }
  }

  async updateOpeningBalance(
    companyId: string,
    newBalance: number,
    referenceDate: string,
    reason: string,
    idempotencyKey?: string
  ): Promise<Company> {
    const { error } = await this.client.rpc('rpc_update_opening_balance', {
      p_company_id: companyId,
      p_new_balance_cents: toCents(newBalance),
      p_reference_date: referenceDate.slice(0, 10),
      p_reason: reason.trim() || 'Ajuste manual de saldo inicial',
      p_idempotency_key: idempotencyKey ?? generateIdempotencyKey('opening-balance'),
    });
    if (error) throw new Error(error.message);
    return this.hydrateCompanyById(companyId);
  }

  async deleteCompany(companyId: string, reason?: string): Promise<void> {
    const { error } = await this.client.rpc('rpc_delete_company', {
      p_company_id: companyId,
      p_reason: reason?.trim() || 'Solicitação do titular',
    });
    if (error) throw new Error(error.message);
  }

  async updateFiscalParameters(companyId: string, params: FiscalParameters): Promise<Company> {
    return this.updateFiscalParametersForYear(companyId, params.referenceYear, params);
  }

  async updateFiscalParametersForYear(
    companyId: string,
    year: number,
    params: FiscalParameters
  ): Promise<Company> {
    const { error } = await this.client
      .from('company_fiscal_references_by_year')
      .upsert(
        {
          company_id: companyId,
          reference_year: year,
          annual_revenue_limit_cents: toCents(params.annualRevenueLimitReference),
          alert_threshold_percent: params.alertThresholdPercent,
          das_due_day: params.dasDueDay,
          estimated_monthly_das_cents: toCents(params.estimatedMonthlyDasReference),
          proportional_start_month: params.proportionalStartMonth ?? null,
          custom_note: params.note ?? '',
        },
        { onConflict: 'company_id,reference_year' }
      );
    if (error) throw new Error(error.message);

    const { error: yearUpdateError } = await this.client
      .from('companies')
      .update({ active_fiscal_year: year })
      .eq('id', companyId);

    if (yearUpdateError && yearUpdateError.code !== '42501') {
      throw new Error(yearUpdateError.message);
    }

    return this.hydrateCompanyById(companyId);
  }

  async addTransaction(
    companyId: string,
    tx: Omit<FinancialTransaction, 'id' | 'companyId'>,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    // Calcula liquidação inicial atômica quando o lançamento já nasce baixado (total ou parcial)
    const initialSettlement =
      tx.settlements && tx.settlements.length > 0
        ? tx.settlements.find((s) => !s.isReversal)
        : undefined;

    const initialSettlementCents = initialSettlement
      ? toCents(initialSettlement.amount)
      : tx.status === 'pago'
        ? toCents(tx.amount)
        : 0;

    const { data, error } = await this.client.rpc('rpc_create_transaction', {
      p_company_id: companyId,
      p_type: tx.type,
      p_description: tx.description,
      p_category: tx.category,
      p_amount_cents: toCents(tx.amount),
      p_competence_date: tx.date,
      p_due_date: tx.dueDate,
      p_payment_method: tx.paymentMethod,
      p_supplier_name: tx.supplierName ?? null,
      p_catalog_item_id: tx.catalogItemId ?? null,
      p_catalog_item_name: tx.catalogItemName ?? null,
      p_quantity: tx.quantity ?? null,
      p_unit_price_cents: tx.unitPrice !== undefined ? toCents(tx.unitPrice) : null,
      p_discount_cents: tx.discount !== undefined ? toCents(tx.discount) : null,
      p_customer_id: tx.customerId ?? null,
      p_customer_name: tx.customerName ?? null,
      p_activity_bucket: tx.activityBucket ?? null,
      p_is_internal_transfer: Boolean(tx.isInternalTransfer),
      p_notes: tx.notes ?? '',
      p_initial_settlement_cents: initialSettlementCents,
      p_initial_settlement_date:
        initialSettlementCents > 0
          ? initialSettlement?.date ?? tx.settlementDate ?? tx.date
          : null,
      p_initial_payment_method:
        initialSettlementCents > 0
          ? initialSettlement?.paymentMethod ?? tx.paymentMethod
          : null,
      p_initial_settlement_notes: initialSettlement?.notes ?? '',
      p_idempotency_key: idempotencyKey ?? generateIdempotencyKey('tx-create'),
    });

    if (error) throw new Error(error.message);
    const mapped = mapRowToTransaction(data);
    if (data && typeof data === 'object' && (data as Record<string, unknown>).stock_adjusted_atomically === true) {
      markStockAdjustedAtomically(mapped.id);
    }
    return mapped;
  }

  async addTransactionsBatch(
    companyId: string,
    txs: Omit<FinancialTransaction, 'id' | 'companyId'>[],
    idempotencyKey?: string
  ): Promise<FinancialTransaction[]> {
    if (txs.length === 0) return [];

    const itemsPayload = txs.map((tx) => {
      const initialSettlement =
        tx.settlements && tx.settlements.length > 0
          ? tx.settlements.find((s) => !s.isReversal)
          : undefined;
      const initialSettlementCents = initialSettlement
        ? toCents(initialSettlement.amount)
        : tx.status === 'pago'
          ? toCents(tx.amount)
          : 0;

      return {
        type: tx.type,
        description: tx.description,
        category: tx.category,
        supplier_name: tx.supplierName ?? null,
        catalog_item_id: tx.catalogItemId ?? null,
        catalog_item_name: tx.catalogItemName ?? null,
        amount_cents: toCents(tx.amount),
        competence_date: tx.date,
        due_date: tx.dueDate,
        payment_method: tx.paymentMethod,
        customer_id: tx.customerId ?? null,
        customer_name: tx.customerName ?? null,
        activity_bucket: tx.activityBucket ?? null,
        is_internal_transfer: Boolean(tx.isInternalTransfer),
        recurrence: tx.recurrence ?? null,
        recurrence_key: tx.recurrence?.recurrenceKey ?? null,
        notes: tx.notes ?? '',
        initial_settlement_cents: initialSettlementCents,
        initial_settlement_date:
          initialSettlementCents > 0
            ? initialSettlement?.date ?? tx.settlementDate ?? tx.date
            : null,
      };
    });

    const { data, error } = await this.client.rpc('rpc_create_recurring_transactions', {
      p_company_id: companyId,
      p_items: itemsPayload,
      p_idempotency_key: idempotencyKey ?? generateIdempotencyKey('tx-recurring'),
    });

    if (error) throw new Error(error.message);
    const createdList = Array.isArray(data?.transactions) ? data.transactions : [];
    return createdList.map((row: any) => mapRowToTransaction(row));
  }

  async updateTransaction(
    companyId: string,
    txId: string,
    patch: Partial<FinancialTransaction>,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    // Nunca envia status/settlements/cancelamento via edição genérica; usa apenas campos editáveis seguros
    const safePatch: Record<string, unknown> = {};
    if (patch.type !== undefined) safePatch.type = patch.type;
    if (patch.description !== undefined) safePatch.description = patch.description;
    if (patch.category !== undefined) safePatch.category = patch.category;
    if (patch.supplierName !== undefined) safePatch.supplier_name = patch.supplierName;
    if (patch.catalogItemId !== undefined) safePatch.catalog_item_id = patch.catalogItemId;
    if (patch.catalogItemName !== undefined) safePatch.catalog_item_name = patch.catalogItemName;
    if (patch.quantity !== undefined) safePatch.quantity = patch.quantity;
    if (patch.unitPrice !== undefined) safePatch.unit_price_cents = toCents(patch.unitPrice);
    if (patch.discount !== undefined) safePatch.discount_cents = toCents(patch.discount);
    if (patch.amount !== undefined) safePatch.amount_cents = toCents(patch.amount);
    if (patch.date !== undefined) safePatch.competence_date = patch.date;
    if (patch.dueDate !== undefined) safePatch.due_date = patch.dueDate;
    if (patch.paymentMethod !== undefined) safePatch.payment_method = patch.paymentMethod;
    if (patch.customerId !== undefined) safePatch.customer_id = patch.customerId ?? null;
    if (patch.customerName !== undefined) safePatch.customer_name = patch.customerName ?? null;
    if (patch.activityBucket !== undefined) safePatch.activity_bucket = patch.activityBucket ?? null;
    if (patch.isInternalTransfer !== undefined)
      safePatch.is_internal_transfer = patch.isInternalTransfer;
    if (patch.notes !== undefined) safePatch.notes = patch.notes;

    const { data, error } = await this.client.rpc('rpc_update_transaction', {
      p_company_id: companyId,
      p_transaction_id: txId,
      p_patch: safePatch,
      p_idempotency_key: idempotencyKey ?? generateIdempotencyKey('tx-update'),
    });

    if (error) throw new Error(error.message);
    return mapRowToTransaction(data);
  }

  async recordTransactionSettlement(
    companyId: string,
    txId: string,
    input: SettlementInput,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    const { data, error } = await this.client.rpc('rpc_record_transaction_settlement', {
      p_company_id: companyId,
      p_transaction_id: txId,
      p_amount_cents: toCents(input.amount),
      p_settlement_date: input.date.slice(0, 10),
      p_payment_method: input.paymentMethod,
      p_notes: input.notes ?? '',
      p_idempotency_key: idempotencyKey ?? generateIdempotencyKey('tx-settle'),
    });

    if (error) throw new Error(error.message);
    return mapRowToTransaction(data);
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
        `Data de estorno inválida ("${rawDate}"). Utilize formato ISO YYYY-MM-DD ou objeto tipado { reversalDate, idempotencyKey }.`
      );
    }

    const { data, error } = await this.client.rpc('rpc_reverse_transaction_settlement', {
      p_company_id: companyId,
      p_transaction_id: txId,
      p_settlement_id: settlementId,
      p_reason: reason.trim(),
      p_reversal_date: (rawDate || new Date().toISOString().slice(0, 10)).slice(0, 10),
      p_idempotency_key: resolvedKey ?? generateIdempotencyKey('tx-reverse'),
    });

    if (error) throw new Error(error.message);
    return mapRowToTransaction(data);
  }

  async cancelTransaction(
    companyId: string,
    txId: string,
    reason: string,
    idempotencyKey?: string
  ): Promise<FinancialTransaction> {
    const { data, error } = await this.client.rpc('rpc_cancel_transaction', {
      p_company_id: companyId,
      p_transaction_id: txId,
      p_reason: reason.trim() || 'Cancelado pelo usuário',
      p_idempotency_key: idempotencyKey ?? generateIdempotencyKey('tx-cancel'),
    });

    if (error) throw new Error(error.message);
    return mapRowToTransaction(data);
  }

  async deleteTransaction(
    companyId: string,
    txId: string,
    idempotencyKey?: string
  ): Promise<void> {
    const { error } = await this.client.rpc('rpc_delete_transaction', {
      p_company_id: companyId,
      p_transaction_id: txId,
      p_idempotency_key: idempotencyKey ?? generateIdempotencyKey('tx-delete'),
    });

    if (error) {
      // Compatibilidade transitória caso a migração 002 ainda não tenha sido aplicada no banco
      if (error.code === 'PGRST202') {
        const fallback = await this.client.rpc('rpc_delete_transaction', {
          p_company_id: companyId,
          p_transaction_id: txId,
        });
        if (fallback.error) throw new Error(fallback.error.message);
        return;
      }
      throw new Error(error.message);
    }
  }

  async addCustomer(
    companyId: string,
    customer: Omit<Customer, 'id' | 'companyId' | 'createdAt'>
  ): Promise<Customer> {
    // Nunca envia total_billed_cents — valor derivado das movimentações financeiras
    const { data, error } = await this.client
      .from('customers')
      .insert({
        company_id: companyId,
        name: customer.name,
        document_type: customer.documentType,
        document_number: customer.documentNumber,
        phone: customer.phone,
        email: customer.email,
        address: customer.address ?? '',
        city: customer.city,
        notes: customer.notes ?? '',
        status: customer.status,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapRowToCustomer(data);
  }

  async updateCustomer(
    companyId: string,
    customerId: string,
    patch: Partial<Customer>
  ): Promise<Customer> {
    // Nunca envia total_billed_cents nem colunas de identidade
    const dbPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) dbPatch.name = patch.name;
    if (patch.documentType !== undefined) dbPatch.document_type = patch.documentType;
    if (patch.documentNumber !== undefined) dbPatch.document_number = patch.documentNumber;
    if (patch.phone !== undefined) dbPatch.phone = patch.phone;
    if (patch.email !== undefined) dbPatch.email = patch.email;
    if (patch.address !== undefined) dbPatch.address = patch.address;
    if (patch.city !== undefined) dbPatch.city = patch.city;
    if (patch.notes !== undefined) dbPatch.notes = patch.notes;
    if (patch.status !== undefined) dbPatch.status = patch.status;

    const { data, error } = await this.client
      .from('customers')
      .update(dbPatch)
      .eq('company_id', companyId)
      .eq('id', customerId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapRowToCustomer(data);
  }

  async deleteCustomer(companyId: string, customerId: string): Promise<void> {
    const { error } = await this.client
      .from('customers')
      .delete()
      .eq('company_id', companyId)
      .eq('id', customerId);
    if (error) throw new Error(error.message);
  }

  async addCatalogItem(
    companyId: string,
    item: Omit<CatalogItem, 'id' | 'companyId'>
  ): Promise<CatalogItem> {
    const { data, error } = await this.client
      .from('catalog_items')
      .insert({
        company_id: companyId,
        name: item.name,
        type: item.type,
        sku: item.sku,
        category: item.category,
        unit: item.unit,
        unit_cost_cents: toCents(item.unitCost),
        sale_price_cents: toCents(item.salePrice),
        track_stock: Boolean(item.trackStock),
        stock_quantity: item.stockQuantity ?? null,
        min_stock: item.minStock ?? null,
        description: item.description ?? '',
        active: item.active,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapRowToCatalogItem(data);
  }

  async updateCatalogItem(
    companyId: string,
    itemId: string,
    patch: Partial<CatalogItem>
  ): Promise<CatalogItem> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) dbPatch.name = patch.name;
    if (patch.type !== undefined) dbPatch.type = patch.type;
    if (patch.sku !== undefined) dbPatch.sku = patch.sku;
    if (patch.category !== undefined) dbPatch.category = patch.category;
    if (patch.unit !== undefined) dbPatch.unit = patch.unit;
    if (patch.unitCost !== undefined) dbPatch.unit_cost_cents = toCents(patch.unitCost);
    if (patch.salePrice !== undefined) dbPatch.sale_price_cents = toCents(patch.salePrice);
    if (patch.trackStock !== undefined) dbPatch.track_stock = patch.trackStock;
    if (patch.stockQuantity !== undefined) dbPatch.stock_quantity = patch.stockQuantity;
    if (patch.minStock !== undefined) dbPatch.min_stock = patch.minStock;
    if (patch.description !== undefined) dbPatch.description = patch.description;
    if (patch.active !== undefined) dbPatch.active = patch.active;

    const { data, error } = await this.client
      .from('catalog_items')
      .update(dbPatch)
      .eq('company_id', companyId)
      .eq('id', itemId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapRowToCatalogItem(data);
  }

  async deleteCatalogItem(companyId: string, itemId: string): Promise<void> {
    const { error } = await this.client
      .from('catalog_items')
      .delete()
      .eq('company_id', companyId)
      .eq('id', itemId);
    if (error) throw new Error(error.message);
  }

  async addPricingSimulation(
    companyId: string,
    simulation: Omit<PricingSimulation, 'id' | 'companyId' | 'createdAt'>
  ): Promise<PricingSimulation> {
    const { data, error } = await this.client
      .from('pricing_simulations')
      .insert({
        company_id: companyId,
        name: simulation.name,
        catalog_item_id: simulation.catalogItemId ?? null,
        unit_cost_cents: toCents(simulation.unitCost),
        additional_costs_cents: toCents(simulation.additionalCosts),
        proportional_expenses_percent: simulation.proportionalExpensesPercent,
        sales_fees_percent: simulation.salesFeesPercent,
        commission_percent: simulation.commissionPercent,
        desired_profit_margin_percent: simulation.desiredProfitMarginPercent,
        suggested_price_cents: toCents(simulation.suggestedPrice),
        estimated_unit_profit_cents: toCents(simulation.estimatedUnitProfit),
        markup_percent: simulation.markupPercent,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapRowToSimulation(data);
  }

  async deletePricingSimulation(companyId: string, simulationId: string): Promise<void> {
    const { error } = await this.client
      .from('pricing_simulations')
      .delete()
      .eq('company_id', companyId)
      .eq('id', simulationId);
    if (error) throw new Error(error.message);
  }

  async addObligation(
    companyId: string,
    obligation: Omit<FiscalObligation, 'id' | 'companyId'>
  ): Promise<FiscalObligation> {
    const { data, error } = await this.client
      .from('fiscal_obligations')
      .insert({
        company_id: companyId,
        title: obligation.title,
        category: obligation.category,
        competence: obligation.competence,
        year: obligation.year ?? null,
        due_date: obligation.dueDate,
        estimated_amount_cents: toCents(obligation.estimatedAmount),
        paid_at: obligation.paidAt ?? null,
        status: obligation.status,
        notes: obligation.notes ?? '',
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapRowToObligation(data);
  }

  async updateObligation(
    companyId: string,
    obligationId: string,
    patch: Partial<FiscalObligation>
  ): Promise<FiscalObligation> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.title !== undefined) dbPatch.title = patch.title;
    if (patch.category !== undefined) dbPatch.category = patch.category;
    if (patch.competence !== undefined) dbPatch.competence = patch.competence;
    if (patch.year !== undefined) dbPatch.year = patch.year;
    if (patch.dueDate !== undefined) dbPatch.due_date = patch.dueDate;
    if (patch.estimatedAmount !== undefined)
      dbPatch.estimated_amount_cents = toCents(patch.estimatedAmount);
    if (patch.paidAt !== undefined) dbPatch.paid_at = patch.paidAt ?? null;
    if (patch.status !== undefined) dbPatch.status = patch.status;
    if (patch.notes !== undefined) dbPatch.notes = patch.notes;

    const { data, error } = await this.client
      .from('fiscal_obligations')
      .update(dbPatch)
      .eq('company_id', companyId)
      .eq('id', obligationId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapRowToObligation(data);
  }

  async saveIrpfRecord(companyId: string, record: IrpfYearRecord): Promise<IrpfYearRecord> {
    const { data, error } = await this.client
      .from('irpf_year_records')
      .upsert(
        {
          company_id: companyId,
          year: record.year,
          owner_withdrawals_cents: toCents(record.ownerWithdrawals),
          profit_distributions_cents: toCents(record.profitDistributions),
          has_formal_accounting: record.hasFormalAccounting,
          questionnaire_answers: record.questionnaireAnswers,
          document_checklist: record.documentChecklist,
          dasn_checklist: record.dasnChecklist,
          notes: record.notes,
        },
        { onConflict: 'company_id,year' }
      )
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return mapRowToIrpf(data);
  }

  async getGlobalFiscalDefaults(): Promise<GlobalFiscalReferenceDefaults> {
    const { data, error } = await this.client
      .from('official_fiscal_parameters_by_year')
      .select('*')
      .order('reference_year', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) {
      return structuredClone(DEFAULT_GLOBAL_FISCAL_REFERENCES);
    }

    return {
      annualRevenueLimitReference: fromCents(Number(data.annual_revenue_limit_cents ?? 8100000)),
      alertThresholdPercent: Number(data.alert_threshold_percent ?? 80),
      defaultDasDueDay: Number(data.default_das_due_day ?? 20),
      estimatedDasComercio: fromCents(Number(data.estimated_das_comercio_cents ?? 7690)),
      estimatedDasServicos: fromCents(Number(data.estimated_das_servicos_cents ?? 8090)),
      estimatedDasMisto: fromCents(Number(data.estimated_das_misto_cents ?? 8190)),
      disclaimer: data.disclaimer ?? DEFAULT_GLOBAL_FISCAL_REFERENCES.disclaimer,
      updatedAt:
        typeof data.updated_at === 'string'
          ? data.updated_at.slice(0, 10)
          : new Date().toISOString().slice(0, 10),
    };
  }

  async updateGlobalFiscalDefaults(
    defaults: GlobalFiscalReferenceDefaults
  ): Promise<GlobalFiscalReferenceDefaults> {
    const { error } = await this.client.rpc('rpc_master_upsert_official_fiscal_parameters', {
      p_reference_year: 2027,
      p_annual_revenue_limit_cents: toCents(defaults.annualRevenueLimitReference),
      p_alert_threshold_percent: defaults.alertThresholdPercent,
      p_default_das_due_day: defaults.defaultDasDueDay,
      p_estimated_das_comercio_cents: toCents(defaults.estimatedDasComercio),
      p_estimated_das_servicos_cents: toCents(defaults.estimatedDasServicos),
      p_estimated_das_misto_cents: toCents(defaults.estimatedDasMisto),
      p_is_officially_validated: false,
      p_official_source: '',
      p_disclaimer: defaults.disclaimer,
    });
    if (error) throw new Error(error.message);
    return {
      ...defaults,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
  }

  async listMasterUsers(): Promise<MasterPlatformUser[]> {
    const { data, error } = await this.client.rpc('rpc_master_list_users');
    if (error) {
      if (isMasterPrivilegeError(error)) {
        return [];
      }
      throw new Error(error.message);
    }
    return Array.isArray(data) ? (data as MasterPlatformUser[]) : [];
  }

  async updateMasterUserStatus(
    userId: string,
    accessStatus: MasterPlatformUser['accessStatus']
  ): Promise<MasterPlatformUser> {
    const { data, error } = await this.client.rpc('rpc_master_update_user_status', {
      p_target_user_id: userId,
      p_access_status: accessStatus,
      p_reason: 'Atualização via painel MASTER NEO MEI',
    });
    if (error) throw new Error(error.message);
    return data as MasterPlatformUser;
  }

  async listMasterAnnouncements(): Promise<MasterAnnouncement[]> {
    const { data, error } = await this.client
      .from('platform_announcements')
      .select('*')
      .order('published_at', { ascending: false });
    if (error) throw new Error(error.message);
    if (!data) return [];
    return data.map((row: any) => ({
      id: row.id,
      title: row.title,
      message: row.message,
      audience: mapAnnouncementAudienceFromDb(row.audience),
      active: Boolean(row.active),
      publishedAt:
        typeof row.published_at === 'string'
          ? row.published_at.slice(0, 10)
          : new Date().toISOString().slice(0, 10),
    }));
  }

  async createMasterAnnouncement(
    announcement: Omit<MasterAnnouncement, 'id' | 'publishedAt'>
  ): Promise<MasterAnnouncement> {
    const { data, error } = await this.client.rpc('rpc_master_create_announcement', {
      p_title: announcement.title,
      p_message: announcement.message,
      p_audience: mapAnnouncementAudienceToDb(announcement.audience),
      p_active: announcement.active,
    });
    if (error) throw new Error(error.message);
    return {
      id: data.id,
      title: data.title,
      message: data.message,
      audience: mapAnnouncementAudienceFromDb(data.audience),
      active: Boolean(data.active),
      publishedAt: String(data.published_at).slice(0, 10),
    };
  }

  async toggleMasterAnnouncement(id: string, active: boolean): Promise<MasterAnnouncement> {
    const { data, error } = await this.client.rpc('rpc_master_toggle_announcement', {
      p_announcement_id: id,
      p_active: active,
    });
    if (error) throw new Error(error.message);
    return {
      id: data.id,
      title: data.title,
      message: data.message,
      audience: mapAnnouncementAudienceFromDb(data.audience),
      active: Boolean(data.active),
      publishedAt: String(data.published_at).slice(0, 10),
    };
  }

  async getPlatformAggregateStats(): Promise<PlatformOperationalStats> {
    const { data, error } = await this.client.rpc('rpc_master_operational_overview');
    if (error) {
      if (isMasterPrivilegeError(error)) {
        return {
          totalUsers: 0,
          activeUsers: 0,
          suspendedUsers: 0,
          newSignups30d: 0,
          totalCompanies: 0,
          activeCompanies: 0,
          activeAnnouncements: 0,
        };
      }
      throw new Error(error.message);
    }
    if (!data) {
      return {
        totalUsers: 0,
        activeUsers: 0,
        suspendedUsers: 0,
        newSignups30d: 0,
        totalCompanies: 0,
        activeCompanies: 0,
        activeAnnouncements: 0,
      };
    }
    return {
      totalUsers: Number(data.totalUsers ?? 0),
      activeUsers: Number(data.activeUsers ?? 0),
      suspendedUsers: Number(data.suspendedUsers ?? 0),
      newSignups30d: Number(data.newSignups30d ?? 0),
      totalCompanies: Number(data.totalCompanies ?? 0),
      activeCompanies: Number(data.activeCompanies ?? 0),
      activeAnnouncements: Number(data.activeAnnouncements ?? 0),
    };
  }

  async getPlatformSupportSettings(): Promise<PlatformSupportSettings> {
    const { data, error } = await this.client
      .from('platform_settings')
      .select('*')
      .eq('id', true)
      .maybeSingle();

    if (error) {
      // Fallback seguro durante janela de transição antes de a migração 002 ser aplicada
      if (error.code === '42P01' || error.code === 'PGRST205') {
        return { ...DEFAULT_PLATFORM_SUPPORT_SETTINGS };
      }
      throw new Error(error.message);
    }

    return mapPlatformSupportRow(data);
  }

  async updatePlatformSupportSettings(
    settings: Omit<PlatformSupportSettings, 'updatedAt'>
  ): Promise<PlatformSupportSettings> {
    const { data, error } = await this.client.rpc('rpc_master_update_platform_support_settings', {
      p_support_channel_label: settings.supportChannelLabel.trim(),
      p_support_email: settings.supportEmail.trim().toLowerCase(),
      p_support_whatsapp: settings.supportWhatsapp.trim(),
      p_support_url: settings.supportUrl.trim(),
      p_support_hours: settings.supportHours.trim(),
    });
    if (error) {
      if (error.code === 'PGRST202') {
        throw new Error(
          'A atualização dos canais institucionais de suporte requer a migração 002 aplicada no banco de dados.'
        );
      }
      throw new Error(error.message);
    }
    return mapPlatformSupportRow(data);
  }

  async resetDemoData(): Promise<void> {
    // Não aplicável ao banco de produção Supabase
  }
}

export type UserRole = 'client' | 'master';

export type SessionMode = 'unauthenticated' | 'onboarding' | 'client' | 'master';

export type AuthProvider = 'demo' | 'email_demo' | 'google_demo' | 'google_supabase';

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  role: UserRole;
  provider: AuthProvider;
  isDemoSession: boolean;
  createdAt: string;
}

export type MeiActivityType = 'comercio' | 'servicos' | 'comercio_servicos';

export interface FiscalParameters {
  /**
   * Parâmetro versionado por ano de referência.
   * NÃO representa limite oficial de 2027 sem validação oficial explícita.
   */
  annualRevenueLimitReference: number;
  alertThresholdPercent: number;
  dasDueDay: number;
  estimatedMonthlyDasReference: number;
  referenceYear: number;
  officialSource?: string;
  isOfficiallyValidated?: boolean;
  proportionalStartMonth?: number; // 1..12 quando empresa aberta no decorrer do exercício
  lastUpdatedAt: string;
  note: string;
}

export interface OpeningBalanceAuditEntry {
  id: string;
  previousBalance: number;
  newBalance: number;
  referenceDate: string;
  reason: string;
  changedAt: string;
}

export interface CompanyPreferences {
  defaultPeriod: PeriodPresetId;
  welcomeNoticeDismissed: boolean;
}

export interface PlatformSupportSettings {
  supportChannelLabel: string;
  supportEmail: string;
  supportWhatsapp: string;
  supportUrl: string;
  supportHours: string;
  updatedAt: string;
}

export const DEFAULT_PLATFORM_SUPPORT_SETTINGS: PlatformSupportSettings = {
  supportChannelLabel: 'Suporte NEO MEI',
  supportEmail: 'neomeioficial@gmail.com',
  supportWhatsapp: '',
  supportUrl: '',
  supportHours: '',
  updatedAt: '',
};

export interface Company {
  id: string;
  ownerUserId: string;
  ownerName?: string;
  legalName: string;
  tradeName: string;
  cnpj: string;
  businessSegment?: string;
  activityType: MeiActivityType;
  cnaeDescription: string;
  city: string;
  state: string;
  email: string;
  phone: string;
  openingBalance: number;
  openingBalanceDate?: string; // YYYY-MM-DD (nunca contabilizado como receita/faturamento)
  openingBalanceHistory?: OpeningBalanceAuditEntry[];
  primaryColor?: string;
  additionalInfo?: string;
  customRevenueCategories?: string[];
  customExpenseCategories?: string[];
  customPaymentMethods?: string[];
  preferences?: CompanyPreferences;
  status: 'ativa' | 'em_implantacao' | 'inativa';
  onboardingCompleted: boolean;
  fiscalParameters: FiscalParameters;
  fiscalParametersByYear?: Record<number, FiscalParameters>;
  createdAt: string;
  isDemoData: boolean;
}

export type TransactionType = 'receita' | 'despesa';
export type TransactionStatus = 'pago' | 'parcial' | 'pendente' | 'atrasado' | 'cancelado';
export type PaymentMethod = string;

export interface TransactionSettlement {
  id: string;
  amount: number; // sempre positivo; quando isReversal === true, abate do total liquidado
  date: string; // YYYY-MM-DD (data efetiva no caixa)
  paymentMethod: PaymentMethod;
  notes?: string;
  isReversal?: boolean;
  reversedSettlementId?: string;
  reason?: string;
  createdAt: string;
}

export interface TransactionRecurrenceMeta {
  frequency: 'mensal' | 'trimestral' | 'anual';
  recurrenceKey: string; // chave determinística anti-duplicidade
  occurrenceIndex: number;
  totalOccurrences: number;
}

export interface FinancialTransaction {
  id: string;
  companyId: string;
  type: TransactionType;
  description: string;
  category: string;
  supplierName?: string;
  catalogItemId?: string;
  catalogItemName?: string;
  quantity?: number;
  unitPrice?: number;
  discount?: number;
  amount: number; // valor líquido total (precisão 2 casas)
  date: string; // YYYY-MM-DD (competência)
  dueDate: string; // YYYY-MM-DD (vencimento)
  settlementDate?: string; // YYYY-MM-DD (última liquidação efetiva no caixa)
  settlements?: TransactionSettlement[];
  recurrence?: TransactionRecurrenceMeta;
  status: TransactionStatus;
  paymentMethod: PaymentMethod;
  customerId?: string;
  customerName?: string;
  activityBucket?: 'comercio' | 'servicos';
  isInternalTransfer?: boolean;
  cancelledAt?: string;
  cancellationReason?: string;
  notes?: string;
  isDemoData: boolean;
}

export type PeriodPresetId =
  | 'current_month'
  | 'previous_month'
  | 'last_3_months'
  | 'last_6_months'
  | 'current_year';

export interface PeriodRange {
  id: PeriodPresetId;
  label: string;
  shortLabel: string;
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  referenceYear: number;
}

export interface Customer {
  id: string;
  companyId: string;
  name: string;
  documentType: 'CPF' | 'CNPJ';
  documentNumber: string;
  email: string;
  phone: string;
  address?: string;
  city: string;
  status: 'ativo' | 'inativo';
  totalBilled: number;
  createdAt: string;
  notes?: string;
  isDemoData: boolean;
}

export type CatalogItemType = 'produto' | 'servico';

export interface CatalogItem {
  id: string;
  companyId: string;
  type: CatalogItemType;
  sku: string;
  name: string;
  category: string;
  unit: string;
  unitCost: number;
  salePrice: number;
  trackStock?: boolean;
  stockQuantity?: number;
  minStock?: number;
  active: boolean;
  description?: string;
  isDemoData: boolean;
}

export interface PricingSimulation {
  id: string;
  companyId: string;
  name: string;
  catalogItemId?: string;
  unitCost: number;
  additionalCosts: number;
  proportionalExpensesPercent: number;
  salesFeesPercent: number;
  commissionPercent: number;
  desiredProfitMarginPercent: number;
  suggestedPrice: number;
  estimatedUnitProfit: number;
  markupPercent: number;
  createdAt: string;
}

export interface FiscalObligation {
  id: string;
  companyId: string;
  title: string;
  competence: string; // e.g., "12/2026"
  year?: number;
  dueDate: string; // YYYY-MM-DD
  estimatedAmount: number;
  paidAt?: string;
  status: 'pago' | 'pendente' | 'atrasado';
  category: 'DAS' | 'DASN' | 'Relatorio';
  notes?: string;
  isDemoData: boolean;
}

export interface IrpfYearRecord {
  year: number;
  ownerWithdrawals: number;
  profitDistributions: number;
  hasFormalAccounting: boolean;
  questionnaireAnswers: Record<string, boolean>;
  documentChecklist: Record<string, boolean>;
  dasnChecklist: Record<string, boolean>;
  notes: string;
  updatedAt: string;
}

export interface CompanyWorkspaceData {
  company: Company;
  transactions: FinancialTransaction[];
  customers: Customer[];
  catalog: CatalogItem[];
  obligations: FiscalObligation[];
  pricingSimulations: PricingSimulation[];
  irpfRecords: Record<number, IrpfYearRecord>;
}

export type ClientModuleId =
  | 'dashboard'
  | 'receitas'
  | 'despesas'
  | 'fluxo-caixa'
  | 'contas-receber'
  | 'contas-pagar'
  | 'clientes'
  | 'produtos-servicos'
  | 'precificacao'
  | 'faturamento-anual'
  | 'fiscal-tributario'
  | 'relatorios'
  | 'configuracoes'
  | 'ajuda';

export type MasterSectionId =
  | 'overview'
  | 'users'
  | 'companies'
  | 'announcements'
  | 'fiscal-defaults'
  | 'architecture';

export interface MasterPlatformUser {
  id: string;
  name: string;
  email: string;
  accessStatus: 'ativo' | 'suspenso' | 'convidado';
  companiesCount: number;
  createdAt: string;
  lastActiveAt: string;
}

export interface MasterAnnouncement {
  id: string;
  title: string;
  message: string;
  audience: 'todos' | 'novos_usuarios' | 'ativos';
  active: boolean;
  publishedAt: string;
}

export interface GlobalFiscalReferenceDefaults {
  annualRevenueLimitReference: number;
  alertThresholdPercent: number;
  defaultDasDueDay: number;
  estimatedDasComercio: number;
  estimatedDasServicos: number;
  estimatedDasMisto: number;
  disclaimer: string;
  updatedAt: string;
}

export interface AppToast {
  id: string;
  title: string;
  description?: string;
  tone: 'success' | 'info' | 'warning' | 'error';
}

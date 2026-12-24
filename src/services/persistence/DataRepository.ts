import {
  CatalogItem,
  Company,
  CompanyWorkspaceData,
  Customer,
  FinancialTransaction,
  FiscalObligation,
  FiscalParameters,
  GlobalFiscalReferenceDefaults,
  IrpfYearRecord,
  MasterAnnouncement,
  MasterPlatformUser,
  PaymentMethod,
  PlatformSupportSettings,
  PricingSimulation,
} from '../../types/domain';

export interface SettlementInput {
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  notes?: string;
}

export interface PlatformOperationalStats {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  newSignups30d: number;
  totalCompanies: number;
  activeCompanies: number;
  activeAnnouncements: number;
}

export interface AccountAccessStatus {
  accessStatus: 'ativo' | 'suspenso' | 'convidado';
  isMaster: boolean;
}

export interface IdempotencyStatusResult {
  found: boolean;
  status: 'completed' | 'not_found' | 'unknown';
  response?: unknown;
  createdAt?: string;
}

export interface ReverseSettlementOptions {
  reversalDate?: string;
  idempotencyKey?: string;
}

/**
 * Contrato da camada de persistência do NEO MEI (NeoDigital).
 *
 * Toda operação de negócio recebe `companyId` para isolamento multi-tenant
 * via Row Level Security (RLS) no Supabase PostgreSQL.
 * Operações financeiras críticas, onboarding, saldo inicial e ações MASTER
 * trafegam por RPCs transacionais com idempotência verificada por hash.
 */
export interface DataRepository {
  readonly providerName: 'demo-local-storage' | 'supabase-postgres';

  // Conta e autorização viva no banco
  getAccountStatus(): Promise<AccountAccessStatus>;

  // Reconciliação segura de operações idempotentes pendentes (QA 2.0.3 / DEFECT-07)
  checkIdempotencyStatus?(
    operation: string,
    idempotencyKey: string
  ): Promise<IdempotencyStatusResult>;

  // Empresas (multi-tenant sem limite artificial)
  listCompanies(): Promise<Company[]>;
  getCompanyWorkspace(companyId: string): Promise<CompanyWorkspaceData | null>;
  createCompany(company: Omit<Company, 'id' | 'createdAt'>, idempotencyKey?: string): Promise<Company>;
  updateCompany(companyId: string, patch: Partial<Company>): Promise<Company>;
  updateCompanyStatusFromMaster(
    companyId: string,
    status: Company['status'],
    reason?: string
  ): Promise<void>;
  updateOpeningBalance(
    companyId: string,
    newBalance: number,
    referenceDate: string,
    reason: string,
    idempotencyKey?: string
  ): Promise<Company>;
  deleteCompany(companyId: string, reason?: string): Promise<void>;
  updateFiscalParameters(companyId: string, params: FiscalParameters): Promise<Company>;
  updateFiscalParametersForYear(
    companyId: string,
    year: number,
    params: FiscalParameters
  ): Promise<Company>;

  // Financeiro (escopado por companyId — via RPCs transacionais no Supabase)
  addTransaction(
    companyId: string,
    tx: Omit<FinancialTransaction, 'id' | 'companyId'>,
    idempotencyKey?: string
  ): Promise<FinancialTransaction>;
  addTransactionsBatch(
    companyId: string,
    txs: Omit<FinancialTransaction, 'id' | 'companyId'>[],
    idempotencyKey?: string
  ): Promise<FinancialTransaction[]>;
  updateTransaction(
    companyId: string,
    txId: string,
    patch: Partial<FinancialTransaction>,
    idempotencyKey?: string
  ): Promise<FinancialTransaction>;
  recordTransactionSettlement(
    companyId: string,
    txId: string,
    input: SettlementInput,
    idempotencyKey?: string
  ): Promise<FinancialTransaction>;
  reverseTransactionSettlement(
    companyId: string,
    txId: string,
    settlementId: string,
    reason: string,
    reversalDateOrOptions?: string | ReverseSettlementOptions,
    idempotencyKey?: string
  ): Promise<FinancialTransaction>;
  cancelTransaction(
    companyId: string,
    txId: string,
    reason: string,
    idempotencyKey?: string
  ): Promise<FinancialTransaction>;
  deleteTransaction(companyId: string, txId: string, idempotencyKey?: string): Promise<void>;

  // Clientes (escopado por companyId)
  addCustomer(
    companyId: string,
    customer: Omit<Customer, 'id' | 'companyId' | 'createdAt'>
  ): Promise<Customer>;
  updateCustomer(companyId: string, customerId: string, patch: Partial<Customer>): Promise<Customer>;
  deleteCustomer(companyId: string, customerId: string): Promise<void>;

  // Produtos e Serviços (escopado por companyId)
  addCatalogItem(companyId: string, item: Omit<CatalogItem, 'id' | 'companyId'>): Promise<CatalogItem>;
  updateCatalogItem(companyId: string, itemId: string, patch: Partial<CatalogItem>): Promise<CatalogItem>;
  deleteCatalogItem(companyId: string, itemId: string): Promise<void>;

  // Simulações de Precificação (escopado por companyId)
  addPricingSimulation(
    companyId: string,
    simulation: Omit<PricingSimulation, 'id' | 'companyId' | 'createdAt'>
  ): Promise<PricingSimulation>;
  deletePricingSimulation(companyId: string, simulationId: string): Promise<void>;

  // Obrigações Fiscais e Apoio ao IRPF (escopado por companyId)
  addObligation(
    companyId: string,
    obligation: Omit<FiscalObligation, 'id' | 'companyId'>
  ): Promise<FiscalObligation>;
  updateObligation(
    companyId: string,
    obligationId: string,
    patch: Partial<FiscalObligation>
  ): Promise<FiscalObligation>;
  saveIrpfRecord(companyId: string, record: IrpfYearRecord): Promise<IrpfYearRecord>;

  // Painel MASTER — parâmetros oficiais, usuários operacionais e comunicados
  getGlobalFiscalDefaults(): Promise<GlobalFiscalReferenceDefaults>;
  updateGlobalFiscalDefaults(
    defaults: GlobalFiscalReferenceDefaults
  ): Promise<GlobalFiscalReferenceDefaults>;
  getPlatformSupportSettings(): Promise<PlatformSupportSettings>;
  updatePlatformSupportSettings(
    settings: Omit<PlatformSupportSettings, 'updatedAt'>
  ): Promise<PlatformSupportSettings>;
  listMasterUsers(): Promise<MasterPlatformUser[]>;
  updateMasterUserStatus(
    userId: string,
    accessStatus: MasterPlatformUser['accessStatus']
  ): Promise<MasterPlatformUser>;
  listMasterAnnouncements(): Promise<MasterAnnouncement[]>;
  createMasterAnnouncement(
    announcement: Omit<MasterAnnouncement, 'id' | 'publishedAt'>
  ): Promise<MasterAnnouncement>;
  toggleMasterAnnouncement(id: string, active: boolean): Promise<MasterAnnouncement>;

  // Resumo operacional agregado MASTER (sem dados financeiros dos clientes)
  getPlatformAggregateStats(): Promise<PlatformOperationalStats>;

  // Utilitário do modo demonstrativo
  resetDemoData(): Promise<void>;
}

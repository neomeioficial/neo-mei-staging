import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DEFAULT_GLOBAL_FISCAL_REFERENCES } from '../data/demoSeed';
import {
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_PRIMARY_HOVER,
  resolveSystemColor,
} from '../config/onboardingOptions';
import {
  buildRecurringExpenseDrafts,
  getTransactionRemainingAmount,
  resolvePeriodRange,
} from '../services/financial/financialCalculationService';
import { consumeStockAdjustedAtomically } from '../services/financial/atomicStockTracker';
import {
  cleanOAuthParamsFromUrl,
  extractAuthCallbackErrorFromUrl,
  formatSupabaseError,
  getDataRepository,
  getSupabaseClient,
  getSupabaseConfigError,
  getSupabaseConfigState,
} from '../services/persistence';
import {
  DataRepository,
  PlatformOperationalStats,
  ReverseSettlementOptions,
} from '../services/persistence/DataRepository';
import { ReconcileOutcome } from '../services/financial/idempotencyController';
import {
  readWithLegacyMigration,
  removeStorageValue,
  STORAGE_KEYS,
  writeStorageValue,
} from '../services/persistence/storageMigration';
import {
  AppToast,
  AuthProvider,
  CatalogItem,
  ClientModuleId,
  Company,
  CompanyPreferences,
  CompanyWorkspaceData,
  Customer,
  DEFAULT_PLATFORM_SUPPORT_SETTINGS,
  DemoUser,
  FinancialTransaction,
  FiscalObligation,
  FiscalParameters,
  GlobalFiscalReferenceDefaults,
  IrpfYearRecord,
  MasterAnnouncement,
  MasterPlatformUser,
  MasterSectionId,
  PaymentMethod,
  PeriodPresetId,
  PeriodRange,
  PlatformSupportSettings,
  PricingSimulation,
  SessionMode,
} from '../types/domain';
import { roundMoney } from '../domain/money';

interface SettlementInput {
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  notes?: string;
}

export type AuthBootStatus = 'initializing' | 'ready' | 'error';

interface AppContextValue {
  sessionMode: SessionMode;
  authBootStatus: AuthBootStatus;
  connectionError: string | null;
  supabaseConfigError: string | null;
  currentUser: DemoUser | null;
  activeClientModule: ClientModuleId;
  activeMasterSection: MasterSectionId;
  companies: Company[];
  userCompanies: Company[];
  demoCompanies: Company[];
  activeCompanyId: string | null;
  workspace: CompanyWorkspaceData | null;
  isViewingDemoSandbox: boolean;
  globalFiscalDefaults: GlobalFiscalReferenceDefaults;
  platformSupportSettings: PlatformSupportSettings;
  masterUsers: MasterPlatformUser[];
  masterAnnouncements: MasterAnnouncement[];
  platformStats: PlatformOperationalStats | null;
  isLoadingWorkspace: boolean;
  hasCompletedOnboarding: boolean;
  selectedPeriod: PeriodPresetId;
  periodRange: PeriodRange;
  hideFinancialValues: boolean;
  isSupabaseMode: boolean;
  toasts: AppToast[];

  // Preferências globais de visualização
  setSelectedPeriod: (preset: PeriodPresetId) => void;
  toggleHideFinancialValues: () => void;

  // Navegação, Autenticação e Sessão
  retryConnection: () => Promise<void>;
  loginWithGoogleDemo: () => Promise<void>;
  enterClientDemo: (options?: {
    name?: string;
    email?: string;
    provider?: AuthProvider;
    startOnboarding?: boolean;
    targetCompanyId?: string;
  }) => Promise<void>;
  enterExplicitDemoSandbox: () => Promise<void>;
  returnToUserWorkspace: () => Promise<void>;
  returnToClientWorkspace: () => Promise<void>;
  enterMasterConsole: () => Promise<void>;
  enterMasterDemo: (email?: string) => Promise<void>;
  logoutDemo: () => void;
  setActiveClientModule: (moduleId: ClientModuleId) => void;
  setActiveMasterSection: (sectionId: MasterSectionId) => void;
  selectCompany: (companyId: string) => Promise<void>;
  startCompanyOnboarding: () => void;
  completeCompanyOnboarding: (
    companyInput: Omit<Company, 'id' | 'createdAt'>,
    idempotencyKey?: string
  ) => Promise<void>;

  // Operações Financeiras
  addTransaction: (
    tx: Omit<FinancialTransaction, 'id' | 'companyId'>,
    idempotencyKey?: string
  ) => Promise<void>;
  createRecurringExpenses: (
    baseTx: Omit<FinancialTransaction, 'id' | 'companyId'>,
    frequency: 'mensal' | 'trimestral' | 'anual',
    occurrences: number,
    idempotencyKey?: string
  ) => Promise<number>;
  updateTransaction: (
    txId: string,
    patch: Partial<FinancialTransaction>,
    idempotencyKey?: string
  ) => Promise<void>;
  reconcileIdempotentOperation: (
    operation: string,
    idempotencyKey: string
  ) => Promise<ReconcileOutcome<void>>;
  settleTransaction: (
    txId: string,
    settlementDateOrOptions?: string | { settlementDate?: string; idempotencyKey?: string },
    idempotencyKey?: string
  ) => Promise<boolean>;
  recordTransactionSettlement: (
    txId: string,
    input: SettlementInput,
    idempotencyKey?: string
  ) => Promise<boolean>;
  reverseTransactionSettlement: (
    txId: string,
    settlementId: string,
    reason: string,
    reversalDateOrOptions?: string | ReverseSettlementOptions,
    idempotencyKey?: string
  ) => Promise<boolean>;
  cancelTransaction: (
    txId: string,
    reasonOrOptions?: string | { reason?: string; idempotencyKey?: string },
    idempotencyKey?: string
  ) => Promise<void>;
  deleteTransaction: (txId: string, idempotencyKey?: string) => Promise<void>;

  // Operações Comerciais e Precificação
  addCustomer: (customer: Omit<Customer, 'id' | 'companyId' | 'createdAt'>) => Promise<void>;
  updateCustomer: (customerId: string, patch: Partial<Customer>) => Promise<void>;
  deleteCustomer: (customerId: string) => Promise<void>;
  addCatalogItem: (item: Omit<CatalogItem, 'id' | 'companyId'>) => Promise<void>;
  updateCatalogItem: (itemId: string, patch: Partial<CatalogItem>) => Promise<void>;
  deleteCatalogItem: (itemId: string) => Promise<void>;
  savePricingSimulation: (
    simulation: Omit<PricingSimulation, 'id' | 'companyId' | 'createdAt'>
  ) => Promise<void>;
  deletePricingSimulation: (simulationId: string) => Promise<void>;
  applySimulationToCatalogItem: (itemId: string, newSalePrice: number, newUnitCost?: number) => Promise<void>;

  // Operações Fiscais, IRPF e Configurações
  updateCompanyInfo: (patch: Partial<Company>) => Promise<void>;
  updateCompanyPreferences: (patch: Partial<CompanyPreferences>) => Promise<void>;
  dismissWelcomeNotice: () => Promise<void>;
  updateOpeningBalance: (
    newBalance: number,
    referenceDate: string,
    reason: string,
    idempotencyKey?: string
  ) => Promise<void>;
  updateFiscalParameters: (params: FiscalParameters) => Promise<void>;
  updateFiscalParametersForYear: (year: number, params: FiscalParameters) => Promise<void>;
  addObligation: (obligation: Omit<FiscalObligation, 'id' | 'companyId'>) => Promise<void>;
  updateObligation: (obligationId: string, patch: Partial<FiscalObligation>) => Promise<void>;
  saveIrpfRecord: (record: IrpfYearRecord) => Promise<void>;

  // Operações MASTER (exclusivamente operacionais — sem finanças dos clientes)
  createCompanyFromMaster: (companyInput: Omit<Company, 'id' | 'createdAt'>) => Promise<void>;
  updateCompanyStatusFromMaster: (companyId: string, status: Company['status']) => Promise<void>;
  updateGlobalFiscalDefaults: (defaults: GlobalFiscalReferenceDefaults) => Promise<void>;
  updatePlatformSupportSettings: (
    settings: Omit<PlatformSupportSettings, 'updatedAt'>
  ) => Promise<void>;
  updateMasterUserStatus: (
    userId: string,
    status: MasterPlatformUser['accessStatus']
  ) => Promise<void>;
  createMasterAnnouncement: (
    announcement: Omit<MasterAnnouncement, 'id' | 'publishedAt'>
  ) => Promise<void>;
  toggleMasterAnnouncement: (id: string, active: boolean) => Promise<void>;

  // Utilitários
  resetDemoEnvironment: () => Promise<void>;
  notify: (title: string, tone?: AppToast['tone'], description?: string) => void;
  dismissToast: (id: string) => void;
}

const ONBOARDING_COMPLETED_KEY = STORAGE_KEYS.ONBOARDING_COMPLETED;
const HIDE_VALUES_KEY = STORAGE_KEYS.HIDE_FINANCIAL_VALUES;

const DEFAULT_COMPANY_PREFERENCES: CompanyPreferences = {
  defaultPeriod: 'current_month',
  welcomeNoticeDismissed: false,
};

function readStorageFlag(key: string): boolean {
  return readWithLegacyMigration(key) === 'true';
}

function writeStorageFlag(key: string, value: boolean): void {
  if (value) {
    writeStorageValue(key, 'true');
  } else {
    removeStorageValue(key);
  }
}

const AppContext = createContext<AppContextValue | null>(null);

const ACTIVE_COMPANY_KEY = STORAGE_KEYS.ACTIVE_COMPANY_ID;

interface SupabaseAuthUserShape {
  id: string;
  email?: string;
  created_at?: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
}

function buildUserFromSupabaseAuth(authUser: SupabaseAuthUserShape, isMaster: boolean): DemoUser {
  const meta = authUser.user_metadata ?? {};
  return {
    id: authUser.id,
    name:
      (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
      (typeof meta.name === 'string' && meta.name.trim()) ||
      authUser.email?.split('@')[0] ||
      'Usuário NEO MEI',
    email: authUser.email ?? '',
    avatarUrl:
      (typeof meta.avatar_url === 'string' && meta.avatar_url) ||
      (typeof meta.picture === 'string' && meta.picture) ||
      undefined,
    role: isMaster ? 'master' : 'client',
    provider: 'google_supabase',
    isDemoSession: false,
    createdAt: authUser.created_at ?? new Date().toISOString(),
  };
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const supabaseConfigState = getSupabaseConfigState();
  const supabaseConfigError = getSupabaseConfigError();
  const isSupabaseMode = supabaseConfigState === 'configured';

  const repo = useMemo<DataRepository | null>(() => {
    if (supabaseConfigState === 'invalid') return null;
    return getDataRepository();
  }, [supabaseConfigState]);

  const [sessionMode, setSessionMode] = useState<SessionMode>('unauthenticated');
  const [authBootStatus, setAuthBootStatus] = useState<AuthBootStatus>(() => {
    if (supabaseConfigState === 'invalid') return 'error';
    return supabaseConfigState === 'configured' ? 'initializing' : 'ready';
  });
  const [connectionError, setConnectionError] = useState<string | null>(() => supabaseConfigError);

  const [currentUser, setCurrentUser] = useState<DemoUser | null>(null);
  const [activeClientModule, setActiveClientModule] = useState<ClientModuleId>('dashboard');
  const [activeMasterSection, setActiveMasterSection] = useState<MasterSectionId>('overview');

  const [companies, setCompanies] = useState<Company[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<CompanyWorkspaceData | null>(null);
  const [globalFiscalDefaults, setGlobalFiscalDefaults] = useState<GlobalFiscalReferenceDefaults>(
    DEFAULT_GLOBAL_FISCAL_REFERENCES
  );
  const [platformSupportSettings, setPlatformSupportSettings] = useState<PlatformSupportSettings>(
    DEFAULT_PLATFORM_SUPPORT_SETTINGS
  );
  const [masterUsers, setMasterUsers] = useState<MasterPlatformUser[]>([]);
  const [masterAnnouncements, setMasterAnnouncements] = useState<MasterAnnouncement[]>([]);
  const [platformStats, setPlatformStats] = useState<PlatformOperationalStats | null>(null);

  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState<boolean>(false);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState<boolean>(() =>
    isSupabaseMode ? false : readStorageFlag(ONBOARDING_COMPLETED_KEY)
  );
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodPresetId>('current_month');
  const [hideFinancialValues, setHideFinancialValues] = useState<boolean>(() =>
    readStorageFlag(HIDE_VALUES_KEY)
  );
  const [toasts, setToasts] = useState<AppToast[]>([]);

  const hydratedUserIdRef = useRef<string | null>(null);
  const sessionModeRef = useRef<SessionMode>(sessionMode);
  sessionModeRef.current = sessionMode;
  const currentUserRoleRef = useRef<DemoUser['role'] | null>(currentUser?.role ?? null);
  currentUserRoleRef.current = currentUser?.role ?? null;

  const userCompanies = useMemo(() => companies.filter((c) => !c.isDemoData), [companies]);
  const demoCompanies = useMemo(() => companies.filter((c) => c.isDemoData), [companies]);
  const isViewingDemoSandbox = !isSupabaseMode && workspace?.company.isDemoData === true;

  const periodRange = useMemo(
    () => resolvePeriodRange(selectedPeriod, new Date().toISOString().slice(0, 10)),
    [selectedPeriod]
  );

  // Sincroniza a cor principal do sistema conforme a empresa ativa
  useEffect(() => {
    const root = document.documentElement;
    if (sessionMode === 'client' && workspace?.company.primaryColor) {
      const resolved = resolveSystemColor(workspace.company.primaryColor);
      root.style.setProperty('--color-brand-primary', resolved.hex);
      root.style.setProperty('--color-brand-hover', resolved.hoverHex);
    } else if (sessionMode !== 'onboarding') {
      root.style.setProperty('--color-brand-primary', DEFAULT_PRIMARY_COLOR);
      root.style.setProperty('--color-brand-hover', DEFAULT_PRIMARY_HOVER);
    }
  }, [sessionMode, workspace?.company.primaryColor]);

  const toggleHideFinancialValues = useCallback(() => {
    setHideFinancialValues((prev) => {
      const next = !prev;
      writeStorageFlag(HIDE_VALUES_KEY, next);
      return next;
    });
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (title: string, tone: AppToast['tone'] = 'info', description?: string) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { id, title, description, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4600);
    },
    []
  );

  const requireRepo = useCallback((): DataRepository => {
    if (!repo) {
      throw new Error(
        supabaseConfigError ??
          'Configuração do Supabase inválida. Verifique VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.'
      );
    }
    return repo;
  }, [repo, supabaseConfigError]);

  const refreshCompaniesAndWorkspace = useCallback(
    async (preferredCompanyId?: string | null, options?: { isMaster?: boolean }) => {
      if (!repo) return;
      setIsLoadingWorkspace(true);
      try {
        const shouldLoadMasterData =
          !isSupabaseMode || Boolean(options?.isMaster ?? currentUserRoleRef.current === 'master');

        const [allCompanies, defaults, supportSettings, mAnnouncements, mUsers, stats] =
          await Promise.all([
            repo.listCompanies(),
            repo.getGlobalFiscalDefaults(),
            repo.getPlatformSupportSettings(),
            repo.listMasterAnnouncements(),
            shouldLoadMasterData ? repo.listMasterUsers() : Promise.resolve([]),
            shouldLoadMasterData ? repo.getPlatformAggregateStats() : Promise.resolve(null),
          ]);

        setCompanies(allCompanies);
        setGlobalFiscalDefaults(defaults);
        setPlatformSupportSettings(supportSettings);
        setMasterAnnouncements(mAnnouncements);
        setMasterUsers(mUsers);
        setPlatformStats(stats);

        const ownCompanies = allCompanies.filter((c) => !c.isDemoData);
        const savedCompanyId = readWithLegacyMigration(ACTIVE_COMPANY_KEY);
        const targetId =
          preferredCompanyId && allCompanies.some((c) => c.id === preferredCompanyId)
            ? preferredCompanyId
            : savedCompanyId && allCompanies.some((c) => c.id === savedCompanyId)
              ? savedCompanyId
              : ownCompanies[0]?.id ?? allCompanies[0]?.id ?? null;

        setActiveCompanyId(targetId);

        if (targetId) {
          writeStorageValue(ACTIVE_COMPANY_KEY, targetId);
          const ws = await repo.getCompanyWorkspace(targetId);
          setWorkspace(ws);
        } else {
          setWorkspace(null);
        }
      } finally {
        setIsLoadingWorkspace(false);
      }
    },
    [isSupabaseMode, repo]
  );

  const hydrateSupabaseUser = useCallback(
    async (authUser: SupabaseAuthUserShape, isMounted: () => boolean = () => true) => {
      const supabase = getSupabaseClient();
      if (!supabase || !repo) return;

      setConnectionError(null);
      try {
        // Verifica status vivo da conta e papel MASTER diretamente no banco (nunca confia em claims obsoletos)
        const accountStatus = await repo.getAccountStatus();
        if (!isMounted()) return;

        if (accountStatus.accessStatus === 'suspenso') {
          await supabase.auth.signOut();
          if (!isMounted()) return;
          hydratedUserIdRef.current = null;
          setCurrentUser(null);
          setCompanies([]);
          setWorkspace(null);
          setActiveCompanyId(null);
          setSessionMode('unauthenticated');
          setAuthBootStatus('ready');
          const suspendedMsg =
            'Sua conta está temporariamente suspensa. Para suporte ou exportação autorizada dos seus dados, contate neomeioficial@gmail.com.';
          setConnectionError(suspendedMsg);
          notify('Acesso suspenso', 'error', suspendedMsg);
          return;
        }

        const user = buildUserFromSupabaseAuth(authUser, accountStatus.isMaster);
        setCurrentUser(user);
        cleanOAuthParamsFromUrl();

        let pendingMasterIntent = false;
        try {
          if (typeof window !== 'undefined' && window.sessionStorage) {
            pendingMasterIntent =
              window.sessionStorage.getItem('neo_mei_post_auth_route') === 'master';
            if (pendingMasterIntent) {
              window.sessionStorage.removeItem('neo_mei_post_auth_route');
            }
          }
        } catch {
          pendingMasterIntent = false;
        }

        const wantsMasterRoute = window.location.hash === '#/master' || pendingMasterIntent;
        if (wantsMasterRoute) {
          if (accountStatus.isMaster) {
            if (window.location.hash !== '#/master') {
              window.history.replaceState(
                null,
                '',
                `${window.location.pathname}${window.location.search}#/master`
              );
            }
            await refreshCompaniesAndWorkspace(null, { isMaster: true });
            if (!isMounted()) return;
            hydratedUserIdRef.current = authUser.id;
            setActiveMasterSection('overview');
            setSessionMode('master');
            setAuthBootStatus('ready');
            return;
          }

          window.history.replaceState(null, '', window.location.pathname + window.location.search);
          notify(
            'Acesso restrito ao NEO MEI MASTER',
            'warning',
            'Sua conta não possui permissão MASTER ativa no banco de dados.'
          );
        }

        const [allCompanies, defaults] = await Promise.all([
          repo.listCompanies(),
          repo.getGlobalFiscalDefaults(),
        ]);
        if (!isMounted()) return;

        setCompanies(allCompanies);
        setGlobalFiscalDefaults(defaults);

        const completed = allCompanies.filter((c) => c.onboardingCompleted);

        if (completed.length === 0) {
          setActiveCompanyId(null);
          setWorkspace(null);
          setHasCompletedOnboarding(false);
          hydratedUserIdRef.current = authUser.id;
          setSessionMode('onboarding');
          setAuthBootStatus('ready');
          return;
        }

        const savedCompanyId = readWithLegacyMigration(ACTIVE_COMPANY_KEY);
        const preferredCompany =
          completed.find((c) => c.id === savedCompanyId) ?? completed[0];

        setHasCompletedOnboarding(true);
        await refreshCompaniesAndWorkspace(preferredCompany.id, {
          isMaster: accountStatus.isMaster,
        });
        if (!isMounted()) return;

        if (preferredCompany.preferences?.defaultPeriod) {
          setSelectedPeriod(preferredCompany.preferences.defaultPeriod);
        }
        hydratedUserIdRef.current = authUser.id;
        setActiveClientModule('dashboard');
        setSessionMode('client');
        setAuthBootStatus('ready');
      } catch (err) {
        if (!isMounted()) return;
        const friendly = formatSupabaseError(
          err,
          'Não foi possível carregar os dados da sua conta no Supabase.'
        );
        setConnectionError(friendly);
        setAuthBootStatus('error');
        notify('Falha ao conectar com o Supabase', 'error', friendly);
      }
    },
    [notify, refreshCompaniesAndWorkspace, repo]
  );

  useEffect(() => {
    if (supabaseConfigState === 'invalid') {
      setAuthBootStatus('error');
      setConnectionError(
        supabaseConfigError ??
          'Configuração do Supabase inválida. Verifique VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.'
      );
      return;
    }

    if (!isSupabaseMode) {
      setAuthBootStatus('ready');
      void refreshCompaniesAndWorkspace();
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setAuthBootStatus('error');
      setConnectionError('Não foi possível inicializar o cliente Supabase.');
      return;
    }

    let active = true;
    const isMounted = () => active;

    // Captura erros explícitos retornados pelo callback OAuth na URL
    const callbackError = extractAuthCallbackErrorFromUrl();
    if (callbackError) {
      setConnectionError(callbackError);
      cleanOAuthParamsFromUrl();
      notify('Autenticação Google não concluída', 'error', callbackError);
    }

    let initialEventHandled = false;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;

      if (event === 'INITIAL_SESSION') {
        initialEventHandled = true;
      }

      if (event === 'SIGNED_OUT') {
        hydratedUserIdRef.current = null;
        setCurrentUser(null);
        setCompanies([]);
        setWorkspace(null);
        setActiveCompanyId(null);
        setMasterUsers([]);
        setPlatformStats(null);
        setHasCompletedOnboarding(false);
        removeStorageValue(ACTIVE_COMPANY_KEY);
        setSessionMode('unauthenticated');
        setAuthBootStatus('ready');
        return;
      }

      if (!session?.user) {
        hydratedUserIdRef.current = null;
        setCurrentUser(null);
        setSessionMode('unauthenticated');
        setAuthBootStatus('ready');
        return;
      }

      // Renovação silenciosa de token: preserva a tela e o módulo ativos sem resetar navegação
      if (
        event === 'TOKEN_REFRESHED' &&
        hydratedUserIdRef.current === session.user.id &&
        sessionModeRef.current !== 'unauthenticated'
      ) {
        setCurrentUser((prev) =>
          prev
            ? buildUserFromSupabaseAuth(session.user, prev.role === 'master')
            : buildUserFromSupabaseAuth(session.user, false)
        );
        return;
      }

      // Evita hidratação duplicada caso SIGNED_IN dispare logo após INITIAL_SESSION para o mesmo usuário
      if (
        event === 'SIGNED_IN' &&
        hydratedUserIdRef.current === session.user.id &&
        sessionModeRef.current !== 'unauthenticated'
      ) {
        cleanOAuthParamsFromUrl();
        return;
      }

      setAuthBootStatus('initializing');
      void hydrateSupabaseUser(session.user, isMounted);
    });

    // Garantia adicional caso o callback INITIAL_SESSION demore ou ocorra erro de leitura da sessão
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        const friendly = formatSupabaseError(error, 'Falha ao recuperar a sessão no Supabase.');
        setConnectionError(friendly);
        setAuthBootStatus('error');
        return;
      }
      if (!initialEventHandled) {
        initialEventHandled = true;
        if (data.session?.user) {
          void hydrateSupabaseUser(data.session.user, isMounted);
        } else {
          setSessionMode('unauthenticated');
          setAuthBootStatus('ready');
        }
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [
    hydrateSupabaseUser,
    isSupabaseMode,
    notify,
    refreshCompaniesAndWorkspace,
    supabaseConfigError,
    supabaseConfigState,
  ]);

  const retryConnection = useCallback(async () => {
    if (supabaseConfigState === 'invalid') {
      setAuthBootStatus('error');
      setConnectionError(
        supabaseConfigError ??
          'Configuração do Supabase inválida. Verifique VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.'
      );
      return;
    }

    if (!isSupabaseMode) {
      setConnectionError(null);
      setAuthBootStatus('ready');
      await refreshCompaniesAndWorkspace();
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      setAuthBootStatus('error');
      setConnectionError('Não foi possível inicializar o cliente Supabase.');
      return;
    }

    setAuthBootStatus('initializing');
    setConnectionError(null);
    hydratedUserIdRef.current = null;

    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        const friendly = formatSupabaseError(error);
        setConnectionError(friendly);
        setAuthBootStatus('error');
        return;
      }
      if (data.session?.user) {
        await hydrateSupabaseUser(data.session.user);
      } else {
        setSessionMode('unauthenticated');
        setAuthBootStatus('ready');
      }
    } catch (err) {
      const friendly = formatSupabaseError(err);
      setConnectionError(friendly);
      setAuthBootStatus('error');
    }
  }, [
    hydrateSupabaseUser,
    isSupabaseMode,
    refreshCompaniesAndWorkspace,
    supabaseConfigError,
    supabaseConfigState,
  ]);

  const loginWithGoogleDemo = useCallback(async () => {
    if (supabaseConfigState === 'invalid') {
      const msg =
        supabaseConfigError ??
        'Configuração do Supabase inválida. Corrija as variáveis de ambiente antes de continuar.';
      setConnectionError(msg);
      notify('Configuração do Supabase inválida', 'error', msg);
      return;
    }

    if (isSupabaseMode) {
      const supabase = getSupabaseClient();
      if (!supabase) {
        const msg = 'Cliente Supabase indisponível. Verifique a configuração do projeto.';
        setConnectionError(msg);
        notify('Erro ao iniciar login com Google', 'error', msg);
        return;
      }

      setConnectionError(null);
      try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
          if (window.location.hash === '#/master') {
            window.sessionStorage.setItem('neo_mei_post_auth_route', 'master');
          } else {
            window.sessionStorage.removeItem('neo_mei_post_auth_route');
          }
        }
      } catch {
        // Ignora indisponibilidade de sessionStorage
      }
      const redirectTo = `${window.location.origin}${window.location.pathname}`;
      try {
        const { error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
            queryParams: {
              prompt: 'select_account',
            },
          },
        });
        if (error) {
          const friendly = formatSupabaseError(error);
          setConnectionError(friendly);
          notify('Erro ao iniciar login com Google', 'error', friendly);
        }
      } catch (err) {
        const friendly = formatSupabaseError(err);
        setConnectionError(friendly);
        notify('Erro ao iniciar login com Google', 'error', friendly);
      }
      return;
    }

    // Modo demonstrativo local (somente quando Supabase não está configurado)
    const activeRepo = requireRepo();
    const user: DemoUser = {
      id: 'demo-user-client',
      name: 'Clara Mendes',
      email: 'clara.mendes@demonstracao.mei',
      role: 'client',
      provider: 'google_demo',
      isDemoSession: true,
      createdAt: new Date().toISOString(),
    };
    setCurrentUser(user);

    const allCompanies = await activeRepo.listCompanies();
    const ownCompanies = allCompanies.filter((c) => !c.isDemoData && c.onboardingCompleted);
    const onboardingDone = readStorageFlag(ONBOARDING_COMPLETED_KEY) && ownCompanies.length > 0;

    if (!onboardingDone) {
      setSessionMode('onboarding');
      notify(
        'Configuração inicial',
        'info',
        'Primeiro acesso identificado. Cadastre os dados iniciais da sua empresa.'
      );
      return;
    }

    await refreshCompaniesAndWorkspace(ownCompanies[0].id);
    if (ownCompanies[0].preferences?.defaultPeriod) {
      setSelectedPeriod(ownCompanies[0].preferences.defaultPeriod);
    }
    setActiveClientModule('dashboard');
    setSessionMode('client');
  }, [
    isSupabaseMode,
    notify,
    refreshCompaniesAndWorkspace,
    requireRepo,
    supabaseConfigError,
    supabaseConfigState,
  ]);

  const returnToClientWorkspace = useCallback(async () => {
    if (window.location.hash === '#/master') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    if (supabaseConfigState === 'invalid') return;

    if (isSupabaseMode) {
      const activeRepo = requireRepo();
      try {
        const allCompanies = await activeRepo.listCompanies();
        const completed = allCompanies.filter((c) => c.onboardingCompleted);
        setCompanies(allCompanies);
        if (completed.length === 0) {
          setHasCompletedOnboarding(false);
          setSessionMode('onboarding');
          return;
        }
        const targetId =
          activeCompanyId && completed.some((c) => c.id === activeCompanyId)
            ? activeCompanyId
            : completed[0].id;
        setHasCompletedOnboarding(true);
        await refreshCompaniesAndWorkspace(targetId);
        setActiveClientModule('dashboard');
        setSessionMode('client');
      } catch (err) {
        notify('Erro ao carregar empresas', 'error', formatSupabaseError(err));
      }
      return;
    }

    // Modo demonstrativo local
    if (!currentUser || currentUser.role === 'master') {
      setCurrentUser({
        id: 'demo-user-client',
        name: 'Clara Mendes',
        email: 'clara.mendes@demonstracao.mei',
        role: 'client',
        provider: 'google_demo',
        isDemoSession: true,
        createdAt: new Date().toISOString(),
      });
    }
    await refreshCompaniesAndWorkspace(activeCompanyId);
    setActiveClientModule('dashboard');
    setSessionMode('client');
  }, [
    activeCompanyId,
    currentUser,
    isSupabaseMode,
    notify,
    refreshCompaniesAndWorkspace,
    requireRepo,
    supabaseConfigState,
  ]);

  const enterMasterConsole = useCallback(async () => {
    if (supabaseConfigState === 'invalid') return;

    if (isSupabaseMode) {
      const supabase = getSupabaseClient();
      const activeRepo = requireRepo();
      if (!supabase) return;

      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session?.user) {
          setSessionMode('unauthenticated');
          notify(
            'Autenticação obrigatória',
            'info',
            'Faça login com sua conta Google autorizada para acessar o NEO MEI MASTER.'
          );
          return;
        }

        const status = await activeRepo.getAccountStatus();
        if (status.accessStatus === 'suspenso') {
          await supabase.auth.signOut();
          notify('Acesso suspenso', 'error', 'Esta conta está suspensa no banco de dados.');
          return;
        }

        if (!status.isMaster) {
          if (window.location.hash === '#/master') {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
          }
          notify(
            'Acesso negado ao NEO MEI MASTER',
            'error',
            'Sua conta não possui permissão administrativa MASTER ativa no Supabase.'
          );
          return;
        }

        setCurrentUser(buildUserFromSupabaseAuth(data.session.user, true));
        await refreshCompaniesAndWorkspace(activeCompanyId, { isMaster: true });
        setActiveMasterSection('overview');
        setSessionMode('master');
      } catch (err) {
        notify('Falha ao validar acesso MASTER', 'error', formatSupabaseError(err));
      }
      return;
    }

    // Modo demonstrativo local
    const user: DemoUser = {
      id: 'demo-user-master',
      name: 'Coordenação NeoDigital',
      email: 'master@neodigital.demo',
      role: 'master',
      provider: 'demo',
      isDemoSession: true,
      createdAt: new Date().toISOString(),
    };
    setCurrentUser(user);
    await refreshCompaniesAndWorkspace(activeCompanyId);
    setActiveMasterSection('overview');
    setSessionMode('master');
    notify('Painel Administrativo MASTER aberto', 'info', 'Ambiente segregado em modo demonstrativo.');
  }, [
    activeCompanyId,
    isSupabaseMode,
    notify,
    refreshCompaniesAndWorkspace,
    requireRepo,
    supabaseConfigState,
  ]);

  const enterClientDemo: AppContextValue['enterClientDemo'] = useCallback(
    async (options) => {
      // Proteção absoluta: nunca simula usuário demonstrativo quando conectado ao Supabase
      if (isSupabaseMode || supabaseConfigState === 'invalid') {
        await returnToClientWorkspace();
        return;
      }

      const user: DemoUser = {
        id: 'demo-user-client',
        name: options?.name?.trim() || currentUser?.name || 'Clara Mendes',
        email: options?.email?.trim() || currentUser?.email || 'clara.mendes@demonstracao.mei',
        role: 'client',
        provider: options?.provider ?? 'google_demo',
        isDemoSession: true,
        createdAt: new Date().toISOString(),
      };
      setCurrentUser(user);

      if (options?.startOnboarding) {
        setSessionMode('onboarding');
        return;
      }

      await refreshCompaniesAndWorkspace(options?.targetCompanyId ?? activeCompanyId);
      setActiveClientModule('dashboard');
      setSessionMode('client');
    },
    [
      activeCompanyId,
      currentUser?.email,
      currentUser?.name,
      isSupabaseMode,
      refreshCompaniesAndWorkspace,
      returnToClientWorkspace,
      supabaseConfigState,
    ]
  );

  const enterExplicitDemoSandbox = useCallback(async () => {
    if (isSupabaseMode || supabaseConfigState === 'invalid') {
      notify(
        'Ambiente real ativo',
        'info',
        'O modo demonstrativo fica desabilitado quando o NEO MEI está conectado ao Supabase.'
      );
      return;
    }
    const activeRepo = requireRepo();
    const allCompanies = await activeRepo.listCompanies();
    const firstDemo = allCompanies.find((c) => c.isDemoData);
    if (!firstDemo) return;
    await refreshCompaniesAndWorkspace(firstDemo.id);
    setActiveClientModule('dashboard');
    setSessionMode('client');
    notify(
      'Ambiente demonstrativo aberto',
      'info',
      'Exibindo dados fictícios isolados. Seus dados próprios permanecem preservados.'
    );
  }, [isSupabaseMode, notify, refreshCompaniesAndWorkspace, requireRepo, supabaseConfigState]);

  const returnToUserWorkspace = useCallback(async () => {
    const activeRepo = requireRepo();
    const allCompanies = await activeRepo.listCompanies();
    const firstUserCompany = allCompanies.find((c) => !c.isDemoData);
    if (!firstUserCompany) {
      setSessionMode('onboarding');
      return;
    }
    await refreshCompaniesAndWorkspace(firstUserCompany.id);
    setActiveClientModule('dashboard');
    notify('Retornou à sua empresa', 'success', firstUserCompany.tradeName);
  }, [notify, refreshCompaniesAndWorkspace, requireRepo]);

  const enterMasterDemo = useCallback(
    async (email?: string) => {
      if (isSupabaseMode || supabaseConfigState === 'invalid') {
        await enterMasterConsole();
        return;
      }
      const user: DemoUser = {
        id: 'demo-user-master',
        name: 'Coordenação NeoDigital',
        email: email?.trim() || 'master@neodigital.demo',
        role: 'master',
        provider: 'demo',
        isDemoSession: true,
        createdAt: new Date().toISOString(),
      };
      setCurrentUser(user);
      await refreshCompaniesAndWorkspace(activeCompanyId);
      setActiveMasterSection('overview');
      setSessionMode('master');
      notify('Painel Administrativo MASTER aberto', 'info', 'Ambiente segregado em modo demonstrativo.');
    },
    [
      activeCompanyId,
      enterMasterConsole,
      isSupabaseMode,
      notify,
      refreshCompaniesAndWorkspace,
      supabaseConfigState,
    ]
  );

  const logoutDemo = useCallback(() => {
    if (isSupabaseMode) {
      const supabase = getSupabaseClient();
      if (supabase) {
        void supabase.auth.signOut();
      }
    }
    if (window.location.hash === '#/master') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    hydratedUserIdRef.current = null;
    removeStorageValue(ACTIVE_COMPANY_KEY);
    setConnectionError(null);
    setSessionMode('unauthenticated');
    setAuthBootStatus(supabaseConfigState === 'invalid' ? 'error' : 'ready');
    setCurrentUser(null);
    setCompanies([]);
    setWorkspace(null);
    setActiveCompanyId(null);
    setMasterUsers([]);
    setPlatformStats(null);
    setActiveClientModule('dashboard');
    setActiveMasterSection('overview');
  }, [isSupabaseMode, supabaseConfigState]);

  const selectCompany = useCallback(
    async (companyId: string) => {
      try {
        await refreshCompaniesAndWorkspace(companyId);
        notify('Empresa ativa alterada', 'success', 'Dados isolados da empresa selecionada carregados.');
      } catch (err) {
        notify('Não foi possível alternar a empresa', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace]
  );

  const startCompanyOnboarding = useCallback(() => {
    setSessionMode('onboarding');
  }, []);

  const completeCompanyOnboarding = useCallback(
    async (companyInput: Omit<Company, 'id' | 'createdAt'>, idempotencyKey?: string) => {
      const activeRepo = requireRepo();
      try {
        const created = await activeRepo.createCompany(
          {
            ...companyInput,
            preferences: companyInput.preferences ?? { ...DEFAULT_COMPANY_PREFERENCES },
          },
          idempotencyKey
        );
        if (!isSupabaseMode) {
          writeStorageFlag(ONBOARDING_COMPLETED_KEY, true);
        }
        setHasCompletedOnboarding(true);
        if (companyInput.ownerName) {
          setCurrentUser((prev) => (prev ? { ...prev, name: companyInput.ownerName! } : prev));
        }
        await refreshCompaniesAndWorkspace(created.id);
        setActiveClientModule('dashboard');
        setSessionMode('client');
        notify('Empresa configurada com sucesso', 'success', `${created.tradeName} pronta para começar.`);
      } catch (err) {
        const friendly = formatSupabaseError(err, 'Não foi possível concluir o cadastro da empresa.');
        notify('Erro ao cadastrar empresa', 'error', friendly);
        throw new Error(friendly);
      }
    },
    [isSupabaseMode, notify, refreshCompaniesAndWorkspace, requireRepo]
  );

  const requireCompanyId = useCallback(() => {
    if (!activeCompanyId) throw new Error('Nenhuma empresa ativa selecionada.');
    return activeCompanyId;
  }, [activeCompanyId]);

  const addTransaction = useCallback(
    async (tx: Omit<FinancialTransaction, 'id' | 'companyId'>, idempotencyKey?: string) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        const today = new Date().toISOString().slice(0, 10);
        let settlements = tx.settlements ?? [];
        if (settlements.length === 0 && tx.status === 'pago') {
          settlements = [
            {
              id: `stl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              amount: roundMoney(tx.amount),
              date: (tx.settlementDate || tx.date || today).slice(0, 10),
              paymentMethod: tx.paymentMethod,
              createdAt: new Date().toISOString(),
            },
          ];
        }
        const normalized: Omit<FinancialTransaction, 'id' | 'companyId'> = {
          ...tx,
          amount: roundMoney(tx.amount),
          settlements,
          settlementDate:
            settlements.length > 0
              ? settlements[settlements.length - 1].date
              : tx.status === 'pago'
                ? tx.settlementDate || tx.date
                : undefined,
        };
        const existingTxIds = new Set((workspace?.transactions ?? []).map((t) => t.id));
        const created = await activeRepo.addTransaction(cid, normalized, idempotencyKey);

        // Quando o banco (migração 002) ou o repositório já aplicou a baixa de estoque
        // atomicamente dentro da transação idempotente, evita qualquer atualização redundante.
        // Mantém fallback transitório apenas para compatibilidade durante Fase A (antes da 002).
        const stockHandledAtomically = consumeStockAdjustedAtomically(created.id);
        const wasIdempotentReplay = existingTxIds.has(created.id);
        if (
          !stockHandledAtomically &&
          !wasIdempotentReplay &&
          tx.type === 'receita' &&
          tx.catalogItemId &&
          workspace
        ) {
          const item = workspace.catalog.find((i) => i.id === tx.catalogItemId);
          if (item && item.type === 'produto' && item.trackStock) {
            const qty = tx.quantity && tx.quantity > 0 ? tx.quantity : 1;
            const nextStock = Math.max(0, (item.stockQuantity ?? 0) - qty);
            await activeRepo.updateCatalogItem(cid, item.id, { stockQuantity: nextStock });
          }
        }

        await refreshCompaniesAndWorkspace(cid);
        notify(tx.type === 'receita' ? 'Receita registrada' : 'Despesa registrada', 'success');
      } catch (err) {
        const friendly = formatSupabaseError(err);
        notify('Não foi possível registrar o lançamento', 'error', friendly);
        throw new Error(friendly);
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo, workspace]
  );

  const createRecurringExpenses = useCallback(
    async (
      baseTx: Omit<FinancialTransaction, 'id' | 'companyId'>,
      frequency: 'mensal' | 'trimestral' | 'anual',
      occurrences: number,
      idempotencyKey?: string
    ): Promise<number> => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        const existing = workspace?.transactions ?? [];
        const drafts = buildRecurringExpenseDrafts(baseTx, frequency, occurrences, existing);
        if (drafts.length === 0) {
          notify(
            'Nenhuma ocorrência criada',
            'warning',
            'Todas as competências desta despesa recorrente já estavam lançadas (proteção anti-duplicidade).'
          );
          return 0;
        }
        await activeRepo.addTransactionsBatch(cid, drafts, idempotencyKey);
        await refreshCompaniesAndWorkspace(cid);
        notify(
          `${drafts.length} ocorrência(s) recorrente(s) criada(s)`,
          'success',
          'Duplicidades por competência foram evitadas automaticamente.'
        );
        return drafts.length;
      } catch (err) {
        const friendly = formatSupabaseError(err);
        notify('Não foi possível criar as despesas recorrentes', 'error', friendly);
        throw new Error(friendly);
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo, workspace?.transactions]
  );

  const updateTransaction = useCallback(
    async (
      txId: string,
      patch: Partial<FinancialTransaction>,
      idempotencyKey?: string
    ) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.updateTransaction(cid, txId, patch, idempotencyKey);
        await refreshCompaniesAndWorkspace(cid);
        notify('Lançamento atualizado', 'success');
      } catch (err) {
        const friendly = formatSupabaseError(err);
        notify('Não foi possível atualizar o lançamento', 'error', friendly);
        throw new Error(friendly);
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const recordTransactionSettlement = useCallback(
    async (
      txId: string,
      input: SettlementInput,
      idempotencyKey?: string
    ): Promise<boolean> => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        const updated = await activeRepo.recordTransactionSettlement(
          cid,
          txId,
          input,
          idempotencyKey
        );
        await refreshCompaniesAndWorkspace(cid);
        notify(
          updated.status === 'pago' ? 'Baixa total confirmada' : 'Baixa parcial registrada',
          'success',
          updated.status === 'pago'
            ? 'Lançamento liquidado integralmente no caixa.'
            : `Saldo restante: R$ ${getTransactionRemainingAmount(updated).toFixed(2).replace('.', ',')}.`
        );
        return true;
      } catch (err) {
        notify(
          'Não foi possível registrar a baixa',
          'error',
          formatSupabaseError(err, 'Verifique o valor informado.')
        );
        return false;
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const reconcileIdempotentOperation = useCallback(
    async (operation: string, idempotencyKey: string): Promise<ReconcileOutcome<void>> => {
      try {
        const activeRepo = requireRepo();
        if (!activeRepo.checkIdempotencyStatus) {
          return { state: 'unknown' };
        }
        const status = await activeRepo.checkIdempotencyStatus(operation, idempotencyKey);
        if (status.status === 'completed' && status.found) {
          if (activeCompanyId) {
            await refreshCompaniesAndWorkspace(activeCompanyId);
          }
          return { state: 'completed' };
        }
        if (status.status === 'not_found') {
          return { state: 'not_found' };
        }
        return { state: 'unknown' };
      } catch {
        return { state: 'unknown' };
      }
    },
    [activeCompanyId, refreshCompaniesAndWorkspace, requireRepo]
  );

  const settleTransaction = useCallback(
    async (
      txId: string,
      settlementDateOrOptions?: string | { settlementDate?: string; idempotencyKey?: string },
      idempotencyKey?: string
    ): Promise<boolean> => {
      const target = workspace?.transactions.find((t) => t.id === txId);
      if (!target) return false;
      const remaining = getTransactionRemainingAmount(target);
      if (remaining <= 0) {
        notify('Lançamento já está liquidado', 'info');
        return false;
      }
      const rawDate =
        typeof settlementDateOrOptions === 'object' && settlementDateOrOptions !== null
          ? settlementDateOrOptions.settlementDate
          : settlementDateOrOptions;
      const resolvedKey =
        typeof settlementDateOrOptions === 'object' && settlementDateOrOptions !== null
          ? settlementDateOrOptions.idempotencyKey ?? idempotencyKey
          : idempotencyKey;

      if (rawDate !== undefined && rawDate !== '' && !/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
        notify('Data de baixa inválida', 'error', 'Informe uma data válida no formato YYYY-MM-DD.');
        return false;
      }

      return recordTransactionSettlement(
        txId,
        {
          amount: remaining,
          date: (rawDate || new Date().toISOString().slice(0, 10)).slice(0, 10),
          paymentMethod: target.paymentMethod,
        },
        resolvedKey
      );
    },
    [notify, recordTransactionSettlement, workspace?.transactions]
  );

  const reverseTransactionSettlement = useCallback(
    async (
      txId: string,
      settlementId: string,
      reason: string,
      reversalDateOrOptions?: string | ReverseSettlementOptions,
      idempotencyKey?: string
    ): Promise<boolean> => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();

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
            `Data de estorno inválida ("${rawDate}"). Passe um objeto { reversalDate, idempotencyKey } ou data ISO YYYY-MM-DD.`
          );
        }

        await activeRepo.reverseTransactionSettlement(
          cid,
          txId,
          settlementId,
          reason,
          {
            reversalDate: (rawDate || new Date().toISOString().slice(0, 10)).slice(0, 10),
            idempotencyKey: resolvedKey,
          }
        );
        await refreshCompaniesAndWorkspace(cid);
        notify('Estorno registrado com justificativa', 'warning', 'O saldo de caixa e o status foram recalculados.');
        return true;
      } catch (err) {
        notify(
          'Estorno não realizado',
          'error',
          formatSupabaseError(err, 'Informe a justificativa do estorno.')
        );
        return false;
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const cancelTransaction = useCallback(
    async (
      txId: string,
      reasonOrOptions?: string | { reason?: string; idempotencyKey?: string },
      idempotencyKey?: string
    ) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        const rawReason =
          typeof reasonOrOptions === 'object' && reasonOrOptions !== null
            ? reasonOrOptions.reason
            : reasonOrOptions;
        const resolvedKey =
          typeof reasonOrOptions === 'object' && reasonOrOptions !== null
            ? reasonOrOptions.idempotencyKey ?? idempotencyKey
            : idempotencyKey;
        await activeRepo.cancelTransaction(
          cid,
          txId,
          rawReason?.trim() || 'Cancelado pelo usuário',
          resolvedKey
        );
        await refreshCompaniesAndWorkspace(cid);
        notify('Lançamento cancelado', 'info', 'O registro foi excluído dos indicadores e do faturamento.');
      } catch (err) {
        const friendly = formatSupabaseError(err, 'Estorne as baixas ativas antes de cancelar.');
        notify('Não foi possível cancelar o lançamento', 'error', friendly);
        throw new Error(friendly);
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const deleteTransaction = useCallback(
    async (txId: string, idempotencyKey?: string) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.deleteTransaction(cid, txId, idempotencyKey);
        await refreshCompaniesAndWorkspace(cid);
        notify('Lançamento removido', 'info');
      } catch (err) {
        const friendly = formatSupabaseError(
          err,
          'Lançamentos com baixas ou cancelados devem permanecer na trilha de auditoria.'
        );
        notify('Exclusão bloqueada', 'error', friendly);
        throw new Error(friendly);
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const addCustomer = useCallback(
    async (customer: Omit<Customer, 'id' | 'companyId' | 'createdAt'>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.addCustomer(cid, customer);
        await refreshCompaniesAndWorkspace(cid);
        notify('Cliente cadastrado', 'success');
      } catch (err) {
        notify('Não foi possível cadastrar o cliente', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const updateCustomer = useCallback(
    async (customerId: string, patch: Partial<Customer>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.updateCustomer(cid, customerId, patch);
        await refreshCompaniesAndWorkspace(cid);
        notify('Cadastro do cliente atualizado', 'success');
      } catch (err) {
        notify('Não foi possível atualizar o cliente', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const deleteCustomer = useCallback(
    async (customerId: string) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.deleteCustomer(cid, customerId);
        await refreshCompaniesAndWorkspace(cid);
        notify('Cliente removido', 'info');
      } catch (err) {
        notify('Não foi possível remover o cliente', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const addCatalogItem = useCallback(
    async (item: Omit<CatalogItem, 'id' | 'companyId'>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.addCatalogItem(cid, item);
        await refreshCompaniesAndWorkspace(cid);
        notify(
          item.type === 'produto' ? 'Produto adicionado ao catálogo' : 'Serviço adicionado ao catálogo',
          'success'
        );
      } catch (err) {
        notify('Não foi possível salvar no catálogo', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const updateCatalogItem = useCallback(
    async (itemId: string, patch: Partial<CatalogItem>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.updateCatalogItem(cid, itemId, patch);
        await refreshCompaniesAndWorkspace(cid);
        notify('Item do catálogo atualizado', 'success');
      } catch (err) {
        notify('Não foi possível atualizar o item', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const deleteCatalogItem = useCallback(
    async (itemId: string) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.deleteCatalogItem(cid, itemId);
        await refreshCompaniesAndWorkspace(cid);
        notify('Item removido do catálogo', 'info');
      } catch (err) {
        notify('Não foi possível remover o item', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const savePricingSimulation = useCallback(
    async (simulation: Omit<PricingSimulation, 'id' | 'companyId' | 'createdAt'>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.addPricingSimulation(cid, simulation);
        await refreshCompaniesAndWorkspace(cid);
        notify('Simulação salva', 'success', simulation.name);
      } catch (err) {
        notify('Não foi possível salvar a simulação', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const deletePricingSimulation = useCallback(
    async (simulationId: string) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.deletePricingSimulation(cid, simulationId);
        await refreshCompaniesAndWorkspace(cid);
        notify('Simulação removida', 'info');
      } catch (err) {
        notify('Não foi possível remover a simulação', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const applySimulationToCatalogItem = useCallback(
    async (itemId: string, newSalePrice: number, newUnitCost?: number) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        const patch: Partial<CatalogItem> = { salePrice: roundMoney(newSalePrice) };
        if (newUnitCost !== undefined && Number.isFinite(newUnitCost)) {
          patch.unitCost = roundMoney(newUnitCost);
        }
        await activeRepo.updateCatalogItem(cid, itemId, patch);
        await refreshCompaniesAndWorkspace(cid);
        notify('Preço aplicado ao catálogo', 'success', 'O item selecionado já utiliza o novo preço de venda.');
      } catch (err) {
        notify('Não foi possível aplicar o preço ao catálogo', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const updateCompanyInfo = useCallback(
    async (patch: Partial<Company>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.updateCompany(cid, patch);
        await refreshCompaniesAndWorkspace(cid);
        notify('Dados da empresa salvos', 'success');
      } catch (err) {
        notify('Não foi possível salvar os dados da empresa', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const updateCompanyPreferences = useCallback(
    async (patch: Partial<CompanyPreferences>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        const currentPrefs: CompanyPreferences = {
          ...DEFAULT_COMPANY_PREFERENCES,
          ...(workspace?.company.preferences ?? {}),
        };
        const nextPrefs = { ...currentPrefs, ...patch };
        await activeRepo.updateCompany(cid, { preferences: nextPrefs });
        if (patch.defaultPeriod) {
          setSelectedPeriod(patch.defaultPeriod);
        }
        await refreshCompaniesAndWorkspace(cid);
        notify('Preferências atualizadas', 'success');
      } catch (err) {
        notify('Não foi possível salvar as preferências', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo, workspace?.company.preferences]
  );

  const dismissWelcomeNotice = useCallback(async () => {
    try {
      const activeRepo = requireRepo();
      const cid = requireCompanyId();
      const currentPrefs: CompanyPreferences = {
        ...DEFAULT_COMPANY_PREFERENCES,
        ...(workspace?.company.preferences ?? {}),
      };
      await activeRepo.updateCompany(cid, {
        preferences: { ...currentPrefs, welcomeNoticeDismissed: true },
      });
      await refreshCompaniesAndWorkspace(cid);
    } catch (err) {
      notify('Não foi possível salvar esta preferência', 'error', formatSupabaseError(err));
    }
  }, [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo, workspace?.company.preferences]);

  const updateOpeningBalance = useCallback(
    async (
      newBalance: number,
      referenceDate: string,
      reason: string,
      idempotencyKey?: string
    ) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.updateOpeningBalance(
          cid,
          roundMoney(newBalance),
          referenceDate.slice(0, 10),
          reason.trim() || 'Ajuste manual de saldo inicial',
          idempotencyKey
        );
        await refreshCompaniesAndWorkspace(cid);
        notify(
          'Saldo inicial atualizado com auditoria',
          'success',
          'O saldo inicial foi ajustado sem gerar receita ou faturamento.'
        );
      } catch (err) {
        const friendly = formatSupabaseError(err, 'Informe uma justificativa válida.');
        notify('Não foi possível alterar o saldo inicial', 'error', friendly);
        throw new Error(friendly);
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const updateFiscalParameters = useCallback(
    async (params: FiscalParameters) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.updateFiscalParameters(cid, params);
        await refreshCompaniesAndWorkspace(cid);
        notify('Parâmetros fiscais atualizados', 'success', 'Valores configuráveis aplicados.');
      } catch (err) {
        notify('Não foi possível atualizar os parâmetros fiscais', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const updateFiscalParametersForYear = useCallback(
    async (year: number, params: FiscalParameters) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.updateFiscalParametersForYear(cid, year, params);
        await refreshCompaniesAndWorkspace(cid);
        notify(`Parâmetros de ${year} salvos`, 'success', 'Versionamento por exercício atualizado.');
      } catch (err) {
        notify(`Não foi possível salvar os parâmetros de ${year}`, 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const addObligation = useCallback(
    async (obligation: Omit<FiscalObligation, 'id' | 'companyId'>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.addObligation(cid, obligation);
        await refreshCompaniesAndWorkspace(cid);
        notify('Obrigação fiscal adicionada', 'success');
      } catch (err) {
        notify('Não foi possível adicionar a obrigação fiscal', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const updateObligation = useCallback(
    async (obligationId: string, patch: Partial<FiscalObligation>) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.updateObligation(cid, obligationId, patch);
        await refreshCompaniesAndWorkspace(cid);
        notify('Status fiscal atualizado', 'success');
      } catch (err) {
        notify('Não foi possível atualizar a obrigação fiscal', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const saveIrpfRecord = useCallback(
    async (record: IrpfYearRecord) => {
      try {
        const activeRepo = requireRepo();
        const cid = requireCompanyId();
        await activeRepo.saveIrpfRecord(cid, record);
        await refreshCompaniesAndWorkspace(cid);
        notify(`Dados de apoio ao IRPF (${record.year}) salvos`, 'success');
      } catch (err) {
        notify('Não foi possível salvar os dados de IRPF', 'error', formatSupabaseError(err));
      }
    },
    [notify, refreshCompaniesAndWorkspace, requireCompanyId, requireRepo]
  );

  const createCompanyFromMaster = useCallback(
    async (companyInput: Omit<Company, 'id' | 'createdAt'>) => {
      try {
        const activeRepo = requireRepo();
        const created = await activeRepo.createCompany(companyInput);
        await refreshCompaniesAndWorkspace(activeCompanyId ?? created.id, { isMaster: true });
        notify('Nova empresa registrada na plataforma', 'success', created.tradeName);
      } catch (err) {
        notify('Não foi possível registrar a empresa', 'error', formatSupabaseError(err));
      }
    },
    [activeCompanyId, notify, refreshCompaniesAndWorkspace, requireRepo]
  );

  const updateCompanyStatusFromMaster = useCallback(
    async (companyId: string, status: Company['status']) => {
      try {
        const activeRepo = requireRepo();
        await activeRepo.updateCompanyStatusFromMaster(companyId, status);
        await refreshCompaniesAndWorkspace(activeCompanyId, { isMaster: true });
        notify('Status da empresa atualizado', 'success');
      } catch (err) {
        notify('Não foi possível atualizar o status da empresa', 'error', formatSupabaseError(err));
      }
    },
    [activeCompanyId, notify, refreshCompaniesAndWorkspace, requireRepo]
  );

  const updateGlobalFiscalDefaults = useCallback(
    async (defaults: GlobalFiscalReferenceDefaults) => {
      try {
        const activeRepo = requireRepo();
        const saved = await activeRepo.updateGlobalFiscalDefaults(defaults);
        setGlobalFiscalDefaults(saved);
        notify('Referências globais atualizadas', 'success');
      } catch (err) {
        notify('Não foi possível atualizar as referências globais', 'error', formatSupabaseError(err));
      }
    },
    [notify, requireRepo]
  );

  const updatePlatformSupportSettings = useCallback(
    async (settings: Omit<PlatformSupportSettings, 'updatedAt'>) => {
      try {
        const activeRepo = requireRepo();
        const saved = await activeRepo.updatePlatformSupportSettings(settings);
        setPlatformSupportSettings(saved);
        notify('Canais institucionais de suporte atualizados', 'success');
      } catch (err) {
        const friendly = formatSupabaseError(err);
        notify('Não foi possível atualizar o suporte institucional', 'error', friendly);
        throw new Error(friendly);
      }
    },
    [notify, requireRepo]
  );

  const updateMasterUserStatus = useCallback(
    async (userId: string, status: MasterPlatformUser['accessStatus']) => {
      try {
        const activeRepo = requireRepo();
        await activeRepo.updateMasterUserStatus(userId, status);
        await refreshCompaniesAndWorkspace(activeCompanyId, { isMaster: true });
        notify('Status de acesso atualizado', 'success');
      } catch (err) {
        notify('Não foi possível alterar o status do usuário', 'error', formatSupabaseError(err));
      }
    },
    [activeCompanyId, notify, refreshCompaniesAndWorkspace, requireRepo]
  );

  const createMasterAnnouncement = useCallback(
    async (announcement: Omit<MasterAnnouncement, 'id' | 'publishedAt'>) => {
      try {
        const activeRepo = requireRepo();
        await activeRepo.createMasterAnnouncement(announcement);
        await refreshCompaniesAndWorkspace(activeCompanyId, { isMaster: true });
        notify('Comunicado publicado', 'success', announcement.title);
      } catch (err) {
        notify('Não foi possível publicar o comunicado', 'error', formatSupabaseError(err));
      }
    },
    [activeCompanyId, notify, refreshCompaniesAndWorkspace, requireRepo]
  );

  const toggleMasterAnnouncement = useCallback(
    async (id: string, active: boolean) => {
      try {
        const activeRepo = requireRepo();
        await activeRepo.toggleMasterAnnouncement(id, active);
        await refreshCompaniesAndWorkspace(activeCompanyId, { isMaster: true });
        notify(active ? 'Comunicado reativado' : 'Comunicado arquivado', 'info');
      } catch (err) {
        notify('Não foi possível atualizar o comunicado', 'error', formatSupabaseError(err));
      }
    },
    [activeCompanyId, notify, refreshCompaniesAndWorkspace, requireRepo]
  );

  const resetDemoEnvironment = useCallback(async () => {
    if (isSupabaseMode || supabaseConfigState === 'invalid') {
      notify(
        'Ação indisponível',
        'info',
        'A restauração local existe apenas no ambiente demonstrativo.'
      );
      return;
    }
    const activeRepo = requireRepo();
    await activeRepo.resetDemoData();
    writeStorageFlag(ONBOARDING_COMPLETED_KEY, false);
    removeStorageValue(ACTIVE_COMPANY_KEY);
    setHasCompletedOnboarding(false);
    await refreshCompaniesAndWorkspace();
    notify('Base local restaurada', 'info', 'Dados demonstrativos restaurados ao estado inicial.');
  }, [isSupabaseMode, notify, refreshCompaniesAndWorkspace, requireRepo, supabaseConfigState]);

  const value: AppContextValue = {
    sessionMode,
    authBootStatus,
    connectionError,
    supabaseConfigError,
    currentUser,
    activeClientModule,
    activeMasterSection,
    companies,
    userCompanies,
    demoCompanies,
    activeCompanyId,
    workspace,
    isViewingDemoSandbox,
    globalFiscalDefaults,
    platformSupportSettings,
    masterUsers,
    masterAnnouncements,
    platformStats,
    isLoadingWorkspace,
    hasCompletedOnboarding,
    selectedPeriod,
    periodRange,
    hideFinancialValues,
    isSupabaseMode,
    toasts,
    setSelectedPeriod,
    toggleHideFinancialValues,
    retryConnection,
    loginWithGoogleDemo,
    enterClientDemo,
    enterExplicitDemoSandbox,
    returnToUserWorkspace,
    returnToClientWorkspace,
    enterMasterConsole,
    enterMasterDemo,
    logoutDemo,
    setActiveClientModule,
    setActiveMasterSection,
    selectCompany,
    startCompanyOnboarding,
    completeCompanyOnboarding,
    addTransaction,
    createRecurringExpenses,
    updateTransaction,
    reconcileIdempotentOperation,
    settleTransaction,
    recordTransactionSettlement,
    reverseTransactionSettlement,
    cancelTransaction,
    deleteTransaction,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    addCatalogItem,
    updateCatalogItem,
    deleteCatalogItem,
    savePricingSimulation,
    deletePricingSimulation,
    applySimulationToCatalogItem,
    updateCompanyInfo,
    updateCompanyPreferences,
    dismissWelcomeNotice,
    updateOpeningBalance,
    updateFiscalParameters,
    updateFiscalParametersForYear,
    addObligation,
    updateObligation,
    saveIrpfRecord,
    createCompanyFromMaster,
    updateCompanyStatusFromMaster,
    updateGlobalFiscalDefaults,
    updatePlatformSupportSettings,
    updateMasterUserStatus,
    createMasterAnnouncement,
    toggleMasterAnnouncement,
    resetDemoEnvironment,
    notify,
    dismissToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp deve ser utilizado dentro de AppProvider.');
  return ctx;
}

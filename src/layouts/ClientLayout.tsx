import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Calendar,
  ChevronDown,
  Eye,
  EyeOff,
  FlaskConical,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import { CLIENT_NAV_GROUPS } from '../config/navigation';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from '../components/ui/Primitives';
import { ClientModuleId, PeriodPresetId } from '../types/domain';
import {
  readWithLegacyMigration,
  STORAGE_KEYS,
  writeStorageValue,
} from '../services/persistence/storageMigration';

const SIDEBAR_COLLAPSED_KEY = STORAGE_KEYS.SIDEBAR_COLLAPSED;

const PERIOD_OPTIONS: Array<{ value: PeriodPresetId; label: string }> = [
  { value: 'current_month', label: 'Mês atual' },
  { value: 'previous_month', label: 'Mês anterior' },
  { value: 'last_3_months', label: 'Últimos 3 meses' },
  { value: 'last_6_months', label: 'Últimos 6 meses' },
  { value: 'current_year', label: 'Ano atual' },
];

function getInitials(name?: string): string {
  if (!name?.trim()) return 'U';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const ClientLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activeClientModule,
    setActiveClientModule,
    userCompanies,
    demoCompanies,
    workspace,
    isViewingDemoSandbox,
    selectCompany,
    startCompanyOnboarding,
    enterExplicitDemoSandbox,
    returnToUserWorkspace,
    logoutDemo,
    currentUser,
    selectedPeriod,
    setSelectedPeriod,
    hideFinancialValues,
    toggleHideFinancialValues,
    isSupabaseMode,
    isLoadingWorkspace,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [companyDropdownOpen, setCompanyDropdownOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => readWithLegacyMigration(SIDEBAR_COLLAPSED_KEY) === 'true'
  );

  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    if (profileMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [profileMenuOpen]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      writeStorageValue(SIDEBAR_COLLAPSED_KEY, String(next));
      if (next) setCompanyDropdownOpen(false);
      return next;
    });
  };

  const handleNavigate = (moduleId: ClientModuleId) => {
    setActiveClientModule(moduleId);
    setMobileMenuOpen(false);
  };

  const quickMobileItems: Array<{ id: ClientModuleId; label: string }> = [
    { id: 'dashboard', label: 'Início' },
    { id: 'receitas', label: 'Receitas' },
    { id: 'despesas', label: 'Despesas' },
    { id: 'fluxo-caixa', label: 'Caixa' },
  ];

  const userDisplayName = workspace?.company.ownerName || currentUser?.name || 'Usuário';
  const showGooglePhoto = Boolean(currentUser?.avatarUrl && !avatarFailed);

  const renderSidebarContent = (isMobileDrawer = false) => {
    const collapsed = !isMobileDrawer && sidebarCollapsed;

    return (
      <div className="flex h-full flex-col bg-[#0F172A] text-slate-200 select-none">
        {/* Topo da sidebar + botão recolher (desktop) */}
        <div
          className={`flex h-14 items-center border-b border-slate-800 shrink-0 ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <BrandLogo dark compact={collapsed} />
          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Fechar menu"
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          ) : (
            !collapsed && (
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                aria-label="Recolher menu lateral"
                title="Recolher menu"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )
          )}
        </div>

        {/* Botão expandir quando recolhido no desktop */}
        {collapsed && (
          <div className="px-2 pt-2.5 pb-1 flex justify-center border-b border-slate-800/80 shrink-0">
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label="Expandir menu lateral"
              title="Expandir menu"
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Seletor de empresa (esconde detalhes quando recolhido) */}
        {!collapsed && (
          <div className="px-3 pt-3 pb-2 border-b border-slate-800/80 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => setCompanyDropdownOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-900/90 border border-slate-800 hover:border-slate-700 text-left transition-colors"
                aria-expanded={companyDropdownOpen}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Building2 className="h-4 w-4 text-slate-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {workspace?.company.tradeName ?? 'Selecionar empresa'}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate tabular-nums">
                      {isViewingDemoSandbox
                        ? 'Ambiente demonstrativo'
                        : workspace?.company.cnpj || 'Empresa cadastrada'}
                    </div>
                  </div>
                </div>
                <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
              </button>

              {companyDropdownOpen && (
                <div className="mt-1.5 rounded-lg bg-slate-900 border border-slate-700 p-1 space-y-1 max-h-64 overflow-y-auto sidebar-scroll">
                  {userCompanies.length > 0 && (
                    <div>
                      <div className="px-2 py-1 text-[10px] font-medium text-slate-400">
                        Minhas empresas
                      </div>
                      {userCompanies.map((comp) => {
                        const isSelected = comp.id === workspace?.company.id;
                        return (
                          <button
                            key={comp.id}
                            type="button"
                            onClick={() => {
                              setCompanyDropdownOpen(false);
                              setMobileMenuOpen(false);
                              void selectCompany(comp.id);
                            }}
                            className={`w-full text-left px-2.5 py-2 rounded-md text-xs transition-colors ${
                              isSelected
                                ? 'bg-[var(--color-brand-primary)] text-white font-medium'
                                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                            }`}
                          >
                            <div className="truncate">{comp.tradeName}</div>
                            <div
                              className={`text-[11px] tabular-nums ${
                                isSelected ? 'text-white/80' : 'text-slate-400'
                              }`}
                            >
                              {comp.cnpj || 'CNPJ não informado'}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {demoCompanies.length > 0 && (
                    <div className="pt-1 border-t border-slate-800">
                      <div className="px-2 py-1 text-[10px] font-medium text-slate-400">
                        Ambiente demonstrativo (dados fictícios)
                      </div>
                      {demoCompanies.map((comp) => {
                        const isSelected = comp.id === workspace?.company.id;
                        return (
                          <button
                            key={comp.id}
                            type="button"
                            onClick={() => {
                              setCompanyDropdownOpen(false);
                              setMobileMenuOpen(false);
                              void selectCompany(comp.id);
                            }}
                            className={`w-full text-left px-2.5 py-2 rounded-md text-xs transition-colors ${
                              isSelected
                                ? 'bg-[var(--color-brand-primary)] text-white font-medium'
                                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                            }`}
                          >
                            <div className="truncate">{comp.tradeName}</div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="pt-1 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setCompanyDropdownOpen(false);
                        setMobileMenuOpen(false);
                        startCompanyOnboarding();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-xs text-slate-200 hover:bg-slate-800 hover:text-white transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Cadastrar nova empresa
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Categorias de navegação */}
        <nav
          className={`flex-1 overflow-y-auto sidebar-scroll py-3 ${collapsed ? 'px-2 space-y-2' : 'px-3 space-y-4'}`}
          aria-label="Navegação principal"
        >
          {CLIENT_NAV_GROUPS.map((group) => (
            <div key={group.groupLabel}>
              {!collapsed && (
                <div className="px-2.5 pb-1.5 text-[11px] font-medium text-slate-400">
                  {group.groupLabel}
                </div>
              )}
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeClientModule === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleNavigate(item.id)}
                        title={collapsed ? item.label : undefined}
                        aria-label={collapsed ? item.label : undefined}
                        className={`w-full flex items-center rounded-lg text-[13px] font-medium transition-colors min-h-[38px] ${
                          collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5 py-2'
                        } ${
                          active
                            ? 'bg-[var(--color-brand-primary)] text-white'
                            : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                        }`}
                        aria-current={active ? 'page' : undefined}
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Rodapé da sidebar: alternância explícita ambiente demo (somente fora do modo real Supabase) */}
        {!isSupabaseMode && (
          <div className={`border-t border-slate-800 shrink-0 ${collapsed ? 'p-2 space-y-1.5' : 'p-3 space-y-1.5'}`}>
            {isViewingDemoSandbox ? (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void returnToUserWorkspace();
                }}
                title={collapsed ? 'Voltar para minha empresa' : undefined}
                className={`w-full flex items-center rounded-lg text-xs font-medium text-amber-200 hover:bg-slate-800 hover:text-white transition-colors min-h-[36px] ${
                  collapsed ? 'justify-center px-0' : 'gap-2 px-2.5 py-2'
                }`}
              >
                <Building2 className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">Voltar à minha empresa</span>}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void enterExplicitDemoSandbox();
                }}
                title={collapsed ? 'Explorar ambiente demonstrativo' : undefined}
                className={`w-full flex items-center rounded-lg text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors min-h-[36px] ${
                  collapsed ? 'justify-center px-0' : 'gap-2 px-2.5 py-2'
                }`}
              >
                <FlaskConical className="h-4 w-4 text-slate-400 shrink-0" />
                {!collapsed && <span className="truncate">Ambiente demonstrativo</span>}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex overflow-x-clip">
      {/* Desktop Fixed & Collapsible Sidebar */}
      <aside
        className={`hidden lg:block lg:shrink-0 lg:sticky lg:top-0 lg:h-screen transition-[width] duration-200 ${
          sidebarCollapsed ? 'lg:w-[70px]' : 'lg:w-[252px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile & Tablet Slide-over Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[276px] max-w-[85vw] h-full">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Cabeçalho Corporativo Completo */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-3 sm:px-5 lg:px-6">
          <div className="h-14 flex items-center justify-between gap-2 sm:gap-4">
            {/* Esquerda: botão menu mobile + Nome da empresa */}
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menu de navegação"
                className="lg:hidden h-10 w-10 inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 shrink-0"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="min-w-0 leading-tight">
                <div className="text-sm font-bold text-slate-900 truncate max-w-[165px] sm:max-w-[260px] md:max-w-[340px]">
                  {workspace?.company.tradeName ?? 'NEO MEI'}
                </div>
                <div className="text-[11px] text-slate-500 truncate hidden sm:block">
                  {isViewingDemoSandbox
                    ? 'Ambiente demonstrativo com dados fictícios'
                    : workspace?.company.businessSegment || 'Gestão financeira e empresarial'}
                </div>
              </div>
            </div>

            {/* Direita: Seletor de período + Ocultar valores + Perfil com foto Google e sair */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              {/* Seletor de período */}
              <div className="relative flex items-center">
                <Calendar
                  className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 pointer-events-none hidden sm:block"
                  aria-hidden="true"
                />
                <select
                  aria-label="Selecionar período de análise"
                  value={selectedPeriod}
                  onChange={(e) => setSelectedPeriod(e.target.value as PeriodPresetId)}
                  className="h-9 sm:pl-8 pl-2.5 pr-6 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:border-slate-300 focus:outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20 cursor-pointer"
                >
                  {PERIOD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Botão ocultar/exibir valores financeiros */}
              <button
                type="button"
                onClick={toggleHideFinancialValues}
                aria-pressed={hideFinancialValues}
                aria-label={
                  hideFinancialValues
                    ? 'Exibir valores financeiros'
                    : 'Ocultar valores financeiros'
                }
                title={
                  hideFinancialValues
                    ? 'Exibir valores financeiros'
                    : 'Ocultar valores financeiros'
                }
                className={`h-9 w-9 inline-flex items-center justify-center rounded-lg border transition-colors shrink-0 ${
                  hideFinancialValues
                    ? 'border-[var(--color-brand-primary)] bg-slate-50 text-[var(--color-brand-primary)]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {hideFinancialValues ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>

              {/* Menu de perfil + foto Google / iniciais + sair */}
              <div className="relative" ref={profileMenuRef}>
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                  className="h-9 pl-1.5 pr-2 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors"
                >
                  {showGooglePhoto ? (
                    <img
                      src={currentUser?.avatarUrl}
                      alt={userDisplayName}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                      className="h-6 w-6 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <span
                      className="h-6 w-6 rounded-full bg-[var(--color-brand-primary)] text-white text-[11px] font-semibold inline-flex items-center justify-center shrink-0"
                      aria-hidden="true"
                    >
                      {getInitials(userDisplayName)}
                    </span>
                  )}
                  <span className="hidden md:inline text-xs font-medium text-slate-700 max-w-[120px] truncate">
                    {userDisplayName}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0 hidden sm:block" />
                </button>

                {profileMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-lg shadow-md py-1.5 z-50"
                  >
                    <div className="px-3.5 py-2 border-b border-slate-100">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {userDisplayName}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {currentUser?.email ?? 'conta.google@mei'}
                      </div>
                    </div>

                    <div className="py-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setActiveClientModule('configuracoes');
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                      >
                        <Settings className="h-3.5 w-3.5 text-slate-400" />
                        Configurações da empresa
                      </button>

                      {!isSupabaseMode &&
                        (isViewingDemoSandbox ? (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              void returnToUserWorkspace();
                            }}
                            className="w-full px-3.5 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                          >
                            <Building2 className="h-3.5 w-3.5 text-slate-400" />
                            Voltar à minha empresa
                          </button>
                        ) : (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              void enterExplicitDemoSandbox();
                            }}
                            className="w-full px-3.5 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                          >
                            <FlaskConical className="h-3.5 w-3.5 text-slate-400" />
                            Abrir ambiente demonstrativo
                          </button>
                        ))}
                    </div>

                    <div className="pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          logoutDemo();
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-[#DC2626] hover:bg-red-50 flex items-center gap-2"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Sair da conta
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Faixa explícita SOMENTE quando o usuário opta por visualizar o ambiente demonstrativo com dados fictícios */}
        {isViewingDemoSandbox && (
          <div className="bg-amber-50 border-b border-amber-200 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span>
              <strong className="font-semibold">Ambiente demonstrativo separado:</strong> exibindo
              dados fictícios para simulação.
            </span>
            {userCompanies.length > 0 && (
              <button
                type="button"
                onClick={() => void returnToUserWorkspace()}
                className="font-semibold text-amber-950 underline underline-offset-2 hover:text-amber-800 whitespace-nowrap"
              >
                Voltar para minha empresa
              </button>
            )}
          </div>
        )}

        {/* Viewport Principal */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20 lg:pb-8">
          {isLoadingWorkspace && !workspace ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 flex items-center justify-center gap-3 text-sm text-slate-600">
              <span
                className="h-4 w-4 rounded-full border-2 border-slate-200 border-t-[var(--color-brand-primary)] animate-spin shrink-0"
                aria-hidden="true"
              />
              <span>Carregando dados da empresa...</span>
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      {/* Barra inferior compacta mobile (<= 52px) */}
      <nav
        className="fixed bottom-0 inset-x-0 z-30 lg:hidden h-13 bg-white border-t border-slate-200 grid grid-cols-5"
        aria-label="Acesso rápido"
      >
        {quickMobileItems.map((item) => {
          const navDef = CLIENT_NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === item.id);
          const Icon = navDef?.icon;
          const active = activeClientModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                active ? 'text-[var(--color-brand-primary)]' : 'text-slate-500'
              }`}
            >
              {Icon && <Icon className="h-4 w-4" />}
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-600"
        >
          <Menu className="h-4 w-4" />
          <span>Menu</span>
        </button>
      </nav>
    </div>
  );
};

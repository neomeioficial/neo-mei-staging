import React, { useEffect } from 'react';
import { AppProvider, useApp } from './contexts/AppContext';
import { ToastContainer } from './components/ui/ToastContainer';
import { StagingEnvironmentBanner } from './components/ui/StagingEnvironmentBanner';
import { ClientLayout } from './layouts/ClientLayout';
import { MasterLayout } from './layouts/MasterLayout';
import { AuthPage } from './pages/auth/AuthPage';
import { OnboardingPage } from './pages/auth/OnboardingPage';
import { DashboardPage } from './pages/client/DashboardPage';
import { TransactionsLedgerPage } from './pages/client/TransactionsLedgerPage';
import { CashFlowPage } from './pages/client/CashFlowPage';
import { ClientsPage } from './pages/client/ClientsPage';
import { CatalogPage } from './pages/client/CatalogPage';
import { PricingPage } from './pages/client/PricingPage';
import { AnnualRevenuePage } from './pages/client/AnnualRevenuePage';
import { FiscalPage } from './pages/client/FiscalPage';
import { ReportsPage } from './pages/client/ReportsPage';
import { SettingsPage } from './pages/client/SettingsPage';
import { HelpPage } from './pages/client/HelpPage';
import { MasterConsolePage } from './pages/master/MasterConsolePage';

const ClientModuleRouter: React.FC = () => {
  const { activeClientModule } = useApp();

  switch (activeClientModule) {
    case 'dashboard':
      return <DashboardPage />;
    case 'receitas':
      return <TransactionsLedgerPage key="receitas" mode="receitas" />;
    case 'despesas':
      return <TransactionsLedgerPage key="despesas" mode="despesas" />;
    case 'fluxo-caixa':
      return <CashFlowPage />;
    case 'contas-receber':
      return <TransactionsLedgerPage key="contas-receber" mode="contas-receber" />;
    case 'contas-pagar':
      return <TransactionsLedgerPage key="contas-pagar" mode="contas-pagar" />;
    case 'clientes':
      return <ClientsPage />;
    case 'produtos-servicos':
      return <CatalogPage />;
    case 'precificacao':
      return <PricingPage />;
    case 'faturamento-anual':
      return <AnnualRevenuePage />;
    case 'fiscal-tributario':
      return <FiscalPage />;
    case 'relatorios':
      return <ReportsPage />;
    case 'configuracoes':
      return <SettingsPage />;
    case 'ajuda':
      return <HelpPage />;
    default:
      return <DashboardPage />;
  }
};

const SessionLoadingScreen: React.FC = () => (
  <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center px-4 py-8">
    <div className="w-full max-w-[360px] bg-white border border-slate-200/90 rounded-2xl shadow-sm px-6 py-8 text-center">
      <div className="flex items-center justify-center gap-2.5 select-none">
        <div
          className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#7C3AED] text-white font-bold text-base tracking-tight shrink-0"
          aria-hidden="true"
        >
          NM
        </div>
        <span className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap">
          NEO MEI
        </span>
      </div>
      <div className="mt-6 flex items-center justify-center gap-2.5 text-sm text-slate-600">
        <span
          className="h-4 w-4 rounded-full border-2 border-slate-200 border-t-[#7C3AED] animate-spin shrink-0"
          aria-hidden="true"
        />
        <span>Conectando à sua conta...</span>
      </div>
    </div>
  </div>
);

const ConnectionErrorScreen: React.FC<{
  title: string;
  message: string;
  canLogout: boolean;
  onRetry: () => void;
  onLogout: () => void;
}> = ({ title, message, canLogout, onRetry, onLogout }) => (
  <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center px-4 py-8">
    <main className="w-full max-w-[440px]">
      <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm px-6 py-8 sm:px-8 text-center">
        <div className="flex items-center justify-center gap-2.5 select-none">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#7C3AED] text-white font-bold text-base tracking-tight shrink-0"
            aria-hidden="true"
          >
            NM
          </div>
          <span className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap">
            NEO MEI
          </span>
        </div>

        <div className="mt-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3.5 text-left">
          <h1 className="text-sm font-bold text-[#DC2626]">{title}</h1>
          <p className="mt-1 text-xs text-slate-700 leading-relaxed">{message}</p>
        </div>

        <p className="mt-4 text-xs text-slate-500 leading-relaxed">
          Por segurança, o sistema não entra em modo demonstrativo automaticamente quando há erro de
          configuração ou conexão com o banco de dados.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onRetry}
            className="h-10 px-4 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-medium transition-colors"
          >
            Tentar novamente
          </button>
          {canLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="h-10 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors"
            >
              Sair da conta
            </button>
          )}
        </div>
      </div>
      <footer className="mt-6 text-center text-xs text-slate-400">
        Desenvolvido por NeoDigital
      </footer>
    </main>
  </div>
);

const ApplicationShell: React.FC = () => {
  const {
    sessionMode,
    authBootStatus,
    connectionError,
    supabaseConfigError,
    currentUser,
    retryConnection,
    logoutDemo,
    enterMasterConsole,
  } = useApp();

  // Rota segregada para acesso ao Painel MASTER (#/master), totalmente fora do menu de clientes
  useEffect(() => {
    if (authBootStatus !== 'ready') return;
    const syncMasterHash = () => {
      if (window.location.hash === '#/master' && sessionMode !== 'master') {
        void enterMasterConsole();
      }
    };
    syncMasterHash();
    window.addEventListener('hashchange', syncMasterHash);
    return () => window.removeEventListener('hashchange', syncMasterHash);
  }, [authBootStatus, enterMasterConsole, sessionMode]);

  if (supabaseConfigError) {
    return (
      <ConnectionErrorScreen
        title="Configuração do Supabase inválida"
        message={supabaseConfigError}
        canLogout={false}
        onRetry={() => void retryConnection()}
        onLogout={logoutDemo}
      />
    );
  }

  if (authBootStatus === 'initializing') {
    return <SessionLoadingScreen />;
  }

  if (authBootStatus === 'error') {
    return (
      <ConnectionErrorScreen
        title="Não foi possível conectar ao Supabase"
        message={
          connectionError ??
          'Ocorreu uma falha ao validar sua sessão ou carregar os dados no servidor.'
        }
        canLogout={Boolean(currentUser)}
        onRetry={() => void retryConnection()}
        onLogout={logoutDemo}
      />
    );
  }

  if (sessionMode === 'unauthenticated') {
    return <AuthPage />;
  }

  if (sessionMode === 'onboarding') {
    return <OnboardingPage />;
  }

  if (sessionMode === 'master') {
    return (
      <MasterLayout>
        <MasterConsolePage />
      </MasterLayout>
    );
  }

  return (
    <ClientLayout>
      <ClientModuleRouter />
    </ClientLayout>
  );
};

export default function App() {
  return (
    <AppProvider>
      <StagingEnvironmentBanner />
      <ApplicationShell />
      <ToastContainer />
    </AppProvider>
  );
}

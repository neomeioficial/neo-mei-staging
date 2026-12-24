import React, { useState } from 'react';
import { ArrowLeft, LogOut, Menu, X } from 'lucide-react';
import { MASTER_NAV_ITEMS, MASTER_SECTION_LABELS } from '../config/navigation';
import { useApp } from '../contexts/AppContext';
import { BrandLogo } from '../components/ui/Primitives';
import { MasterSectionId } from '../types/domain';

export const MasterLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activeMasterSection,
    setActiveMasterSection,
    returnToClientWorkspace,
    logoutDemo,
    currentUser,
    isSupabaseMode,
  } = useApp();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleSelect = (id: MasterSectionId) => {
    setActiveMasterSection(id);
    setDrawerOpen(false);
  };

  const sidebar = (isDrawer = false) => (
    <div className="flex h-full flex-col bg-[#0F172A] text-slate-200 border-r border-slate-800">
      <div className="flex h-14 items-center justify-between px-4 border-b border-slate-800 shrink-0">
        <BrandLogo dark master />
        {isDrawer && (
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Fechar menu administrativo"
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <div className="px-4 py-3 border-b border-slate-800 text-[11px] text-slate-400 leading-relaxed">
        Administração interna da plataforma NeoDigital, segregada do ambiente operacional dos clientes MEI.
      </div>

      <nav className="flex-1 overflow-y-auto sidebar-scroll px-3 py-4 space-y-1" aria-label="Navegação MASTER">
        {MASTER_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeMasterSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                active
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
              aria-current={active ? 'page' : undefined}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-800 space-y-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            if (window.location.hash === '#/master') {
              window.history.replaceState(null, '', window.location.pathname + window.location.search);
            }
            void returnToClientWorkspace();
          }}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-800 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
          <span>Ir para ambiente Cliente MEI</span>
        </button>
        <div className="flex items-center justify-between gap-2 px-2 pt-1">
          <div className="min-w-0">
            <div className="text-xs font-medium text-white truncate">
              {currentUser?.name ?? 'MASTER NeoDigital'}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {isSupabaseMode
                ? currentUser?.email || 'MASTER autenticado'
                : 'Acesso demonstrativo'}
            </div>
          </div>
          <button
            type="button"
            onClick={logoutDemo}
            aria-label="Sair do painel MASTER"
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      <aside className="hidden lg:block lg:w-[260px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {sidebar(false)}
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[280px] max-w-[85vw] h-full">{sidebar(true)}</aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-3 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Abrir menu MASTER"
              className="lg:hidden h-10 w-10 inline-flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 whitespace-nowrap">NEO MEI MASTER</span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {MASTER_SECTION_LABELS[activeMasterSection]}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={logoutDemo}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            Encerrar sessão
          </button>
        </header>

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-6">
          {children}
        </main>
      </div>
    </div>
  );
};

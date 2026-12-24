import React, { useState } from 'react';
import { useApp } from '../../contexts/AppContext';
import { Button, Modal } from '../../components/ui/Primitives';

type LegalDoc = 'terms' | 'privacy' | null;

export const AuthPage: React.FC = () => {
  const { loginWithGoogleDemo, isSupabaseMode, connectionError, supabaseConfigError } = useApp();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [legalModal, setLegalModal] = useState<LegalDoc>(null);

  const isEmbeddedInIframe = (() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const handleGoogleContinue = async () => {
    if (isSubmitting || Boolean(supabaseConfigError)) return;
    setIsSubmitting(true);
    try {
      await loginWithGoogleDemo();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center px-4 py-8 sm:px-6">
      <main className="w-full max-w-[400px]">
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm px-6 py-8 sm:px-8 sm:py-10 text-center">
          {/* Logotipo NEO MEI */}
          <div className="flex flex-col items-center">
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
            <p className="mt-2.5 text-xs font-medium text-slate-500 tracking-wide">
              Pequeno negócio. Grande gestão.
            </p>
          </div>

          <div className="my-7 border-t border-slate-100" aria-hidden="true" />

          {/* Boas-vindas */}
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Bem-vindo!</h1>
            <p className="mt-1.5 text-sm text-slate-600">
              Acesse sua conta para gerenciar seu negócio.
            </p>
          </div>

          {connectionError && (
            <div
              role="alert"
              className="mt-5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-left text-xs text-[#DC2626] leading-relaxed"
            >
              {connectionError}
            </div>
          )}

          {/* Botão exclusivo Continuar com Google */}
          <div className="mt-7">
            <button
              type="button"
              disabled={isSubmitting || Boolean(supabaseConfigError)}
              onClick={() => void handleGoogleContinue()}
              className="w-full h-11 min-h-[44px] px-4 inline-flex items-center justify-center gap-3 rounded-xl bg-white border border-slate-300 text-sm font-medium text-slate-800 hover:bg-slate-50 hover:border-[#7C3AED]/60 active:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED] focus-visible:ring-offset-2 transition-colors duration-150 disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3a7.17 7.17 0 0 1-10.67-3.77H1.39v3.09A12 12 0 0 0 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.39 14.32a7.21 7.21 0 0 1 0-4.64V6.59H1.39a12 12 0 0 0 0 10.82l4-3.09Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.39 6.59l4 3.09A7.17 7.17 0 0 1 12 4.77Z"
                />
              </svg>
              <span>
                {isSubmitting
                  ? isSupabaseMode
                    ? 'Redirecionando para o Google...'
                    : 'Acessando...'
                  : 'Continuar com Google'}
              </span>
            </button>

            {isSupabaseMode && isEmbeddedInIframe && (
              <p className="mt-3 text-[11px] text-slate-500 leading-relaxed">
                Caso o Google bloqueie o login dentro desta janela incorporada, abra o aplicativo em
                uma nova aba do navegador.
              </p>
            )}

            {!isSupabaseMode && (
              <p className="mt-3 text-[11px] text-slate-500 leading-relaxed">
                Ambiente demonstrativo · acesso simulado (configure VITE_SUPABASE_URL e
                VITE_SUPABASE_ANON_KEY para habilitar autenticação Google via Supabase Auth).
              </p>
            )}
          </div>

          {/* Termos e Privacidade */}
          <div className="mt-7 pt-5 border-t border-slate-100 flex items-center justify-center gap-2 text-xs text-slate-500">
            <button
              type="button"
              onClick={() => setLegalModal('terms')}
              className="hover:text-[#7C3AED] transition-colors underline-offset-2 hover:underline whitespace-nowrap"
            >
              Termos de Uso
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setLegalModal('privacy')}
              className="hover:text-[#7C3AED] transition-colors underline-offset-2 hover:underline whitespace-nowrap"
            >
              Política de Privacidade
            </button>
          </div>
        </div>

        {/* Rodapé discreto */}
        <footer className="mt-6 text-center text-xs text-slate-400">
          Desenvolvido por NeoDigital
        </footer>
      </main>

      {/* Modal de Termos de Uso e Política de Privacidade */}
      <Modal
        open={legalModal !== null}
        title={
          legalModal === 'terms'
            ? 'Termos de Uso — NEO MEI'
            : 'Política de Privacidade — NEO MEI'
        }
        description="NeoDigital · Contato oficial: neomeioficial@gmail.com"
        onClose={() => setLegalModal(null)}
      >
        {legalModal === 'terms' ? (
          <div className="space-y-3 text-sm text-slate-600 leading-relaxed text-left">
            <p>
              O <strong className="text-slate-900">NEO MEI</strong> é uma plataforma comercial de
              gestão financeira e empresarial desenvolvida pela{' '}
              <strong className="text-slate-900">NeoDigital</strong>.
            </p>
            <p>
              <strong className="text-slate-900">Acesso e ambiente:</strong> quando conectado ao
              Supabase Auth, o login utiliza autenticação oficial do Google e persistência isolada em
              PostgreSQL. Na ausência das credenciais de projeto, o sistema opera em modo
              demonstrativo com armazenamento local no navegador.
            </p>
            <p>
              <strong className="text-slate-900">Parâmetros fiscais:</strong> limites de faturamento
              anual, valores estimados de DAS e calendários são parâmetros configuráveis por
              exercício (incluindo 2027) e estão sujeitos à validação oficial.
            </p>
            <p className="text-xs text-slate-500">
              Dúvidas ou solicitações:{' '}
              <strong className="text-slate-700">neomeioficial@gmail.com</strong>
            </p>
          </div>
        ) : (
          <div className="space-y-3 text-sm text-slate-600 leading-relaxed text-left">
            <p>
              A <strong className="text-slate-900">NeoDigital</strong> desenvolve o{' '}
              <strong className="text-slate-900">NEO MEI</strong> em conformidade com a LGPD,
              aplicando isolamento de dados por empresa (Row Level Security) na camada
              PostgreSQL/Supabase.
            </p>
            <p>
              Em modo demonstrativo, nenhuma credencial real do Google é coletada e todos os dados
              permanecem restritos ao armazenamento local do dispositivo.
            </p>
            <p className="text-xs text-slate-500">
              Canal oficial de privacidade e suporte:{' '}
              <strong className="text-slate-700">neomeioficial@gmail.com</strong>
            </p>
          </div>
        )}
        <div className="mt-5 flex justify-end">
          <Button type="button" onClick={() => setLegalModal(null)}>
            Entendi
          </Button>
        </div>
      </Modal>
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useIdempotentSubmission } from '../../hooks/useIdempotentSubmission';
import { BrandLogo, FieldLabel, inputClassName, Panel } from '../../components/ui/Primitives';
import { formatCnpjMask } from '../../domain/formatters';
import {
  BUSINESS_SEGMENTS,
  DEFAULT_PRIMARY_COLOR,
  resolveSystemColor,
  SYSTEM_PRIMARY_COLORS,
} from '../../config/onboardingOptions';
import { REFERENCE_YEAR } from '../../data/demoSeed';

export const OnboardingPage: React.FC = () => {
  const {
    completeCompanyOnboarding,
    globalFiscalDefaults,
    currentUser,
    hasCompletedOnboarding,
    returnToClientWorkspace,
    logoutDemo,
    isSupabaseMode,
    reconcileIdempotentOperation,
  } = useApp();

  const todayIso = new Date().toISOString().slice(0, 10);

  const [ownerName, setOwnerName] = useState(currentUser?.name ?? '');
  const [tradeName, setTradeName] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [businessSegment, setBusinessSegment] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [openingBalanceDate, setOpeningBalanceDate] = useState(todayIso);
  const [primaryColor, setPrimaryColor] = useState(DEFAULT_PRIMARY_COLOR);
  const [error, setError] = useState<string | null>(null);
  const onboardingSubmit = useIdempotentSubmission('onboarding');
  const isSubmitting = onboardingSubmit.isSubmitting;

  useEffect(() => {
    if (currentUser?.name && !ownerName) {
      setOwnerName(currentUser.name);
    }
  }, [currentUser?.name, ownerName]);

  // Pré-visualiza a cor escolhida em tempo real durante a configuração inicial
  useEffect(() => {
    const resolved = resolveSystemColor(primaryColor);
    const root = document.documentElement;
    root.style.setProperty('--color-brand-primary', resolved.hex);
    root.style.setProperty('--color-brand-hover', resolved.hoverHex);
  }, [primaryColor]);

  const selectedColorOption = resolveSystemColor(primaryColor);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    if (!tradeName.trim()) {
      setError('Informe o nome da empresa para continuar.');
      return;
    }

    if (!businessSegment) {
      setError('Selecione o segmento de atuação da sua empresa.');
      return;
    }

    const parsedBalance = openingBalance.trim() === '' ? 0 : Number(openingBalance);
    if (!Number.isFinite(parsedBalance)) {
      setError('Informe um valor numérico válido para o saldo financeiro inicial.');
      return;
    }

    const segmentMeta = BUSINESS_SEGMENTS.find((s) => s.value === businessSegment);
    const activityType = segmentMeta?.defaultActivityType ?? 'servicos';

    const estimatedMonthlyDas =
      activityType === 'comercio'
        ? globalFiscalDefaults.estimatedDasComercio
        : activityType === 'servicos'
          ? globalFiscalDefaults.estimatedDasServicos
          : globalFiscalDefaults.estimatedDasMisto;

    const companyPayload = {
      ownerUserId: currentUser?.id ?? 'demo-user-client',
      ownerName: ownerName.trim() || currentUser?.name || '',
      tradeName: tradeName.trim(),
      legalName: '',
      cnpj: cnpj.trim(),
      businessSegment,
      activityType,
      cnaeDescription: '',
      city: '',
      state: '',
      email: currentUser?.email ?? '',
      phone: '',
      openingBalance: parsedBalance,
      openingBalanceDate: openingBalanceDate || todayIso,
      primaryColor: selectedColorOption.hex,
      additionalInfo: '',
      status: 'ativa' as const,
      onboardingCompleted: true,
      fiscalParameters: {
        annualRevenueLimitReference: globalFiscalDefaults.annualRevenueLimitReference,
        alertThresholdPercent: globalFiscalDefaults.alertThresholdPercent,
        dasDueDay: globalFiscalDefaults.defaultDasDueDay,
        estimatedMonthlyDasReference: estimatedMonthlyDas,
        referenceYear: REFERENCE_YEAR,
        lastUpdatedAt: todayIso,
        note: 'Parâmetro configurável pelo usuário — sujeito à validação oficial para 2027.',
      },
      isDemoData: false,
    };

    try {
      await onboardingSubmit.submit(
        companyPayload,
        (idempotencyKey) => completeCompanyOnboarding(companyPayload, idempotencyKey),
        {
          reconcile: (idempotencyKey) =>
            reconcileIdempotentOperation('complete_company_onboarding', idempotencyKey),
        }
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar sua empresa agora. Tente novamente.'
      );
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      {/* Cabeçalho preservado */}
      <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <BrandLogo />
        <div className="flex items-center gap-4 text-xs">
          {hasCompletedOnboarding && (
            <button
              type="button"
              onClick={() => void returnToClientWorkspace()}
              className="font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              Voltar ao painel
            </button>
          )}
          <button
            type="button"
            onClick={logoutDemo}
            className="font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
          >
            Sair
          </button>
        </div>
      </header>

      {/* Tela única compacta e centralizada */}
      <main className="flex-1 flex items-center justify-center px-4 py-5 sm:py-6">
        <div className="w-full max-w-xl">
          <div className="mb-4 text-center sm:text-left">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Configuração inicial
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Informe os dados essenciais da sua empresa para acessar o painel.
            </p>
          </div>

          <Panel className="shadow-xs">
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-[#DC2626]"
                >
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <FieldLabel htmlFor="ob-owner" label="Nome do responsável">
                  <input
                    id="ob-owner"
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="Seu nome completo"
                    className={inputClassName}
                  />
                </FieldLabel>

                <FieldLabel htmlFor="ob-company" label="Nome da empresa *">
                  <input
                    id="ob-company"
                    type="text"
                    required
                    value={tradeName}
                    onChange={(e) => setTradeName(e.target.value)}
                    placeholder="Ex.: Studio Clara Mendes"
                    className={inputClassName}
                  />
                </FieldLabel>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <FieldLabel htmlFor="ob-cnpj" label="CNPJ (opcional)">
                  <input
                    id="ob-cnpj"
                    type="text"
                    inputMode="numeric"
                    value={cnpj}
                    onChange={(e) => setCnpj(formatCnpjMask(e.target.value))}
                    placeholder="00.000.000/0001-00"
                    className={`${inputClassName} tabular-nums`}
                  />
                </FieldLabel>

                <FieldLabel htmlFor="ob-segment" label="Segmento de atuação *">
                  <select
                    id="ob-segment"
                    required
                    value={businessSegment}
                    onChange={(e) => setBusinessSegment(e.target.value)}
                    className={inputClassName}
                  >
                    <option value="">Selecione um segmento</option>
                    {BUSINESS_SEGMENTS.map((seg) => (
                      <option key={seg.value} value={seg.value}>
                        {seg.label}
                      </option>
                    ))}
                  </select>
                </FieldLabel>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <FieldLabel
                  htmlFor="ob-balance"
                  label="Saldo financeiro inicial (R$)"
                  hint="Não é contabilizado como receita ou faturamento."
                >
                  <input
                    id="ob-balance"
                    type="number"
                    step="0.01"
                    value={openingBalance}
                    onChange={(e) => setOpeningBalance(e.target.value)}
                    placeholder="0,00"
                    className={`${inputClassName} tabular-nums`}
                  />
                </FieldLabel>

                <FieldLabel
                  htmlFor="ob-balance-date"
                  label="Data de referência do saldo inicial"
                >
                  <input
                    id="ob-balance-date"
                    type="date"
                    value={openingBalanceDate}
                    onChange={(e) => setOpeningBalanceDate(e.target.value)}
                    className={`${inputClassName} tabular-nums`}
                  />
                </FieldLabel>
              </div>

              {/* Seleção da cor principal do sistema (7 opções) */}
              <div className="space-y-2 pt-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">
                    Cor principal do sistema
                  </span>
                  <span className="text-xs text-slate-500">{selectedColorOption.name}</span>
                </div>
                <div
                  className="flex flex-wrap items-center gap-2.5"
                  role="radiogroup"
                  aria-label="Cor principal do sistema"
                >
                  {SYSTEM_PRIMARY_COLORS.map((color) => {
                    const selected = color.hex === selectedColorOption.hex;
                    return (
                      <button
                        key={color.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={color.name}
                        title={color.name}
                        onClick={() => setPrimaryColor(color.hex)}
                        className={`h-10 w-10 sm:h-9 sm:w-9 rounded-lg inline-flex items-center justify-center transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 ${
                          selected ? 'ring-2 ring-offset-2 ring-slate-900 scale-105' : 'hover:scale-105'
                        }`}
                        style={{ backgroundColor: color.hex }}
                      >
                        {selected && <Check className="h-4 w-4 text-white" strokeWidth={2.5} />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-[11px] text-slate-500">
                  {isSupabaseMode
                    ? 'Dados protegidos na sua conta NEO MEI via Supabase.'
                    : 'Ambiente demonstrativo · dados salvos localmente neste navegador.'}
                </p>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full sm:w-auto h-11 sm:h-10 min-h-[44px] sm:min-h-[40px] px-5 inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium text-white bg-[var(--color-brand-primary)] hover:bg-[var(--color-brand-hover)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-primary)] focus-visible:ring-offset-2 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <span>{isSubmitting ? 'Salvando...' : 'Começar a utilizar'}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </form>
          </Panel>
        </div>
      </main>
    </div>
  );
};

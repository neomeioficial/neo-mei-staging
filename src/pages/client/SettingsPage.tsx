import React, { useEffect, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  EyeOff,
  History,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useIdempotentSubmission } from '../../hooks/useIdempotentSubmission';
import {
  BRAZILIAN_STATES,
  BUSINESS_SEGMENTS,
  SYSTEM_PRIMARY_COLORS,
} from '../../config/onboardingOptions';
import { getFiscalParametersForYear } from '../../services/financial/financialCalculationService';
import { exportJsonBackup, exportRowsToCsv, formatCsvMoney } from '../../services/export/exportService';
import { formatBRL, formatCpfCnpjMask, formatDateBR } from '../../domain/formatters';
import {
  Button,
  ConfirmModal,
  FieldLabel,
  inputClassName,
  PageHeader,
  Panel,
  SegmentedControl,
} from '../../components/ui/Primitives';
import { MeiActivityType, PeriodPresetId } from '../../types/domain';

type SettingsTabId =
  | 'empresa'
  | 'perfil'
  | 'aparencia'
  | 'categorias'
  | 'pagamentos'
  | 'preferencias'
  | 'fiscal'
  | 'exportacao'
  | 'privacidade';

const SETTINGS_TABS: Array<{ id: SettingsTabId; label: string }> = [
  { id: 'empresa', label: 'Dados da empresa' },
  { id: 'perfil', label: 'Perfil do responsável' },
  { id: 'aparencia', label: 'Aparência' },
  { id: 'categorias', label: 'Categorias financeiras' },
  { id: 'pagamentos', label: 'Formas de pagamento' },
  { id: 'preferencias', label: 'Preferências' },
  { id: 'fiscal', label: 'Parâmetros fiscais' },
  { id: 'exportacao', label: 'Exportação de dados' },
  { id: 'privacidade', label: 'Privacidade' },
];

export const SettingsPage: React.FC = () => {
  const {
    workspace,
    currentUser,
    platformSupportSettings,
    hideFinancialValues,
    toggleHideFinancialValues,
    updateCompanyInfo,
    updateCompanyPreferences,
    updateOpeningBalance,
    updateFiscalParametersForYear,
    resetDemoEnvironment,
    enterExplicitDemoSandbox,
    returnToUserWorkspace,
    isViewingDemoSandbox,
    isSupabaseMode,
    notify,
    reconcileIdempotentOperation,
  } = useApp();

  const openingBalanceSubmit = useIdempotentSubmission('opening-balance');

  const company = workspace?.company;
  const [activeTab, setActiveTab] = useState<SettingsTabId>('empresa');

  // Tab 1: Dados da empresa + Saldo inicial auditado
  const [tradeName, setTradeName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [businessSegment, setBusinessSegment] = useState('');
  const [activityType, setActivityType] = useState<MeiActivityType>('servicos');
  const [cnaeDescription, setCnaeDescription] = useState('');
  const [city, setCity] = useState('');
  const [stateUf, setStateUf] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [additionalInfo, setAdditionalInfo] = useState('');

  // Saldo inicial auditado
  const [openingVal, setOpeningVal] = useState('0');
  const [openingDate, setOpeningDate] = useState('');
  const [openingReason, setOpeningReason] = useState('');

  // Tab 2: Perfil
  const [ownerName, setOwnerName] = useState('');

  // Tab 4 & 5: Categorias e Pagamentos
  const [newRevCategory, setNewRevCategory] = useState('');
  const [newExpCategory, setNewExpCategory] = useState('');
  const [newPaymentMethod, setNewPaymentMethod] = useState('');

  // Tab 6: Preferências (somente preferências do cliente — suporte institucional é exclusivo MASTER)
  const [defaultPeriod, setDefaultPeriod] = useState<PeriodPresetId>('current_month');
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);

  // Tab 7: Parâmetros fiscais versionados por ano
  const [fiscalYear, setFiscalYear] = useState<number>(2026);
  const [annualLimit, setAnnualLimit] = useState('81000');
  const [proportionalStartMonth, setProportionalStartMonth] = useState('');
  const [alertThreshold, setAlertThreshold] = useState('80');
  const [dasDueDay, setDasDueDay] = useState('20');
  const [estimatedDas, setEstimatedDas] = useState('76.90');
  const [officialSource, setOfficialSource] = useState('');
  const [isOfficiallyValidated, setIsOfficiallyValidated] = useState(false);
  const [fiscalNote, setFiscalNote] = useState('');

  // Tab 9: Reset confirm
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  useEffect(() => {
    if (!company) return;
    setTradeName(company.tradeName);
    setLegalName(company.legalName);
    setCnpj(company.cnpj);
    setBusinessSegment(company.businessSegment ?? '');
    setActivityType(company.activityType);
    setCnaeDescription(company.cnaeDescription);
    setCity(company.city);
    setStateUf(company.state);
    setEmail(company.email);
    setPhone(company.phone);
    setAdditionalInfo(company.additionalInfo ?? '');
    setOpeningVal(String(company.openingBalance));
    setOpeningDate(company.openingBalanceDate || company.createdAt);
    setOpeningReason('');
    setOwnerName(company.ownerName || currentUser?.name || '');
    setDefaultPeriod(company.preferences?.defaultPeriod ?? 'current_month');
    setWelcomeDismissed(Boolean(company.preferences?.welcomeNoticeDismissed));
  }, [company, currentUser?.name]);

  useEffect(() => {
    if (!company) return;
    const params = getFiscalParametersForYear(company, fiscalYear);
    setAnnualLimit(String(params.annualRevenueLimitReference));
    setProportionalStartMonth(params.proportionalStartMonth ? String(params.proportionalStartMonth) : '');
    setAlertThreshold(String(params.alertThresholdPercent));
    setDasDueDay(String(params.dasDueDay));
    setEstimatedDas(String(params.estimatedMonthlyDasReference));
    setOfficialSource(params.officialSource ?? '');
    setIsOfficiallyValidated(Boolean(params.isOfficiallyValidated));
    setFiscalNote(params.note ?? '');
  }, [company, fiscalYear]);

  if (!company || !workspace) return null;

  const customRevCats = company.customRevenueCategories ?? [];
  const customExpCats = company.customExpenseCategories ?? [];
  const customPayMethods = company.customPaymentMethods ?? [];

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tradeName.trim()) {
      notify('Informe o nome da empresa.', 'warning');
      return;
    }
    await updateCompanyInfo({
      tradeName: tradeName.trim(),
      legalName: legalName.trim() || tradeName.trim(),
      cnpj: cnpj.trim(),
      businessSegment: businessSegment.trim(),
      activityType,
      cnaeDescription: cnaeDescription.trim(),
      city: city.trim(),
      state: stateUf.trim(),
      email: email.trim(),
      phone: phone.trim(),
      additionalInfo: additionalInfo.trim() || undefined,
    });
  };

  const handleSaveOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(openingVal);
    if (!Number.isFinite(numeric)) {
      notify('Informe um saldo inicial numérico válido.', 'warning');
      return;
    }
    const cleanReason = openingReason.trim();
    if (cleanReason.length < 3) {
      notify('Informe o motivo do ajuste de saldo inicial (mínimo de 3 caracteres) para auditoria.', 'warning');
      return;
    }
    const refDate = openingDate || company.createdAt;
    try {
      const res = await openingBalanceSubmit.submit(
        { companyId: company.id, numeric, refDate, cleanReason },
        (idempotencyKey) => updateOpeningBalance(numeric, refDate, cleanReason, idempotencyKey),
        {
          reconcile: (idempotencyKey) =>
            reconcileIdempotentOperation('update_opening_balance', idempotencyKey),
        }
      );
      if (!res.skipped) {
        setOpeningReason('');
      }
    } catch {
      // Mantém os dados preenchidos no formulário para permitir nova tentativa com a mesma chave idempotente
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateCompanyInfo({ ownerName: ownerName.trim() || currentUser?.name || 'Responsável' });
  };

  const handleSelectColor = async (hex: string) => {
    await updateCompanyInfo({ primaryColor: hex });
  };

  const handleAddCategory = async (kind: 'rev' | 'exp') => {
    const raw = (kind === 'rev' ? newRevCategory : newExpCategory).trim();
    if (!raw) return;
    if (kind === 'rev') {
      if (customRevCats.includes(raw)) return;
      await updateCompanyInfo({ customRevenueCategories: [...customRevCats, raw] });
      setNewRevCategory('');
    } else {
      if (customExpCats.includes(raw)) return;
      await updateCompanyInfo({ customExpenseCategories: [...customExpCats, raw] });
      setNewExpCategory('');
    }
  };

  const handleRemoveCategory = async (kind: 'rev' | 'exp', value: string) => {
    if (kind === 'rev') {
      await updateCompanyInfo({
        customRevenueCategories: customRevCats.filter((c) => c !== value),
      });
    } else {
      await updateCompanyInfo({
        customExpenseCategories: customExpCats.filter((c) => c !== value),
      });
    }
  };

  const handleAddPaymentMethod = async () => {
    const raw = newPaymentMethod.trim();
    if (!raw || customPayMethods.includes(raw)) return;
    await updateCompanyInfo({ customPaymentMethods: [...customPayMethods, raw] });
    setNewPaymentMethod('');
  };

  const handleRemovePaymentMethod = async (value: string) => {
    await updateCompanyInfo({
      customPaymentMethods: customPayMethods.filter((m) => m !== value),
    });
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateCompanyPreferences({
      defaultPeriod,
      welcomeNoticeDismissed: welcomeDismissed,
    });
  };

  const handleSaveFiscal = async (e: React.FormEvent) => {
    e.preventDefault();
    const limitNum = Number(annualLimit);
    if (!Number.isFinite(limitNum) || limitNum <= 0) {
      notify('Informe um limite de referência maior que zero.', 'warning');
      return;
    }
    const propMonthNum = proportionalStartMonth ? Number(proportionalStartMonth) : undefined;
    await updateFiscalParametersForYear(fiscalYear, {
      referenceYear: fiscalYear,
      annualRevenueLimitReference: limitNum,
      proportionalStartMonth:
        propMonthNum && propMonthNum >= 1 && propMonthNum <= 12 ? propMonthNum : undefined,
      alertThresholdPercent: Math.min(100, Math.max(50, Number(alertThreshold) || 80)),
      dasDueDay: Math.min(28, Math.max(1, Number(dasDueDay) || 20)),
      estimatedMonthlyDasReference: Math.max(0, Number(estimatedDas) || 0),
      officialSource: officialSource.trim() || undefined,
      isOfficiallyValidated,
      note: fiscalNote.trim() || `Parâmetros configurados para ${fiscalYear}.`,
      lastUpdatedAt: new Date().toISOString().slice(0, 10),
    });
  };

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Configurações"
        description="Gerencie dados cadastrais da empresa, aparência, categorias, parâmetros fiscais por ano e privacidade."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Menu lateral das 9 abas */}
        <Panel padding="sm" className="lg:col-span-3 space-y-1 h-fit">
          {SETTINGS_TABS.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--color-brand-primary)] text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </Panel>

        {/* Conteúdo da aba ativa */}
        <div className="lg:col-span-9 space-y-4">
          {/* 1. DADOS DA EMPRESA */}
          {activeTab === 'empresa' && (
            <>
              <Panel>
                <form onSubmit={(e) => void handleSaveCompany(e)} className="space-y-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Dados cadastrais da empresa</h2>
                    <p className="text-xs text-slate-500">
                      Informações utilizadas nos relatórios em PDF, resumo para contador e obrigações fiscais.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <FieldLabel htmlFor="cfg-trade" label="Nome da empresa (fantasia) *">
                      <input
                        id="cfg-trade"
                        type="text"
                        value={tradeName}
                        onChange={(e) => setTradeName(e.target.value)}
                        className={inputClassName}
                      />
                    </FieldLabel>
                    <FieldLabel htmlFor="cfg-legal" label="Razão social">
                      <input
                        id="cfg-legal"
                        type="text"
                        value={legalName}
                        onChange={(e) => setLegalName(e.target.value)}
                        className={inputClassName}
                      />
                    </FieldLabel>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <FieldLabel htmlFor="cfg-cnpj" label="CNPJ">
                      <input
                        id="cfg-cnpj"
                        type="text"
                        value={cnpj}
                        onChange={(e) => setCnpj(formatCpfCnpjMask(e.target.value, 'CNPJ'))}
                        placeholder="00.000.000/0001-00"
                        className={`${inputClassName} tabular-nums`}
                      />
                    </FieldLabel>
                    <FieldLabel htmlFor="cfg-segment" label="Segmento de atuação">
                      <select
                        id="cfg-segment"
                        value={businessSegment}
                        onChange={(e) => setBusinessSegment(e.target.value)}
                        className={inputClassName}
                      >
                        <option value="">Selecionar segmento</option>
                        {BUSINESS_SEGMENTS.map((seg) => (
                          <option key={seg.value} value={seg.value}>
                            {seg.label}
                          </option>
                        ))}
                      </select>
                    </FieldLabel>
                    <FieldLabel htmlFor="cfg-activity" label="Enquadramento MEI">
                      <select
                        id="cfg-activity"
                        value={activityType}
                        onChange={(e) => setActivityType(e.target.value as MeiActivityType)}
                        className={inputClassName}
                      >
                        <option value="servicos">Prestação de serviços</option>
                        <option value="comercio">Comércio / Indústria</option>
                        <option value="comercio_servicos">Comércio e Serviços</option>
                      </select>
                    </FieldLabel>
                  </div>

                  <FieldLabel htmlFor="cfg-cnae" label="CNAE principal / descrição da atividade">
                    <input
                      id="cfg-cnae"
                      type="text"
                      value={cnaeDescription}
                      onChange={(e) => setCnaeDescription(e.target.value)}
                      placeholder="Ex.: 7410-2/02 — Design de interiores"
                      className={inputClassName}
                    />
                  </FieldLabel>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="sm:col-span-2">
                      <FieldLabel htmlFor="cfg-city" label="Município">
                        <input
                          id="cfg-city"
                          type="text"
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          className={inputClassName}
                        />
                      </FieldLabel>
                    </div>
                    <FieldLabel htmlFor="cfg-uf" label="UF">
                      <select
                        id="cfg-uf"
                        value={stateUf}
                        onChange={(e) => setStateUf(e.target.value)}
                        className={inputClassName}
                      >
                        <option value="">UF</option>
                        {BRAZILIAN_STATES.map((uf) => (
                          <option key={uf} value={uf}>
                            {uf}
                          </option>
                        ))}
                      </select>
                    </FieldLabel>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <FieldLabel htmlFor="cfg-email" label="E-mail comercial">
                      <input
                        id="cfg-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className={inputClassName}
                      />
                    </FieldLabel>
                    <FieldLabel htmlFor="cfg-phone" label="Telefone / WhatsApp">
                      <input
                        id="cfg-phone"
                        type="text"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="(11) 99999-0000"
                        className={inputClassName}
                      />
                    </FieldLabel>
                  </div>

                  <FieldLabel htmlFor="cfg-extra" label="Informações complementares">
                    <textarea
                      id="cfg-extra"
                      rows={2}
                      value={additionalInfo}
                      onChange={(e) => setAdditionalInfo(e.target.value)}
                      placeholder="Endereço comercial, inscrição municipal ou observações..."
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[var(--color-brand-primary)]"
                    />
                  </FieldLabel>

                  <div className="pt-2 border-t border-slate-200 flex justify-end">
                    <Button type="submit" size="sm">
                      <Save className="h-3.5 w-3.5" />
                      Salvar dados da empresa
                    </Button>
                  </div>
                </form>
              </Panel>

              {/* Ajuste auditado do saldo inicial */}
              <Panel>
                <form onSubmit={(e) => void handleSaveOpeningBalance(e)} className="space-y-3.5">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Saldo financeiro inicial (com trilha de auditoria)
                    </h2>
                    <p className="text-xs text-slate-500">
                      O saldo inicial define o ponto de partida do fluxo de caixa e nunca é contabilizado como receita ou faturamento.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <FieldLabel htmlFor="cfg-ob-val" label="Saldo inicial (R$)">
                      <input
                        id="cfg-ob-val"
                        type="number"
                        step="0.01"
                        value={openingVal}
                        onChange={(e) => setOpeningVal(e.target.value)}
                        className={`${inputClassName} tabular-nums`}
                      />
                    </FieldLabel>
                    <FieldLabel htmlFor="cfg-ob-date" label="Data de referência">
                      <input
                        id="cfg-ob-date"
                        type="date"
                        value={openingDate}
                        onChange={(e) => setOpeningDate(e.target.value)}
                        className={`${inputClassName} tabular-nums`}
                      />
                    </FieldLabel>
                    <FieldLabel htmlFor="cfg-ob-reason" label="Motivo do ajuste *">
                      <input
                        id="cfg-ob-reason"
                        type="text"
                        value={openingReason}
                        onChange={(e) => setOpeningReason(e.target.value)}
                        placeholder="Ex.: Conciliação bancária inicial"
                        className={inputClassName}
                      />
                    </FieldLabel>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      variant="secondary"
                      size="sm"
                      loading={openingBalanceSubmit.isSubmitting}
                      loadingLabel="Registrando ajuste..."
                    >
                      Atualizar saldo inicial
                    </Button>
                  </div>

                  {company.openingBalanceHistory && company.openingBalanceHistory.length > 0 && (
                    <div className="pt-3 border-t border-slate-200 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <History className="h-3.5 w-3.5 text-slate-400" />
                        Histórico de alterações auditadas
                      </div>
                      <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                        {company.openingBalanceHistory.map((entry) => (
                          <li key={entry.id} className="p-2.5 flex flex-wrap justify-between gap-2">
                            <div>
                              <span className="font-medium text-slate-900">
                                {formatBRL(entry.previousBalance)} → {formatBRL(entry.newBalance)}
                              </span>
                              <span className="text-slate-500"> · Ref. {formatDateBR(entry.referenceDate)}</span>
                              <div className="text-slate-600">{entry.reason}</div>
                            </div>
                            <span className="text-slate-400 tabular-nums">
                              {formatDateBR(entry.changedAt.slice(0, 10))}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </form>
              </Panel>
            </>
          )}

          {/* 2. PERFIL DO RESPONSÁVEL */}
          {activeTab === 'perfil' && (
            <Panel>
              <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Perfil do responsável</h2>
                  <p className="text-xs text-slate-500">
                    Identificação exibida no cabeçalho do sistema e nos relatórios gerados.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <FieldLabel htmlFor="cfg-owner" label="Nome completo do responsável">
                    <input
                      id="cfg-owner"
                      type="text"
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      className={inputClassName}
                    />
                  </FieldLabel>
                  <FieldLabel htmlFor="cfg-owner-email" label="Conta conectada">
                    <input
                      id="cfg-owner-email"
                      type="text"
                      value={currentUser?.email || 'Modo demonstrativo'}
                      disabled
                      className={`${inputClassName} bg-slate-50 text-slate-500`}
                    />
                  </FieldLabel>
                </div>

                <div className="pt-2 border-t border-slate-200 flex justify-end">
                  <Button type="submit" size="sm">
                    <Save className="h-3.5 w-3.5" />
                    Salvar perfil
                  </Button>
                </div>
              </form>
            </Panel>
          )}

          {/* 3. APARÊNCIA */}
          {activeTab === 'aparencia' && (
            <Panel className="space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Cor principal do sistema</h2>
                <p className="text-xs text-slate-500">
                  Escolha entre as 7 cores corporativas oficiais. A paleta é aplicada imediatamente em botões, destaques e gráficos.
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {SYSTEM_PRIMARY_COLORS.map((opt) => {
                  const selected =
                    (company.primaryColor || '#7C3AED').toLowerCase() === opt.hex.toLowerCase();
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void handleSelectColor(opt.hex)}
                      className={`flex items-center gap-2.5 p-3 rounded-lg border text-left transition-colors ${
                        selected
                          ? 'border-slate-900 bg-slate-50'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <span
                        className="h-6 w-6 rounded-md shrink-0 inline-flex items-center justify-center text-white"
                        style={{ backgroundColor: opt.hex }}
                      >
                        {selected && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {opt.name}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">{opt.hex}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </Panel>
          )}

          {/* 4. CATEGORIAS FINANCEIRAS */}
          {activeTab === 'categorias' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Panel className="space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Categorias personalizadas de receita</h2>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newRevCategory}
                    onChange={(e) => setNewRevCategory(e.target.value)}
                    placeholder="Nova categoria de receita..."
                    className={inputClassName}
                  />
                  <Button size="sm" onClick={() => void handleAddCategory('rev')}>
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                {customRevCats.length === 0 ? (
                  <p className="text-xs text-slate-500">Nenhuma categoria personalizada adicionada.</p>
                ) : (
                  <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                    {customRevCats.map((cat) => (
                      <li key={cat} className="px-3 py-2 flex items-center justify-between">
                        <span className="text-slate-800">{cat}</span>
                        <button
                          type="button"
                          onClick={() => void handleRemoveCategory('rev', cat)}
                          className="text-slate-400 hover:text-[#DC2626]"
                          aria-label={`Remover ${cat}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel className="space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Categorias personalizadas de despesa</h2>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newExpCategory}
                    onChange={(e) => setNewExpCategory(e.target.value)}
                    placeholder="Nova categoria de despesa..."
                    className={inputClassName}
                  />
                  <Button size="sm" onClick={() => void handleAddCategory('exp')}>
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                {customExpCats.length === 0 ? (
                  <p className="text-xs text-slate-500">Nenhuma categoria personalizada adicionada.</p>
                ) : (
                  <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                    {customExpCats.map((cat) => (
                      <li key={cat} className="px-3 py-2 flex items-center justify-between">
                        <span className="text-slate-800">{cat}</span>
                        <button
                          type="button"
                          onClick={() => void handleRemoveCategory('exp', cat)}
                          className="text-slate-400 hover:text-[#DC2626]"
                          aria-label={`Remover ${cat}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          )}

          {/* 5. FORMAS DE PAGAMENTO */}
          {activeTab === 'pagamentos' && (
            <Panel className="space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Formas de pagamento personalizadas</h2>
                <p className="text-xs text-slate-500">
                  Pix, Boleto, Transferência, Cartão de Crédito, Débito e Dinheiro já vêm disponíveis por padrão. Adicione meios adicionais conforme sua operação.
                </p>
              </div>
              <div className="flex gap-2 max-w-md">
                <input
                  type="text"
                  value={newPaymentMethod}
                  onChange={(e) => setNewPaymentMethod(e.target.value)}
                  placeholder="Ex.: Link de pagamento, Carteira digital..."
                  className={inputClassName}
                />
                <Button size="sm" onClick={() => void handleAddPaymentMethod()}>
                  <Plus className="h-4 w-4" />
                  Adicionar
                </Button>
              </div>
              {customPayMethods.length > 0 && (
                <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs max-w-md">
                  {customPayMethods.map((pm) => (
                    <li key={pm} className="px-3 py-2 flex items-center justify-between">
                      <span className="text-slate-800">{pm}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemovePaymentMethod(pm)}
                        className="text-slate-400 hover:text-[#DC2626]"
                        aria-label={`Remover ${pm}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}

          {/* 6. PREFERÊNCIAS */}
          {activeTab === 'preferencias' && (
            <Panel>
              <form onSubmit={(e) => void handleSavePreferences(e)} className="space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Preferências do sistema</h2>
                  <p className="text-xs text-slate-500">
                    Personalize o período padrão de análise e a exibição de avisos no Dashboard da sua empresa.
                  </p>
                </div>

                <div className="max-w-sm">
                  <FieldLabel htmlFor="pref-period" label="Período padrão ao abrir o Dashboard">
                    <select
                      id="pref-period"
                      value={defaultPeriod}
                      onChange={(e) => setDefaultPeriod(e.target.value as PeriodPresetId)}
                      className={inputClassName}
                    >
                      <option value="current_month">Mês atual</option>
                      <option value="previous_month">Mês anterior</option>
                      <option value="last_3_months">Últimos 3 meses</option>
                      <option value="last_6_months">Últimos 6 meses</option>
                      <option value="current_year">Ano atual</option>
                    </select>
                  </FieldLabel>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={welcomeDismissed}
                    onChange={(e) => setWelcomeDismissed(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Ocultar aviso de boas-vindas no Dashboard</span>
                </label>

                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs space-y-1">
                  <div className="font-semibold text-slate-900">
                    {platformSupportSettings.supportChannelLabel || 'Suporte NEO MEI'}
                  </div>
                  <p className="text-slate-600">
                    Canal institucional oficial NeoDigital:{' '}
                    <strong className="text-slate-900">
                      {platformSupportSettings.supportEmail || 'neomeioficial@gmail.com'}
                    </strong>
                    {platformSupportSettings.supportWhatsapp
                      ? ` · WhatsApp: ${platformSupportSettings.supportWhatsapp}`
                      : ''}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Os canais institucionais de suporte são gerenciados exclusivamente pela administração da plataforma NEO MEI.
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-200 flex justify-end">
                  <Button type="submit" size="sm">
                    <Save className="h-3.5 w-3.5" />
                    Salvar preferências
                  </Button>
                </div>
              </form>
            </Panel>
          )}

          {/* 7. PARÂMETROS FISCAIS VERSIONADOS POR ANO */}
          {activeTab === 'fiscal' && (
            <Panel>
              <form onSubmit={(e) => void handleSaveFiscal(e)} className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Parâmetros fiscais por exercício
                    </h2>
                    <p className="text-xs text-slate-500">
                      Configure separadamente cada exercício. O sistema não inventa regras oficiais de 2027.
                    </p>
                  </div>
                  <SegmentedControl
                    value={String(fiscalYear)}
                    onChange={(v) => setFiscalYear(Number(v))}
                    options={[
                      { value: '2025', label: '2025' },
                      { value: '2026', label: '2026' },
                      { value: '2027', label: '2027' },
                    ]}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <FieldLabel htmlFor="fisc-limit" label={`Limite anual de referência ${fiscalYear} (R$)`}>
                    <input
                      id="fisc-limit"
                      type="number"
                      step="1"
                      min="1"
                      value={annualLimit}
                      onChange={(e) => setAnnualLimit(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                  <FieldLabel
                    htmlFor="fisc-prop"
                    label="Mês de abertura no exercício (opcional)"
                    hint="Preenche apenas se abriu o MEI durante este ano (calcula teto proporcional)"
                  >
                    <select
                      id="fisc-prop"
                      value={proportionalStartMonth}
                      onChange={(e) => setProportionalStartMonth(e.target.value)}
                      className={inputClassName}
                    >
                      <option value="">Ano completo (12 meses)</option>
                      {Array.from({ length: 12 }, (_, i) => (
                        <option key={i + 1} value={String(i + 1)}>
                          Abertura no mês {String(i + 1).padStart(2, '0')} ({12 - i} meses proporcionais)
                        </option>
                      ))}
                    </select>
                  </FieldLabel>
                  <FieldLabel htmlFor="fisc-alert" label="Alerta de proximidade (%)">
                    <input
                      id="fisc-alert"
                      type="number"
                      min="50"
                      max="100"
                      value={alertThreshold}
                      onChange={(e) => setAlertThreshold(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FieldLabel htmlFor="fisc-das-day" label="Dia padrão de vencimento DAS">
                    <input
                      id="fisc-das-day"
                      type="number"
                      min="1"
                      max="28"
                      value={dasDueDay}
                      onChange={(e) => setDasDueDay(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                  <FieldLabel htmlFor="fisc-das-val" label="Valor estimado mensal do DAS (R$)">
                    <input
                      id="fisc-das-val"
                      type="number"
                      step="0.01"
                      min="0"
                      value={estimatedDas}
                      onChange={(e) => setEstimatedDas(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                </div>

                {isSupabaseMode ? (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
                    <div className="font-semibold text-slate-900">
                      Status de validação oficial ({fiscalYear}):{' '}
                      <span
                        className={
                          isOfficiallyValidated ? 'text-[#16A34A]' : 'text-amber-700'
                        }
                      >
                        {isOfficiallyValidated
                          ? `Validado oficialmente (${officialSource || 'Referência oficial NeoDigital'})`
                          : 'Parâmetro configurável — aguardando validação oficial'}
                      </span>
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      Você pode ajustar os valores de referência acima para sua empresa. A
                      chancela oficial de cada exercício é mantida pela plataforma na tabela{' '}
                      <code className="font-mono text-slate-800">
                        official_fiscal_parameters_by_year
                      </code>
                      .
                    </p>
                  </div>
                ) : (
                  <>
                    <FieldLabel htmlFor="fisc-source" label="Fonte oficial / legislação de referência">
                      <input
                        id="fisc-source"
                        type="text"
                        value={officialSource}
                        onChange={(e) => setOfficialSource(e.target.value)}
                        placeholder="Ex.: LC 123/2006 · Resolução CGSN"
                        className={inputClassName}
                      />
                    </FieldLabel>

                    <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer text-xs text-slate-800">
                      <input
                        type="checkbox"
                        checked={isOfficiallyValidated}
                        onChange={(e) => setIsOfficiallyValidated(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300"
                      />
                      <span>
                        <strong className="text-slate-900">
                          Confirmo que os parâmetros de {fiscalYear} foram validados frente às regras oficiais vigentes
                        </strong>{' '}
                        (habilita estimativas orientativas de parcela isenta/tributável na aba IRPF).
                      </span>
                    </label>
                  </>
                )}

                <FieldLabel htmlFor="fisc-note" label="Observação do exercício">
                  <input
                    id="fisc-note"
                    type="text"
                    value={fiscalNote}
                    onChange={(e) => setFiscalNote(e.target.value)}
                    className={inputClassName}
                  />
                </FieldLabel>

                <div className="pt-2 border-t border-slate-200 flex justify-end">
                  <Button type="submit" size="sm">
                    <Save className="h-3.5 w-3.5" />
                    Salvar parâmetros de {fiscalYear}
                  </Button>
                </div>
              </form>
            </Panel>
          )}

          {/* 8. EXPORTAÇÃO DE DADOS */}
          {activeTab === 'exportacao' && (
            <Panel className="space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Exportação e portabilidade dos dados</h2>
                <p className="text-xs text-slate-500">
                  Baixe seus dados em JSON estruturado ou planilhas CSV compatíveis com Excel.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-lg border border-slate-200 space-y-2.5">
                  <div className="text-sm font-semibold text-slate-900">Backup completo da empresa (JSON)</div>
                  <p className="text-xs text-slate-500">
                    Inclui empresa, lançamentos, baixas, clientes, catálogo, simulações, obrigações e registros de IRPF.
                  </p>
                  <Button
                    size="sm"
                    onClick={() => {
                      exportJsonBackup(`neo-mei-backup-${company.id}-${todayIso}.json`, workspace);
                      notify('Backup JSON baixado', 'success');
                    }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Baixar JSON completo
                  </Button>
                </div>

                <div className="p-4 rounded-lg border border-slate-200 space-y-2.5">
                  <div className="text-sm font-semibold text-slate-900">Planilha de lançamentos (CSV)</div>
                  <p className="text-xs text-slate-500">
                    Todos os lançamentos financeiros da empresa ({workspace.transactions.length} registros).
                  </p>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      exportRowsToCsv(
                        `neo-mei-lancamentos-${todayIso}.csv`,
                        ['Tipo', 'Competência', 'Vencimento', 'Descrição', 'Categoria', 'Valor', 'Status'],
                        workspace.transactions.map((t) => [
                          t.type,
                          formatDateBR(t.date),
                          formatDateBR(t.dueDate),
                          t.description,
                          t.category,
                          formatCsvMoney(t.amount),
                          t.status,
                        ])
                      );
                      notify('CSV de lançamentos exportado', 'success');
                    }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Exportar CSV
                  </Button>
                </div>
              </div>
            </Panel>
          )}

          {/* 9. PRIVACIDADE */}
          {activeTab === 'privacidade' && (
            <Panel className="space-y-4">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="h-5 w-5 text-[var(--color-brand-primary)] shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Privacidade e segurança dos dados</h2>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    Os dados financeiros desta empresa são isolados por identificador de empresa (companyId) e preparados para Row Level Security (RLS) no Supabase. Administradores da plataforma não possuem acesso indiscriminado aos lançamentos ou saldos dos clientes.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Ocultar valores financeiros na tela
                  </div>
                  <div className="text-xs text-slate-500">
                    Mascara saldos e faturamentos enquanto você compartilha a tela ou utiliza o sistema em público.
                  </div>
                </div>
                <Button size="sm" variant="secondary" onClick={toggleHideFinancialValues}>
                  {hideFinancialValues ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  {hideFinancialValues ? 'Exibir valores' : 'Ocultar valores'}
                </Button>
              </div>

              {!isSupabaseMode && (
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Ambiente demonstrativo separado
                    </div>
                    <div className="text-xs text-slate-500">
                      {isViewingDemoSandbox
                        ? 'Você está visualizando a base fictícia de demonstração.'
                        : 'Alterne para o ambiente demonstrativo sem misturar dados com sua empresa.'}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {isViewingDemoSandbox ? (
                      <Button size="sm" onClick={() => void returnToUserWorkspace()}>
                        Voltar à minha empresa
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void enterExplicitDemoSandbox()}
                      >
                        Explorar demonstração
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setConfirmResetOpen(true)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restaurar base local
                    </Button>
                  </div>
                </div>
              )}
            </Panel>
          )}
        </div>
      </div>

      <ConfirmModal
        open={confirmResetOpen}
        title="Restaurar ambiente local"
        description="Esta ação limpa os dados salvos no navegador e restaura o ambiente demonstrativo inicial. Deseja continuar?"
        confirmLabel="Restaurar agora"
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => {
          setConfirmResetOpen(false);
          void resetDemoEnvironment();
        }}
      />
    </div>
  );
};

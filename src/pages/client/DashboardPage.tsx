import React, { useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowRight,
  ArrowUpCircle,
  CheckCircle2,
  FlaskConical,
  Info,
  Loader2,
  UserPlus,
  X,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import { useIdempotentSubmission } from '../../hooks/useIdempotentSubmission';
import { IdempotentSubmissionController } from '../../services/financial/idempotencyController';
import { resolveSystemColor } from '../../config/onboardingOptions';
import {
  buildYearlyMonthlySeries,
  calculatePeriodFinancialSummary,
  deriveTransactionStatus,
  generateFinancialAlerts,
  getTransactionRemainingAmount,
} from '../../services/financial/financialCalculationService';
import { formatCpfCnpjMask, formatDateBR, formatPercent } from '../../domain/formatters';
import {
  Button,
  EmptyState,
  FieldLabel,
  inputClassName,
  KpiCard,
  Modal,
  Panel,
  SegmentedControl,
  StatusLabel,
} from '../../components/ui/Primitives';
import { PaymentMethod, TransactionStatus } from '../../types/domain';

type QuickModalType = 'receita' | 'despesa' | 'cliente' | null;

const PAYMENT_METHODS: PaymentMethod[] = [
  'Pix',
  'Boleto',
  'Transferência',
  'Cartão de Crédito',
  'Cartão de Débito',
  'Dinheiro',
];

export const DashboardPage: React.FC = () => {
  const {
    workspace,
    periodRange,
    isViewingDemoSandbox,
    isSupabaseMode,
    setActiveClientModule,
    enterExplicitDemoSandbox,
    addTransaction,
    reconcileIdempotentOperation,
    settleTransaction,
    addCustomer,
    dismissWelcomeNotice,
  } = useApp();

  const { hideFinancialValues, money, moneyCompact, signedMoney } = useCurrencyDisplay();

  const [chartBasis, setChartBasis] = useState<'competencia' | 'caixa'>('competencia');
  const [quickModal, setQuickModal] = useState<QuickModalType>(null);

  // Quick Transaction Form State
  const todayIso = new Date().toISOString().slice(0, 10);
  const [txDesc, setTxDesc] = useState('');
  const [txAmount, setTxAmount] = useState('');
  const [txCategory, setTxCategory] = useState('');
  const [txDate, setTxDate] = useState(todayIso);
  const [txDueDate, setTxDueDate] = useState(todayIso);
  const [txStatus, setTxStatus] = useState<TransactionStatus>('pago');
  const [txMethod, setTxMethod] = useState<PaymentMethod>('Pix');
  const [txBucket, setTxBucket] = useState<'comercio' | 'servicos'>('servicos');

  // Quick Customer Form State
  const [custName, setCustName] = useState('');
  const [custDocType, setCustDocType] = useState<'CPF' | 'CNPJ'>('CNPJ');
  const [custDocNumber, setCustDocNumber] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmittingCustomer, setIsSubmittingCustomer] = useState(false);
  const customerSubmitLockRef = useRef(false);

  const quickTxSubmit = useIdempotentSubmission('quick-tx');
  const settleControllersRef = useRef<Map<string, IdempotentSubmissionController>>(new Map());
  const [settlingTxIds, setSettlingTxIds] = useState<Record<string, boolean>>({});

  const company = workspace?.company;
  const transactions = workspace?.transactions ?? [];
  const customers = workspace?.customers ?? [];

  const summary = useMemo(() => {
    if (!company) return null;
    return calculatePeriodFinancialSummary(company, transactions, periodRange);
  }, [company, transactions, periodRange]);

  const monthlySeries = useMemo(() => {
    if (!company) return [];
    return buildYearlyMonthlySeries(company, transactions, periodRange.referenceYear);
  }, [company, transactions, periodRange.referenceYear]);

  const alerts = useMemo(() => {
    if (!company || !summary) return [];
    return generateFinancialAlerts(
      company,
      transactions,
      summary,
      todayIso,
      hideFinancialValues
    );
  }, [company, transactions, summary, todayIso, hideFinancialValues]);

  const recentTransactions = useMemo(
    () =>
      transactions
        .filter((t) => t.status !== 'cancelado')
        .sort((a, b) => (b.settlementDate || b.date).localeCompare(a.settlementDate || a.date))
        .slice(0, 6),
    [transactions]
  );

  const upcomingDueItems = useMemo(
    () =>
      transactions
        .filter((t) => {
          if (t.status === 'cancelado') return false;
          return getTransactionRemainingAmount(t) > 0;
        })
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, 6),
    [transactions]
  );

  if (!company || !summary) {
    return (
      <Panel>
        <EmptyState
          title="Nenhuma empresa selecionada"
          description="Configure ou selecione uma empresa MEI para acompanhar seus indicadores."
          actionLabel="Ir para Configurações"
          onAction={() => setActiveClientModule('configuracoes')}
        />
      </Panel>
    );
  }

  const brandColor = resolveSystemColor(company.primaryColor).hex;
  const isFreshCompany = summary.activeTransactionCount === 0;
  const showWelcomeNotice =
    isFreshCompany && !isViewingDemoSandbox && !company.preferences?.welcomeNoticeDismissed;
  const yearParams = summary.fiscalParametersForYear;
  const limitUsageCapped = Math.min(100, Math.max(0, summary.annualLimitUsagePercent));
  const isNearLimit = summary.annualLimitUsagePercent >= yearParams.alertThresholdPercent;

  const closeQuickModal = () => {
    if (quickTxSubmit.isSubmitting || isSubmittingCustomer) return;
    quickTxSubmit.reset();
    setQuickModal(null);
  };

  const openQuickModal = (type: QuickModalType) => {
    quickTxSubmit.reset();
    setFormError(null);
    if (type === 'receita' || type === 'despesa') {
      setTxDesc('');
      setTxAmount('');
      setTxCategory(type === 'receita' ? 'Prestação de Serviços' : 'Despesas Operacionais');
      setTxDate(todayIso);
      setTxDueDate(todayIso);
      setTxStatus('pago');
      setTxMethod('Pix');
      setTxBucket(company.activityType === 'comercio' ? 'comercio' : 'servicos');
    } else if (type === 'cliente') {
      setCustName('');
      setCustDocType('CNPJ');
      setCustDocNumber('');
      setCustPhone('');
      setCustEmail('');
    }
    setQuickModal(type);
  };

  const handleQuickTxSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (quickModal !== 'receita' && quickModal !== 'despesa') return;
    setFormError(null);

    const numericAmount = Number(txAmount);
    if (!txDesc.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError('Informe a descrição e um valor maior que zero.');
      return;
    }

    const txPayload = {
      type: quickModal,
      description: txDesc.trim(),
      category:
        txCategory.trim() ||
        (quickModal === 'receita' ? 'Prestação de Serviços' : 'Despesas Operacionais'),
      amount: numericAmount,
      date: txDate,
      dueDate: txDueDate || txDate,
      settlementDate: txStatus === 'pago' ? txDate : undefined,
      status: txStatus,
      paymentMethod: txMethod,
      activityBucket: quickModal === 'receita' ? txBucket : undefined,
      isDemoData: company.isDemoData,
    };

    try {
      const res = await quickTxSubmit.submit(
        txPayload,
        (idempotencyKey) => addTransaction(txPayload, idempotencyKey),
        {
          reconcile: (key) => reconcileIdempotentOperation('create_transaction', key),
        }
      );
      if (!res.skipped) {
        setQuickModal(null);
      }
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Não foi possível registrar o lançamento. Tente novamente.'
      );
    }
  };

  const handleQuickCustomerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (customerSubmitLockRef.current) return;
    setFormError(null);
    if (!custName.trim()) {
      setFormError('Informe o nome do cliente.');
      return;
    }
    customerSubmitLockRef.current = true;
    setIsSubmittingCustomer(true);
    try {
      await addCustomer({
        name: custName.trim(),
        documentType: custDocType,
        documentNumber: custDocNumber.trim() || 'Não informado',
        email: custEmail.trim(),
        phone: custPhone.trim(),
        city: company.city ? `${company.city}${company.state ? ` - ${company.state}` : ''}` : '',
        status: 'ativo',
        totalBilled: 0,
        isDemoData: company.isDemoData,
      });
      setQuickModal(null);
    } finally {
      customerSubmitLockRef.current = false;
      setIsSubmittingCustomer(false);
    }
  };

  const handleInlineSettle = async (txId: string, remainingAmount: number) => {
    let controller = settleControllersRef.current.get(txId);
    if (!controller) {
      controller = new IdempotentSubmissionController('dash-settle');
      settleControllersRef.current.set(txId, controller);
    }
    if (controller.isInFlight()) return;

    setSettlingTxIds((prev) => ({ ...prev, [txId]: true }));
    try {
      await controller.execute(
        { txId, remainingAmount, date: todayIso },
        async (idempotencyKey) => {
          const ok = await settleTransaction(txId, { settlementDate: todayIso, idempotencyKey });
          if (!ok) {
            throw new Error('Falha na baixa rápida');
          }
          return true;
        },
        {
          reconcile: async (key) => {
            const outcome = await reconcileIdempotentOperation('record_settlement', key);
            return outcome.state === 'completed'
              ? { state: 'completed', value: true }
              : outcome;
          },
        }
      );
    } catch {
      // Preserva a chave idempotente do lançamento para nova tentativa segura
    } finally {
      setSettlingTxIds((prev) => {
        const next = { ...prev };
        delete next[txId];
        return next;
      });
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Cabeçalho do Dashboard + Ações Rápidas */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between pb-3.5 border-b border-slate-200">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Dashboard
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-500">
            Período selecionado: <span className="font-medium text-slate-700">{periodRange.label}</span>
          </p>
        </div>

        {/* Ações rápidas (Nova receita, Nova despesa, Novo cliente) */}
        <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openQuickModal('receita')}
            className="h-10 sm:h-9 px-2.5 sm:px-3.5 inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-white bg-[#16A34A] hover:bg-green-700 transition-colors whitespace-nowrap"
          >
            <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
            <span>Nova receita</span>
          </button>
          <button
            type="button"
            onClick={() => openQuickModal('despesa')}
            className="h-10 sm:h-9 px-2.5 sm:px-3.5 inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-white bg-[#DC2626] hover:bg-red-700 transition-colors whitespace-nowrap"
          >
            <ArrowDownCircle className="h-3.5 w-3.5 shrink-0" />
            <span>Nova despesa</span>
          </button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-10 sm:h-9 px-2.5 sm:px-3.5"
            onClick={() => openQuickModal('cliente')}
          >
            <UserPlus className="h-3.5 w-3.5 shrink-0" />
            <span>Novo cliente</span>
          </Button>
        </div>
      </div>

      {/* Aviso de boas-vindas dispensável e ocultado automaticamente após a primeira movimentação */}
      {showWelcomeNotice && (
        <Panel className="bg-white">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Sua empresa está configurada e pronta para começar
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Nenhum lançamento fictício foi inserido. Seu saldo inicial de{' '}
                <strong className="text-slate-900 tabular-nums">
                  {money(summary.openingBalance)}
                </strong>{' '}
                (ref. {formatDateBR(summary.openingBalanceDate)}) compõe apenas o caixa disponível e
                nunca entra como receita ou crescimento. Assim que você registrar a primeira
                movimentação, este aviso será ocultado automaticamente.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button size="sm" onClick={() => openQuickModal('receita')}>
                Lançar primeira receita
              </Button>
              {!isSupabaseMode && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void enterExplicitDemoSandbox()}
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  Ver exemplo demonstrativo
                </Button>
              )}
              <button
                type="button"
                onClick={() => void dismissWelcomeNotice()}
                aria-label="Dispensar aviso de boas-vindas"
                title="Dispensar aviso"
                className="h-9 px-2.5 inline-flex items-center gap-1 rounded-lg text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors"
              >
                <X className="h-3.5 w-3.5" />
                <span>Dispensar</span>
              </button>
            </div>
          </div>
        </Panel>
      )}

      {/* 6 Indicadores Principais adaptados para 1920, 1440, 1366, 768, 390 e 360px */}
      <section aria-label="Indicadores financeiros principais">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-3">
          <KpiCard
            label="Saldo disponível"
            value={money(summary.availableBalance)}
            subtext={`Base em ${formatDateBR(summary.openingBalanceDate)}`}
            tone={summary.availableBalance < 0 ? 'expense' : 'primary'}
          />
          <KpiCard
            label="Receitas do período"
            value={money(summary.periodBilling)}
            subtext={`Recebido em caixa: ${money(summary.periodCashReceipts)}`}
            tone="revenue"
          />
          <KpiCard
            label="Despesas do período"
            value={money(summary.periodRegisteredExpenses)}
            subtext={`Pago em caixa: ${money(summary.periodCashPayments)}`}
            tone="expense"
          />
          <KpiCard
            label="Resultado financeiro"
            value={money(summary.periodAccrualResult)}
            subtext={`Caixa do período: ${money(summary.periodCashResult)}`}
            tone={summary.periodAccrualResult >= 0 ? 'revenue' : 'expense'}
          />
          <KpiCard
            label="Contas a receber"
            value={money(summary.receivablesOpen)}
            subtext={
              summary.receivablesOverdue > 0
                ? `${summary.receivablesOpenCount} em aberto · ${money(summary.receivablesOverdue)} vencido`
                : `${summary.receivablesOpenCount} ${summary.receivablesOpenCount === 1 ? 'título em aberto' : 'títulos em aberto'}`
            }
          />
          <KpiCard
            label="Contas a pagar"
            value={money(summary.payablesOpen)}
            subtext={
              summary.payablesOverdue > 0
                ? `${summary.payablesOpenCount} em aberto · ${money(summary.payablesOverdue)} vencido`
                : `${summary.payablesOpenCount} ${summary.payablesOpenCount === 1 ? 'conta em aberto' : 'contas em aberto'}`
            }
            tone={summary.payablesOverdue > 0 ? 'expense' : summary.payablesOpen > 0 ? 'warning' : 'default'}
          />
        </div>
      </section>

      {/* Alertas Financeiros Relevantes */}
      {alerts.length > 0 && (
        <section aria-label="Alertas financeiros relevantes">
          <Panel padding="none">
            <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">Alertas financeiros</h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {alerts.length} {alerts.length === 1 ? 'atenção identificada' : 'atenções identificadas'}
              </span>
            </div>
            <ul className="divide-y divide-slate-200">
              {alerts.map((alert) => {
                const isCritical = alert.severity === 'critical';
                const isWarning = alert.severity === 'warning';
                return (
                  <li
                    key={alert.id}
                    className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {isCritical || isWarning ? (
                        <AlertTriangle
                          className={`h-4 w-4 mt-0.5 shrink-0 ${
                            isCritical ? 'text-[#DC2626]' : 'text-amber-600'
                          }`}
                        />
                      ) : (
                        <Info className="h-4 w-4 mt-0.5 shrink-0 text-[var(--color-brand-primary)]" />
                      )}
                      <div className="min-w-0">
                        <div
                          className={`text-sm font-semibold ${
                            isCritical
                              ? 'text-[#DC2626]'
                              : isWarning
                                ? 'text-amber-800'
                                : 'text-slate-900'
                          }`}
                        >
                          {alert.title}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">{alert.description}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveClientModule(alert.actionModule)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-primary)] hover:underline whitespace-nowrap self-start sm:self-center shrink-0"
                    >
                      {alert.actionLabel}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </section>
      )}

      {/* Acompanhamento do Faturamento Anual (competência, sem inventar teto 2027) */}
      <Panel>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Acompanhamento do faturamento anual ({periodRange.referenceYear})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Faturamento por competência (exclui saldo inicial, transferências internas e cancelados)
              {' · '}
              {yearParams.isOfficiallyValidated
                ? `Parâmetro oficial (${yearParams.officialSource || yearParams.referenceYear})`
                : `Parâmetro configurável (${yearParams.referenceYear}) — sujeito à validação oficial`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveClientModule('faturamento-anual')}
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-primary)] hover:underline whitespace-nowrap self-start sm:self-auto"
          >
            Detalhar e ajustar referência
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <div className="font-bold text-slate-900 tabular-nums">
              {money(summary.annualBilling)}
              <span className="font-normal text-slate-500 text-xs ml-1.5">
                de {money(summary.annualProportionalLimit)}{' '}
                {summary.annualProportionalLimit < summary.annualLimitReference
                  ? '(referência proporcional)'
                  : '(referência configurável)'}
              </span>
            </div>
            <div
              className={`text-xs font-semibold tabular-nums ${
                summary.annualLimitUsagePercent >= 100
                  ? 'text-[#DC2626]'
                  : isNearLimit
                    ? 'text-amber-700'
                    : 'text-slate-700'
              }`}
            >
              {formatPercent(summary.annualLimitUsagePercent)} · Restante:{' '}
              {money(summary.annualRemainingReference)}
            </div>
          </div>

          <div
            className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden"
            role="progressbar"
            aria-valuenow={Math.round(summary.annualLimitUsagePercent)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Percentual utilizado do parâmetro configurável de faturamento anual"
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${limitUsageCapped}%`,
                backgroundColor:
                  summary.annualLimitUsagePercent >= 100
                    ? '#DC2626'
                    : isNearLimit
                      ? '#D97706'
                      : brandColor,
              }}
            />
          </div>
        </div>
      </Panel>

      {/* Gráficos: Comparativo Receitas x Despesas + Evolução do Saldo Financeiro */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Gráfico comparativo */}
        <Panel>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Comparativo de receitas e despesas ({periodRange.referenceYear})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {chartBasis === 'competencia'
                  ? 'Faturamento e despesas registradas por competência'
                  : 'Recebimentos e pagamentos efetivados no caixa'}
              </p>
            </div>
            <SegmentedControl
              value={chartBasis}
              onChange={(v) => setChartBasis(v as 'competencia' | 'caixa')}
              options={[
                { value: 'competencia', label: 'Competência' },
                { value: 'caixa', label: 'Caixa' },
              ]}
            />
          </div>

          {isFreshCompany ? (
            <EmptyState
              title="Sem movimentações no gráfico"
              description="Assim que você lançar receitas ou despesas, o comparativo mensal será gerado automaticamente."
              actionLabel="Nova receita"
              onAction={() => openQuickModal('receita')}
            />
          ) : (
            <>
              <div className="flex items-center gap-4 text-xs text-slate-600 mb-2">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#16A34A]" aria-hidden="true" />
                  {chartBasis === 'competencia' ? 'Faturamento' : 'Recebimentos'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#DC2626]" aria-hidden="true" />
                  {chartBasis === 'competencia' ? 'Despesas registradas' : 'Pagamentos'}
                </span>
              </div>

              <div className="h-[230px] sm:h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlySeries}
                    margin={{ top: 6, right: 6, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                    <XAxis
                      dataKey="label"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickFormatter={(v: number) => moneyCompact(v)}
                    />
                    <Tooltip
                      formatter={(value, name) => {
                        const val = Number(Array.isArray(value) ? value[0] : value ?? 0);
                        const labelMap: Record<string, string> = {
                          faturamento: 'Faturamento',
                          despesasRegistradas: 'Despesas registradas',
                          recebimentos: 'Recebimentos efetivos',
                          pagamentos: 'Pagamentos efetivos',
                        };
                        return [money(val), labelMap[String(name)] ?? String(name)];
                      }}
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #E2E8F0',
                        fontSize: '12px',
                      }}
                    />
                    <Bar
                      dataKey={chartBasis === 'competencia' ? 'faturamento' : 'recebimentos'}
                      fill="#16A34A"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={20}
                    />
                    <Bar
                      dataKey={chartBasis === 'competencia' ? 'despesasRegistradas' : 'pagamentos'}
                      fill="#DC2626"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={20}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </Panel>

        {/* Evolução do saldo financeiro */}
        <Panel>
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Evolução do saldo financeiro ({periodRange.referenceYear})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Saldo de caixa a partir de {formatDateBR(summary.openingBalanceDate)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveClientModule('fluxo-caixa')}
              className="text-xs font-medium text-[var(--color-brand-primary)] hover:underline whitespace-nowrap shrink-0"
            >
              Ver fluxo de caixa
            </button>
          </div>

          {isFreshCompany ? (
            <EmptyState
              title="Evolução aguardando movimentações liquidadas"
              description={`Saldo inicial de referência: ${money(summary.openingBalance)} em ${formatDateBR(summary.openingBalanceDate)}. O saldo inicial não representa crescimento financeiro; a curva será exibida após o primeiro recebimento ou pagamento.`}
              actionLabel="Ir para Fluxo de caixa"
              onAction={() => setActiveClientModule('fluxo-caixa')}
            />
          ) : (
            <div className="h-[254px] sm:h-[284px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={monthlySeries}
                  margin={{ top: 6, right: 6, left: -12, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickFormatter={(v: number) => moneyCompact(v)}
                  />
                  <Tooltip
                    formatter={(value) => [
                      money(Number(Array.isArray(value) ? value[0] : value ?? 0)),
                      'Saldo de caixa',
                    ]}
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="saldoCaixa"
                    stroke={brandColor}
                    strokeWidth={2}
                    fill={brandColor}
                    fillOpacity={0.09}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </section>

      {/* Movimentações Recentes + Próximos Vencimentos */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel padding="none">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Movimentações recentes</h2>
              <p className="text-xs text-slate-500">Últimos registros ativos de receitas e despesas</p>
            </div>
            <button
              type="button"
              onClick={() => setActiveClientModule('fluxo-caixa')}
              className="text-xs font-medium text-[var(--color-brand-primary)] hover:underline whitespace-nowrap"
            >
              Ver extrato
            </button>
          </div>

          {recentTransactions.length === 0 ? (
            <EmptyState
              title="Nenhuma movimentação registrada"
              description="Comece lançando uma receita ou despesa para acompanhar o histórico financeiro."
              actionLabel="Nova receita"
              onAction={() => openQuickModal('receita')}
            />
          ) : (
            <ul className="divide-y divide-slate-200">
              {recentTransactions.map((tx) => (
                <li
                  key={tx.id}
                  className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      {tx.description}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="truncate">{tx.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatDateBR(tx.date)}</span>
                      <span aria-hidden="true">·</span>
                      <StatusLabel status={tx.status} />
                    </div>
                  </div>
                  <div
                    className={`text-sm font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                      tx.type === 'receita' ? 'text-[#16A34A]' : 'text-[#DC2626]'
                    }`}
                  >
                    {signedMoney(tx.amount, tx.type === 'receita' ? '+' : '-')}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel padding="none">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Próximos vencimentos</h2>
              <p className="text-xs text-slate-500">Contas a receber e a pagar em aberto</p>
            </div>
            <div className="flex items-center gap-2.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveClientModule('contas-receber')}
                className="font-medium text-[var(--color-brand-primary)] hover:underline"
              >
                Receber
              </button>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={() => setActiveClientModule('contas-pagar')}
                className="font-medium text-[var(--color-brand-primary)] hover:underline"
              >
                Pagar
              </button>
            </div>
          </div>

          {upcomingDueItems.length === 0 ? (
            <EmptyState
              title="Nenhum vencimento pendente"
              description="Contas futuras a receber ou a pagar aparecerão aqui ordenadas pela data de vencimento."
              actionLabel="Nova despesa"
              onAction={() => openQuickModal('despesa')}
            />
          ) : (
            <ul className="divide-y divide-slate-200">
              {upcomingDueItems.map((tx) => {
                const remaining = getTransactionRemainingAmount(tx);
                const derivedStatus = deriveTransactionStatus(tx, todayIso);
                return (
                  <li
                    key={tx.id}
                    className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {tx.description}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                        <span>{tx.type === 'receita' ? 'A receber' : 'A pagar'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">Vence {formatDateBR(tx.dueDate)}</span>
                        <span aria-hidden="true">·</span>
                        <StatusLabel status={derivedStatus} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span
                        className={`text-sm font-semibold tabular-nums whitespace-nowrap ${
                          tx.type === 'receita' ? 'text-[#16A34A]' : 'text-[#DC2626]'
                        }`}
                      >
                        {money(remaining)}
                      </span>
                      <button
                        type="button"
                        disabled={Boolean(settlingTxIds[tx.id])}
                        onClick={() => void handleInlineSettle(tx.id, remaining)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-[var(--color-brand-primary)] hover:text-[var(--color-brand-primary)] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                      >
                        {settlingTxIds[tx.id] ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        {settlingTxIds[tx.id]
                          ? 'Processando...'
                          : tx.type === 'receita'
                            ? 'Receber'
                            : 'Pagar'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </section>

      {/* Modais de Ações Rápidas (Receita / Despesa / Cliente) */}
      <Modal
        open={quickModal === 'receita' || quickModal === 'despesa'}
        title={quickModal === 'receita' ? 'Nova receita' : 'Nova despesa'}
        description={`Lançamento rápido para ${company.tradeName}`}
        onClose={closeQuickModal}
      >
        <form onSubmit={(e) => void handleQuickTxSubmit(e)} className="space-y-3.5">
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
              {formError}
            </div>
          )}

          <FieldLabel htmlFor="qtx-desc" label="Descrição *">
            <input
              id="qtx-desc"
              type="text"
              value={txDesc}
              onChange={(e) => setTxDesc(e.target.value)}
              placeholder={
                quickModal === 'receita'
                  ? 'Ex.: Prestação de serviço ou venda'
                  : 'Ex.: Fornecedor, aluguel ou material'
              }
              className={inputClassName}
            />
          </FieldLabel>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="qtx-amount" label="Valor (R$) *">
              <input
                id="qtx-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={txAmount}
                onChange={(e) => setTxAmount(e.target.value)}
                placeholder="0,00"
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
            <FieldLabel htmlFor="qtx-status" label="Situação">
              <select
                id="qtx-status"
                value={txStatus}
                onChange={(e) => setTxStatus(e.target.value as TransactionStatus)}
                className={inputClassName}
              >
                <option value="pago">
                  {quickModal === 'receita' ? 'Recebido (entra no caixa)' : 'Pago (sai do caixa)'}
                </option>
                <option value="pendente">Em aberto (competência / futuro)</option>
                <option value="atrasado">Vencido</option>
              </select>
            </FieldLabel>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="qtx-date" label="Data de competência">
              <input
                id="qtx-date"
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
            <FieldLabel htmlFor="qtx-due" label="Data de vencimento">
              <input
                id="qtx-due"
                type="date"
                value={txDueDate}
                onChange={(e) => setTxDueDate(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="qtx-cat" label="Categoria">
              <input
                id="qtx-cat"
                type="text"
                value={txCategory}
                onChange={(e) => setTxCategory(e.target.value)}
                className={inputClassName}
              />
            </FieldLabel>
            <FieldLabel htmlFor="qtx-method" label="Forma de pagamento">
              <select
                id="qtx-method"
                value={txMethod}
                onChange={(e) => setTxMethod(e.target.value as PaymentMethod)}
                className={inputClassName}
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm} value={pm}>
                    {pm}
                  </option>
                ))}
              </select>
            </FieldLabel>
          </div>

          {quickModal === 'receita' && (
            <FieldLabel htmlFor="qtx-bucket" label="Natureza fiscal">
              <select
                id="qtx-bucket"
                value={txBucket}
                onChange={(e) => setTxBucket(e.target.value as 'comercio' | 'servicos')}
                className={inputClassName}
              >
                <option value="servicos">Prestação de serviços</option>
                <option value="comercio">Comércio / venda de produtos</option>
              </select>
            </FieldLabel>
          )}

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={quickTxSubmit.isSubmitting}
              onClick={closeQuickModal}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              loading={quickTxSubmit.isSubmitting}
              loadingLabel="Salvando..."
            >
              Salvar lançamento
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={quickModal === 'cliente'}
        title="Novo cliente"
        description={`Cadastro rápido (${customers.length} clientes atuais)`}
        onClose={closeQuickModal}
      >
        <form onSubmit={(e) => void handleQuickCustomerSubmit(e)} className="space-y-3.5">
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
              {formError}
            </div>
          )}

          <FieldLabel htmlFor="qcust-name" label="Nome completo ou razão social *">
            <input
              id="qcust-name"
              type="text"
              value={custName}
              onChange={(e) => setCustName(e.target.value)}
              placeholder="Ex.: Padaria Central Ltda"
              className={inputClassName}
            />
          </FieldLabel>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FieldLabel htmlFor="qcust-type" label="Documento">
              <select
                id="qcust-type"
                value={custDocType}
                onChange={(e) => {
                  const next = e.target.value as 'CPF' | 'CNPJ';
                  setCustDocType(next);
                  setCustDocNumber(formatCpfCnpjMask(custDocNumber, next));
                }}
                className={inputClassName}
              >
                <option value="CNPJ">CNPJ</option>
                <option value="CPF">CPF</option>
              </select>
            </FieldLabel>
            <div className="sm:col-span-2">
              <FieldLabel htmlFor="qcust-num" label="CPF / CNPJ (opcional)">
                <input
                  id="qcust-num"
                  type="text"
                  value={custDocNumber}
                  onChange={(e) => setCustDocNumber(formatCpfCnpjMask(e.target.value, custDocType))}
                  placeholder={custDocType === 'CNPJ' ? '00.000.000/0001-00' : '000.000.000-00'}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="qcust-phone" label="Telefone / WhatsApp">
              <input
                id="qcust-phone"
                type="text"
                value={custPhone}
                onChange={(e) => setCustPhone(e.target.value)}
                placeholder="(11) 99999-0000"
                className={inputClassName}
              />
            </FieldLabel>
            <FieldLabel htmlFor="qcust-email" label="E-mail">
              <input
                id="qcust-email"
                type="email"
                value={custEmail}
                onChange={(e) => setCustEmail(e.target.value)}
                placeholder="contato@cliente.com.br"
                className={inputClassName}
              />
            </FieldLabel>
          </div>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={isSubmittingCustomer}
              onClick={closeQuickModal}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              loading={isSubmittingCustomer}
              loadingLabel="Cadastrando..."
            >
              Cadastrar cliente
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

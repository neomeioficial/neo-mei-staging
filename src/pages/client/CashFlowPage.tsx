import React, { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileText } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import { resolveSystemColor } from '../../config/onboardingOptions';
import {
  buildCashFlowSeries,
  buildCashLedgerMovements,
  calculatePeriodFinancialSummary,
  CashFlowGranularity,
} from '../../services/financial/financialCalculationService';
import { exportRowsToCsv, exportStructuredReportToPdf } from '../../services/export/exportService';
import { formatBRL, formatDateBR } from '../../domain/formatters';
import {
  Button,
  EmptyState,
  KpiCard,
  PageHeader,
  PaginationBar,
  Panel,
  SegmentedControl,
  inputClassName,
} from '../../components/ui/Primitives';

const PAGE_SIZE = 12;

export const CashFlowPage: React.FC = () => {
  const { workspace, periodRange, notify } = useApp();
  const { money, moneyCompact, signedMoney } = useCurrencyDisplay();

  const [granularity, setGranularity] = useState<CashFlowGranularity>('mensal');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [typeFilter, setTypeFilter] = useState<'todos' | 'receita' | 'despesa'>('todos');
  const [showProjected, setShowProjected] = useState<boolean>(true);
  const [page, setPage] = useState(1);

  const company = workspace?.company;
  const transactions = workspace?.transactions ?? [];

  const categories = useMemo(
    () =>
      Array.from(new Set(transactions.map((t) => t.category).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      ),
    [transactions]
  );

  const summary = useMemo(() => {
    if (!company) return null;
    return calculatePeriodFinancialSummary(company, transactions, periodRange);
  }, [company, periodRange, transactions]);

  const cashSeries = useMemo(() => {
    if (!company) return [];
    return buildCashFlowSeries(company, transactions, granularity, periodRange, categoryFilter);
  }, [categoryFilter, company, granularity, periodRange, transactions]);

  const movements = useMemo(
    () =>
      buildCashLedgerMovements(transactions, {
        includeProjected: showProjected,
        categoryFilter,
        typeFilter,
      }),
    [categoryFilter, showProjected, transactions, typeFilter]
  );

  const projectedTotals = useMemo(() => {
    let projIn = 0;
    let projOut = 0;
    for (const p of cashSeries) {
      projIn += p.projetadoEntradas;
      projOut += p.projetadoSaidas;
    }
    return { projIn, projOut };
  }, [cashSeries]);

  const paginatedMovements = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return movements.slice(start, start + PAGE_SIZE);
  }, [movements, page]);

  if (!company || !summary) return null;

  const brandColor = resolveSystemColor(company.primaryColor).hex;
  const todayIso = new Date().toISOString().slice(0, 10);

  const handleExportCsv = () => {
    const headers = [
      'Data',
      'Situação',
      'Tipo',
      'Descrição',
      'Categoria',
      'Forma Pagamento',
      'Valor (R$)',
      'Observação',
    ];
    const rows = movements.map((m) => [
      formatDateBR(m.date),
      m.isProjected ? 'Projetado' : m.isReversal ? 'Estorno realizado' : 'Realizado',
      m.type === 'receita' ? 'Entrada' : 'Saída',
      m.description,
      m.category,
      m.paymentMethod,
      (m.type === 'receita' ? (m.isReversal ? -m.amount : m.amount) : m.isReversal ? m.amount : -m.amount)
        .toFixed(2)
        .replace('.', ','),
      m.reason || '',
    ]);
    exportRowsToCsv(`neo-mei-fluxo-caixa-${granularity}-${todayIso}.csv`, headers, rows);
    notify('Fluxo de caixa exportado em CSV', 'success');
  };

  const handleExportPdf = () => {
    exportStructuredReportToPdf({
      title: 'Relatório de Fluxo de Caixa',
      subtitle: `Visão ${granularity} · Diferenciação entre realizado e projetado`,
      company,
      filterSummary: `Período: ${periodRange.label} · Categoria: ${categoryFilter === 'todas' ? 'Todas' : categoryFilter} · Projeções: ${showProjected ? 'Incluídas' : 'Ocultas'}`,
      kpis: [
        { label: 'Saldo inicial (ref.)', value: formatBRL(summary.openingBalance) },
        { label: 'Saldo realizado atual', value: formatBRL(summary.availableBalance) },
        { label: 'Entradas realizadas (período)', value: formatBRL(summary.periodCashReceipts) },
        { label: 'Saídas realizadas (período)', value: formatBRL(summary.periodCashPayments) },
      ],
      headers: ['Data', 'Situação', 'Tipo', 'Descrição', 'Categoria', 'Valor'],
      rows: movements.map((m) => [
        formatDateBR(m.date),
        m.isProjected ? 'Projetado' : m.isReversal ? 'Estorno' : 'Realizado',
        m.type === 'receita' ? 'Entrada' : 'Saída',
        m.description,
        m.category,
        `${m.type === 'receita' ? (m.isReversal ? '-' : '+') : m.isReversal ? '+' : '-'} ${formatBRL(m.amount)}`,
      ]),
    });
    notify('Impressão / PDF de Fluxo de Caixa preparada', 'success');
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Fluxo de caixa"
        description="Acompanhe entradas e saídas efetivadas no caixa separadas claramente das projeções futuras."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </Button>
            <Button size="sm" onClick={handleExportPdf}>
              <FileText className="h-3.5 w-3.5" />
              Exportar PDF
            </Button>
          </>
        }
      />

      {/* Indicadores */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard
          label="Saldo inicial"
          value={money(summary.openingBalance)}
          subtext={`Ref. ${formatDateBR(summary.openingBalanceDate)}`}
        />
        <KpiCard
          label="Entradas realizadas"
          value={money(summary.periodCashReceipts)}
          subtext={periodRange.shortLabel}
          tone="revenue"
        />
        <KpiCard
          label="Saídas realizadas"
          value={money(summary.periodCashPayments)}
          subtext={periodRange.shortLabel}
          tone="expense"
        />
        <KpiCard
          label="Saldo acumulado"
          value={money(summary.availableBalance)}
          subtext="Caixa efetivo atual"
          tone={summary.availableBalance >= 0 ? 'primary' : 'expense'}
        />
        <KpiCard
          label="Entradas projetadas"
          value={money(projectedTotals.projIn)}
          subtext="Contas a receber abertas"
        />
        <KpiCard
          label="Saídas projetadas"
          value={money(projectedTotals.projOut)}
          subtext="Contas a pagar abertas"
          tone={projectedTotals.projOut > 0 ? 'warning' : 'default'}
        />
      </div>

      {/* Controles de granularidade e filtros */}
      <Panel padding="sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedControl
              value={granularity}
              onChange={(v) => setGranularity(v as CashFlowGranularity)}
              options={[
                { value: 'diario', label: 'Diário' },
                { value: 'mensal', label: 'Mensal' },
                { value: 'anual', label: 'Anual' },
              ]}
            />

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={showProjected}
                onChange={(e) => {
                  setShowProjected(e.target.checked);
                  setPage(1);
                }}
                className="h-3.5 w-3.5 rounded border-slate-300"
              />
              <span>Exibir valores projetados</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full lg:w-auto lg:min-w-[360px]">
            <select
              aria-label="Filtrar por categoria"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className={inputClassName}
            >
              <option value="todas">Todas as categorias</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por tipo de movimentação"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as 'todos' | 'receita' | 'despesa');
                setPage(1);
              }}
              className={inputClassName}
            >
              <option value="todos">Entradas e saídas</option>
              <option value="receita">Somente entradas</option>
              <option value="despesa">Somente saídas</option>
            </select>
          </div>
        </div>
      </Panel>

      {/* Gráfico Realizado vs Projetado */}
      <Panel>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Evolução do fluxo de caixa ({granularity})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Linha sólida indica saldo realizado em caixa; linha tracejada indica saldo projetado com vencimentos em aberto.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#16A34A]" aria-hidden="true" />
              Entradas realizadas
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#DC2626]" aria-hidden="true" />
              Saídas realizadas
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-0.5 w-3.5"
                style={{ backgroundColor: brandColor }}
                aria-hidden="true"
              />
              Saldo realizado
            </span>
            {showProjected && (
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-0.5 w-3.5 border-t-2 border-dashed border-slate-500"
                  aria-hidden="true"
                />
                Saldo projetado
              </span>
            )}
          </div>
        </div>

        {summary.activeTransactionCount === 0 ? (
          <EmptyState
            title="Sem movimentações no fluxo de caixa"
            description={`Saldo inicial de referência: ${money(summary.openingBalance)}. Registre recebimentos ou pagamentos para visualizar a evolução.`}
          />
        ) : (
          <div className="h-[260px] sm:h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={cashSeries} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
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
                    const num = Number(Array.isArray(value) ? value[0] : value ?? 0);
                    const map: Record<string, string> = {
                      realizadoEntradas: 'Entradas realizadas',
                      realizadoSaidas: 'Saídas realizadas',
                      projetadoEntradas: 'Entradas projetadas',
                      projetadoSaidas: 'Saídas projetadas',
                      saldoRealizado: 'Saldo realizado',
                      saldoProjetado: 'Saldo projetado',
                    };
                    return [money(num), map[String(name)] ?? String(name)];
                  }}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="realizadoEntradas" fill="#16A34A" radius={[3, 3, 0, 0]} maxBarSize={18} />
                <Bar dataKey="realizadoSaidas" fill="#DC2626" radius={[3, 3, 0, 0]} maxBarSize={18} />
                {showProjected && (
                  <Bar
                    dataKey="projetadoEntradas"
                    fill="#86EFAC"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={14}
                  />
                )}
                {showProjected && (
                  <Bar
                    dataKey="projetadoSaidas"
                    fill="#FCA5A5"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={14}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="saldoRealizado"
                  stroke={brandColor}
                  strokeWidth={2.2}
                  dot={false}
                />
                {showProjected && (
                  <Line
                    type="monotone"
                    dataKey="saldoProjetado"
                    stroke="#64748B"
                    strokeWidth={1.8}
                    strokeDasharray="5 4"
                    dot={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      {/* Extrato Consolidado */}
      <Panel padding="none">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Extrato consolidado de caixa</h2>
            <p className="text-xs text-slate-500">
              Movimentações liquidadas, estornos com justificativa e {showProjected ? 'lançamentos projetados em aberto' : 'projeções ocultas'}.
            </p>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {movements.length} evento(s)
          </span>
        </div>

        {paginatedMovements.length === 0 ? (
          <EmptyState
            title="Nenhum evento no extrato"
            description="Não há movimentações para os filtros selecionados."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[720px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Data</th>
                    <th className="py-2.5 px-3">Descrição</th>
                    <th className="py-2.5 px-3">Categoria</th>
                    <th className="py-2.5 px-3">Forma</th>
                    <th className="py-2.5 px-3">Natureza</th>
                    <th className="py-2.5 px-4 text-right">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {paginatedMovements.map((m) => {
                    const isPositive =
                      (m.type === 'receita' && !m.isReversal) ||
                      (m.type === 'despesa' && m.isReversal);
                    return (
                      <tr
                        key={m.id}
                        className={`hover:bg-slate-50/70 transition-colors ${
                          m.isProjected ? 'bg-slate-50/40' : ''
                        }`}
                      >
                        <td className="py-2.5 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {formatDateBR(m.date)}
                        </td>
                        <td className="py-2.5 px-3 max-w-[280px]">
                          <div className="font-medium text-slate-900 truncate">{m.description}</div>
                          {m.reason && (
                            <div className="text-xs text-slate-500 truncate">
                              Motivo: {m.reason}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                          {m.category}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                          {m.paymentMethod}
                        </td>
                        <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                          {m.isProjected ? (
                            <span className="text-slate-500 font-medium">Projetado</span>
                          ) : m.isReversal ? (
                            <span className="text-amber-700 font-medium">Estorno realizado</span>
                          ) : (
                            <span className="text-slate-900 font-medium">Realizado</span>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-semibold tabular-nums whitespace-nowrap ${
                            m.isProjected
                              ? 'text-slate-600'
                              : isPositive
                                ? 'text-[#16A34A]'
                                : 'text-[#DC2626]'
                          }`}
                        >
                          {signedMoney(m.amount, isPositive ? '+' : '-')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar
              page={page}
              pageSize={PAGE_SIZE}
              totalItems={movements.length}
              onPageChange={setPage}
            />
          </>
        )}
      </Panel>
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Download, FileText, Settings2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import { resolveSystemColor } from '../../config/onboardingOptions';
import { calculateAnnualRevenueReport } from '../../services/financial/financialCalculationService';
import { exportRowsToCsv, exportStructuredReportToPdf } from '../../services/export/exportService';
import { formatBRL, formatPercent } from '../../domain/formatters';
import {
  Button,
  KpiCard,
  PageHeader,
  Panel,
  SegmentedControl,
} from '../../components/ui/Primitives';

const EXERCISE_YEARS = [2025, 2026, 2027];

export const AnnualRevenuePage: React.FC = () => {
  const { workspace, setActiveClientModule, notify } = useApp();
  const { money, moneyCompact } = useCurrencyDisplay();

  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(
    EXERCISE_YEARS.includes(currentYear) ? currentYear : 2026
  );

  const company = workspace?.company;
  const transactions = workspace?.transactions ?? [];
  const todayIso = new Date().toISOString().slice(0, 10);

  const report = useMemo(() => {
    if (!company) return null;
    return calculateAnnualRevenueReport(company, transactions, selectedYear, todayIso);
  }, [company, selectedYear, todayIso, transactions]);

  if (!company || !report) return null;

  const brandColor = resolveSystemColor(company.primaryColor).hex;
  const isNearLimit = report.usagePercent >= report.parameters.alertThresholdPercent;
  const isOverLimit = report.usagePercent >= 100;
  const progressCapped = Math.min(100, Math.max(0, report.usagePercent));

  const handleExportCsv = () => {
    exportRowsToCsv(
      `neo-mei-faturamento-anual-${selectedYear}.csv`,
      ['Mês', 'Comércio (R$)', 'Serviços (R$)', 'Faturamento Total (R$)', 'Recebido em Caixa (R$)'],
      report.monthly.map((m) => [
        `${m.label}/${selectedYear}`,
        m.comercio.toFixed(2).replace('.', ','),
        m.servicos.toFixed(2).replace('.', ','),
        m.faturamento.toFixed(2).replace('.', ','),
        m.recebimentos.toFixed(2).replace('.', ','),
      ])
    );
    notify(`Faturamento anual ${selectedYear} exportado em CSV`, 'success');
  };

  const handleExportPdf = () => {
    exportStructuredReportToPdf({
      title: `Faturamento Anual MEI — Exercício ${selectedYear}`,
      subtitle: report.parameters.isOfficiallyValidated
        ? `Parâmetro oficial: ${report.parameters.officialSource || selectedYear}`
        : `Parâmetro configurável (${selectedYear}) — sujeito à validação oficial`,
      company,
      filterSummary: `Exercício: ${selectedYear} · Critério: Competência (exclui saldo inicial, transferências internas e cancelados)`,
      kpis: [
        { label: 'Faturamento acumulado', value: formatBRL(report.accumulatedBilling) },
        {
          label: report.isProportional ? 'Limite proporcional (ref.)' : 'Limite anual (ref.)',
          value: formatBRL(report.effectiveLimit),
        },
        { label: 'Percentual utilizado', value: formatPercent(report.usagePercent) },
        { label: 'Projeção anual', value: formatBRL(report.projectedAnnualBilling) },
      ],
      headers: ['Mês', 'Comércio', 'Serviços', 'Faturamento Total', 'Recebido em Caixa'],
      rows: report.monthly.map((m) => [
        `${m.label}/${selectedYear}`,
        formatBRL(m.comercio),
        formatBRL(m.servicos),
        formatBRL(m.faturamento),
        formatBRL(m.recebimentos),
      ]),
    });
    notify('Relatório PDF de faturamento preparado', 'success');
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Faturamento anual"
        description="Acompanhe a receita bruta mensal e acumulada por exercício, com limite configurável, limite proporcional e projeção."
        actions={
          <>
            <SegmentedControl
              value={String(selectedYear)}
              onChange={(v) => setSelectedYear(Number(v))}
              options={EXERCISE_YEARS.map((y) => ({ value: String(y), label: String(y) }))}
            />
            <Button variant="secondary" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5" />
              CSV
            </Button>
            <Button size="sm" onClick={handleExportPdf}>
              <FileText className="h-3.5 w-3.5" />
              PDF
            </Button>
          </>
        }
      />

      {/* Aviso de transparência sobre parâmetros versionados por ano */}
      <Panel padding="sm" className="bg-slate-50/70">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-700">
          <div>
            <strong className="text-slate-900">
              Parâmetro do exercício {selectedYear}:
            </strong>{' '}
            {report.parameters.isOfficiallyValidated
              ? `Validado (${report.parameters.officialSource || 'referência oficial'}).`
              : `Referência configurável (${report.parameters.officialSource || 'não validado oficialmente'}). O sistema não inventa regras oficiais para 2027.`}{' '}
            Saldo inicial, transferências internas e lançamentos cancelados são automaticamente excluídos.
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setActiveClientModule('configuracoes')}
          >
            <Settings2 className="h-3.5 w-3.5" />
            Ajustar parâmetros
          </Button>
        </div>
      </Panel>

      {/* Alertas de proximidade ou ultrapassagem */}
      {(isNearLimit || isOverLimit) && (
        <Panel padding="sm" className={isOverLimit ? 'border-red-300 bg-red-50/60' : 'border-amber-300 bg-amber-50/60'}>
          <div className="flex items-start gap-2.5 text-xs">
            <AlertTriangle
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                isOverLimit ? 'text-[#DC2626]' : 'text-amber-700'
              }`}
            />
            <div>
              <div className={`font-bold ${isOverLimit ? 'text-[#DC2626]' : 'text-amber-900'}`}>
                {isOverLimit
                  ? `Faturamento acumulado atingiu ${formatPercent(report.usagePercent)} da referência configurada para ${selectedYear}`
                  : `Atenção: faturamento acumulado em ${formatPercent(report.usagePercent)} da referência de ${selectedYear}`}
              </div>
              <p className="text-slate-700 mt-0.5">
                Acompanhe o ritmo mensal e consulte um profissional contábil caso haja previsão de ultrapassar o limite legal vigente para o exercício.
              </p>
            </div>
          </div>
        </Panel>
      )}

      {/* Indicadores */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard
          label="Faturamento acumulado"
          value={money(report.accumulatedBilling)}
          subtext={`Competência ${selectedYear}`}
          tone="revenue"
        />
        <KpiCard
          label={report.isProportional ? 'Limite proporcional' : 'Limite anual (ref.)'}
          value={money(report.effectiveLimit)}
          subtext={
            report.isProportional
              ? `Abertura mês ${report.parameters.proportionalStartMonth} · Cheio: ${money(report.annualReferenceLimit)}`
              : `Referência ${selectedYear}`
          }
        />
        <KpiCard
          label="Percentual utilizado"
          value={formatPercent(report.usagePercent)}
          subtext={`Alerta em ${report.parameters.alertThresholdPercent}%`}
          tone={isOverLimit ? 'expense' : isNearLimit ? 'warning' : 'primary'}
        />
        <KpiCard
          label="Saldo restante"
          value={money(report.remainingAmount)}
          subtext="Até o parâmetro de referência"
        />
        <KpiCard
          label="Projeção anual"
          value={money(report.projectedAnnualBilling)}
          subtext={`Média: ${money(report.averageMonthlyBilling)}/mês`}
          tone={report.projectedAnnualBilling > report.effectiveLimit ? 'warning' : 'default'}
        />
        <KpiCard
          label="Recebido em caixa"
          value={money(report.accumulatedCashReceipts)}
          subtext={`Com. ${money(report.commerceBilling)} · Serv. ${money(report.servicesBilling)}`}
        />
      </div>

      {/* Barra de progresso do teto */}
      <Panel>
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <div className="font-bold text-slate-900">
            Progresso frente ao parâmetro de {selectedYear}
          </div>
          <div className="text-xs font-semibold tabular-nums text-slate-700">
            {money(report.accumulatedBilling)} de {money(report.effectiveLimit)} ({formatPercent(report.usagePercent)})
          </div>
        </div>
        <div className="mt-2.5 h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${progressCapped}%`,
              backgroundColor: isOverLimit ? '#DC2626' : isNearLimit ? '#D97706' : brandColor,
            }}
          />
        </div>
      </Panel>

      {/* Gráfico mensal */}
      <Panel>
        <div className="mb-3">
          <h2 className="text-sm font-bold text-slate-900">
            Faturamento mensal por atividade ({selectedYear})
          </h2>
          <p className="text-xs text-slate-500">
            Separação por Comércio e Serviços para facilitar a declaração anual (DASN-SIMEI).
          </p>
        </div>
        <div className="h-[250px] sm:h-[280px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={report.monthly} margin={{ top: 6, right: 6, left: -10, bottom: 0 }}>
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
                formatter={(value, name) => [
                  money(Number(Array.isArray(value) ? value[0] : value ?? 0)),
                  String(name) === 'comercio' ? 'Comércio' : 'Serviços',
                ]}
                contentStyle={{
                  borderRadius: '8px',
                  border: '1px solid #E2E8F0',
                  fontSize: '12px',
                }}
              />
              <Bar dataKey="servicos" stackId="a" fill={brandColor} radius={[0, 0, 0, 0]} maxBarSize={24} />
              <Bar dataKey="comercio" stackId="a" fill="#16A34A" radius={[3, 3, 0, 0]} maxBarSize={24} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {/* Tabela mensal */}
      <Panel padding="none">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">Demonstrativo mensal ({selectedYear})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[620px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-500">
                <th className="py-2.5 px-4">Competência</th>
                <th className="py-2.5 px-3 text-right">Comércio</th>
                <th className="py-2.5 px-3 text-right">Serviços</th>
                <th className="py-2.5 px-3 text-right">Faturamento total</th>
                <th className="py-2.5 px-4 text-right">Recebido em caixa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {report.monthly.map((m) => (
                <tr key={m.monthKey} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-medium text-slate-900">
                    {m.label}/{selectedYear}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                    {money(m.comercio)}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                    {money(m.servicos)}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900">
                    {money(m.faturamento)}
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums text-[#16A34A]">
                    {money(m.recebimentos)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                <td className="py-2.5 px-4">Total {selectedYear}</td>
                <td className="py-2.5 px-3 text-right tabular-nums">
                  {money(report.commerceBilling)}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums">
                  {money(report.servicesBilling)}
                </td>
                <td className="py-2.5 px-3 text-right tabular-nums">
                  {money(report.accumulatedBilling)}
                </td>
                <td className="py-2.5 px-4 text-right tabular-nums text-[#16A34A]">
                  {money(report.accumulatedCashReceipts)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
    </div>
  );
};

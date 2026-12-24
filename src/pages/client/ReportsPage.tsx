import React, { useMemo, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import {
  buildCashLedgerMovements,
  calculateAnnualRevenueReport,
  calculateCustomerFinancialProfile,
  calculateExpenseBreakdownByCategory,
  calculateIrpfSupportSummary,
  calculatePeriodFinancialSummary,
  deriveTransactionStatus,
  getTransactionPaidAmount,
  getTransactionRemainingAmount,
  isDateInRange,
} from '../../services/financial/financialCalculationService';
import {
  exportRowsToCsv,
  exportStructuredReportToPdf,
  formatCsvMoney,
} from '../../services/export/exportService';
import { formatBRL, formatDateBR, formatPercent } from '../../domain/formatters';
import {
  Button,
  EmptyState,
  KpiCard,
  PageHeader,
  Panel,
  inputClassName,
} from '../../components/ui/Primitives';

type ReportId =
  | 'receitas'
  | 'despesas'
  | 'fluxo-caixa'
  | 'contas-receber'
  | 'contas-pagar'
  | 'resultado-financeiro'
  | 'faturamento-anual'
  | 'clientes'
  | 'fiscal'
  | 'apoio-irpf'
  | 'resumo-contador';

const REPORT_CATALOG: Array<{ id: ReportId; label: string; group: string; description: string }> = [
  { id: 'receitas', label: 'Receitas', group: 'Financeiro', description: 'Vendas e serviços faturados com valores recebidos e pendentes.' },
  { id: 'despesas', label: 'Despesas', group: 'Financeiro', description: 'Despesas registradas, fornecedores, categorias e pagamentos.' },
  { id: 'fluxo-caixa', label: 'Fluxo de caixa', group: 'Financeiro', description: 'Extrato de entradas, saídas efetivas, estornos e projeções.' },
  { id: 'contas-receber', label: 'Contas a receber', group: 'Financeiro', description: 'Saldos pendentes, parciais e vencidos a receber de clientes.' },
  { id: 'contas-pagar', label: 'Contas a pagar', group: 'Financeiro', description: 'Obrigações abertas, vencimentos próximos e contas vencidas.' },
  { id: 'resultado-financeiro', label: 'Resultado financeiro', group: 'Gerencial', description: 'Comparativo de receitas, despesas e resultado (competência e caixa).' },
  { id: 'faturamento-anual', label: 'Faturamento anual', group: 'Fiscal', description: 'Receita bruta mensal por comércio e serviços frente ao limite de referência.' },
  { id: 'clientes', label: 'Clientes', group: 'Comercial', description: 'Histórico consolidado de compras, recebidos e inadimplência por cliente.' },
  { id: 'fiscal', label: 'Fiscal (DAS e obrigações)', group: 'Fiscal', description: 'Controle de guias DAS, competências, vencimentos e quitações.' },
  { id: 'apoio-irpf', label: 'Apoio ao IRPF', group: 'Fiscal', description: 'Consolidação anual do MEI, retiradas do titular e checklists para IRPF.' },
  { id: 'resumo-contador', label: 'Resumo para contador', group: 'Contábil', description: 'Pacote executivo anual integrando faturamento, despesas, caixa, DAS e IRPF.' },
];

interface BuiltReportData {
  kpis: Array<{ label: string; value: string; rawValue: string }>;
  headers: string[];
  rows: string[][];
  csvHeaders?: string[];
  csvRows?: string[][];
  filtersSummary: string;
}

export const ReportsPage: React.FC = () => {
  const { workspace, periodRange, notify } = useApp();
  const { money } = useCurrencyDisplay();

  const [selectedReport, setSelectedReport] = useState<ReportId>('resultado-financeiro');
  const [selectedYear, setSelectedYear] = useState<number>(periodRange.referenceYear);
  const [scope, setScope] = useState<'period' | 'year' | 'all'>('year');
  const [statusFilter, setStatusFilter] = useState<string>('ativos');

  const company = workspace?.company;
  const transactions = workspace?.transactions ?? [];
  const customers = workspace?.customers ?? [];
  const obligations = workspace?.obligations ?? [];
  const irpfRecords = workspace?.irpfRecords ?? {};
  const todayIso = new Date().toISOString().slice(0, 10);

  const reportDef = REPORT_CATALOG.find((r) => r.id === selectedReport) ?? REPORT_CATALOG[0];

  const built: BuiltReportData | null = useMemo(() => {
    if (!company) return null;

    const filterByDate = (iso: string) => {
      if (scope === 'all') return true;
      if (scope === 'period') return isDateInRange(iso, periodRange.startDate, periodRange.endDate);
      return iso.startsWith(String(selectedYear));
    };

    const filterByStatus = (status: string) => {
      if (statusFilter === 'todos') return true;
      if (statusFilter === 'ativos') return status !== 'cancelado';
      return status === statusFilter;
    };

    const scopeLabel =
      scope === 'period'
        ? periodRange.label
        : scope === 'year'
          ? `Exercício ${selectedYear}`
          : 'Todo o histórico';

    const annual = calculateAnnualRevenueReport(company, transactions, selectedYear, todayIso);
    const periodSummary = calculatePeriodFinancialSummary(company, transactions, periodRange, todayIso);
    const irpf = calculateIrpfSupportSummary(company, transactions, irpfRecords[selectedYear], selectedYear);

    if (selectedReport === 'receitas' || selectedReport === 'despesas') {
      const type = selectedReport === 'receitas' ? 'receita' : 'despesa';
      const list = transactions.filter((t) => {
        if (t.type !== type) return false;
        const st = deriveTransactionStatus(t, todayIso);
        return filterByDate(t.date) && filterByStatus(st);
      });
      const total = list.reduce((s, t) => s + t.amount, 0);
      const paid = list.reduce((s, t) => s + getTransactionPaidAmount(t), 0);
      const pending = list.reduce((s, t) => s + getTransactionRemainingAmount(t), 0);

      return {
        filtersSummary: `${scopeLabel} · Status: ${statusFilter}`,
        kpis: [
          { label: 'Registros', value: String(list.length), rawValue: String(list.length) },
          { label: 'Total bruto', value: money(total), rawValue: formatBRL(total) },
          { label: type === 'receita' ? 'Recebido' : 'Pago', value: money(paid), rawValue: formatBRL(paid) },
          { label: 'Pendente', value: money(pending), rawValue: formatBRL(pending) },
        ],
        headers: ['Competência', 'Vencimento', 'Descrição', 'Categoria', 'Total', 'Liquidado', 'Status'],
        rows: list.map((t) => [
          formatDateBR(t.date),
          formatDateBR(t.dueDate),
          t.description,
          t.category,
          formatBRL(t.amount),
          formatBRL(getTransactionPaidAmount(t)),
          deriveTransactionStatus(t, todayIso),
        ]),
        csvHeaders: ['Competência', 'Vencimento', 'Descrição', 'Categoria', 'Total (R$)', 'Liquidado (R$)', 'Status'],
        csvRows: list.map((t) => [
          formatDateBR(t.date),
          formatDateBR(t.dueDate),
          t.description,
          t.category,
          formatCsvMoney(t.amount),
          formatCsvMoney(getTransactionPaidAmount(t)),
          deriveTransactionStatus(t, todayIso),
        ]),
      };
    }

    if (selectedReport === 'contas-receber' || selectedReport === 'contas-pagar') {
      const type = selectedReport === 'contas-receber' ? 'receita' : 'despesa';
      const list = transactions.filter((t) => {
        if (t.type !== type || t.status === 'cancelado') return false;
        const rem = getTransactionRemainingAmount(t);
        if (rem <= 0) return false;
        return filterByDate(t.dueDate);
      });
      const sorted = [...list].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      const openTotal = list.reduce((s, t) => s + getTransactionRemainingAmount(t), 0);
      const overdueTotal = list
        .filter((t) => t.dueDate < todayIso)
        .reduce((s, t) => s + getTransactionRemainingAmount(t), 0);

      return {
        filtersSummary: `${scopeLabel} · Somente saldos em aberto`,
        kpis: [
          { label: 'Títulos abertos', value: String(list.length), rawValue: String(list.length) },
          { label: 'Total em aberto', value: money(openTotal), rawValue: formatBRL(openTotal) },
          { label: 'Total vencido', value: money(overdueTotal), rawValue: formatBRL(overdueTotal) },
          { label: 'A vencer', value: money(Math.max(0, openTotal - overdueTotal)), rawValue: formatBRL(Math.max(0, openTotal - overdueTotal)) },
        ],
        headers: ['Vencimento', 'Descrição', type === 'receita' ? 'Cliente' : 'Fornecedor', 'Valor Total', 'Saldo Aberto', 'Situação'],
        rows: sorted.map((t) => [
          formatDateBR(t.dueDate),
          t.description,
          (type === 'receita' ? t.customerName : t.supplierName) || '—',
          formatBRL(t.amount),
          formatBRL(getTransactionRemainingAmount(t)),
          deriveTransactionStatus(t, todayIso),
        ]),
        csvHeaders: ['Vencimento', 'Descrição', type === 'receita' ? 'Cliente' : 'Fornecedor', 'Valor Total (R$)', 'Saldo Aberto (R$)', 'Situação'],
        csvRows: sorted.map((t) => [
          formatDateBR(t.dueDate),
          t.description,
          (type === 'receita' ? t.customerName : t.supplierName) || '',
          formatCsvMoney(t.amount),
          formatCsvMoney(getTransactionRemainingAmount(t)),
          deriveTransactionStatus(t, todayIso),
        ]),
      };
    }

    if (selectedReport === 'fluxo-caixa') {
      const startDate = scope === 'period' ? periodRange.startDate : scope === 'year' ? `${selectedYear}-01-01` : undefined;
      const endDate = scope === 'period' ? periodRange.endDate : scope === 'year' ? `${selectedYear}-12-31` : undefined;
      const moves = buildCashLedgerMovements(transactions, {
        includeProjected: true,
        startDate,
        endDate,
      });
      const realIn = moves
        .filter((m) => !m.isProjected && m.type === 'receita')
        .reduce((s, m) => s + (m.isReversal ? -m.amount : m.amount), 0);
      const realOut = moves
        .filter((m) => !m.isProjected && m.type === 'despesa')
        .reduce((s, m) => s + (m.isReversal ? -m.amount : m.amount), 0);

      return {
        filtersSummary: `${scopeLabel} · Realizado e projetado`,
        kpis: [
          { label: 'Saldo inicial (ref.)', value: money(periodSummary.openingBalance), rawValue: formatBRL(periodSummary.openingBalance) },
          { label: 'Entradas realizadas', value: money(Math.max(0, realIn)), rawValue: formatBRL(Math.max(0, realIn)) },
          { label: 'Saídas realizadas', value: money(Math.max(0, realOut)), rawValue: formatBRL(Math.max(0, realOut)) },
          { label: 'Saldo disponível atual', value: money(periodSummary.availableBalance), rawValue: formatBRL(periodSummary.availableBalance) },
        ],
        headers: ['Data', 'Situação', 'Tipo', 'Descrição', 'Categoria', 'Valor'],
        rows: moves.map((m) => [
          formatDateBR(m.date),
          m.isProjected ? 'Projetado' : m.isReversal ? 'Estorno' : 'Realizado',
          m.type === 'receita' ? 'Entrada' : 'Saída',
          m.description,
          m.category,
          formatBRL(m.amount),
        ]),
        csvHeaders: ['Data', 'Situação', 'Tipo', 'Descrição', 'Categoria', 'Valor (R$)'],
        csvRows: moves.map((m) => {
          const signedAmount =
            m.type === 'receita'
              ? m.isReversal
                ? -m.amount
                : m.amount
              : m.isReversal
                ? m.amount
                : -m.amount;
          return [
            formatDateBR(m.date),
            m.isProjected ? 'Projetado' : m.isReversal ? 'Estorno' : 'Realizado',
            m.type === 'receita' ? 'Entrada' : 'Saída',
            m.description,
            m.category,
            formatCsvMoney(signedAmount),
          ];
        }),
      };
    }

    if (selectedReport === 'resultado-financeiro') {
      const expBreakdown = calculateExpenseBreakdownByCategory(transactions, 'competencia', {
        startDate: `${selectedYear}-01-01`,
        endDate: `${selectedYear}-12-31`,
      });
      const yearExpenses = annual.monthly.reduce((s, m) => s + m.despesasRegistradas, 0);
      const yearResult = annual.accumulatedBilling - yearExpenses;
      const yearCashPayments = annual.monthly.reduce((s, m) => s + m.pagamentos, 0);
      const yearCashResult = annual.accumulatedCashReceipts - yearCashPayments;

      return {
        filtersSummary: `Exercício ${selectedYear} · Competência vs Caixa`,
        kpis: [
          { label: 'Receitas (competência)', value: money(annual.accumulatedBilling), rawValue: formatBRL(annual.accumulatedBilling) },
          { label: 'Despesas (competência)', value: money(yearExpenses), rawValue: formatBRL(yearExpenses) },
          { label: 'Resultado competência', value: money(yearResult), rawValue: formatBRL(yearResult) },
          { label: 'Resultado caixa', value: money(yearCashResult), rawValue: formatBRL(yearCashResult) },
        ],
        headers: ['Mês', 'Faturamento', 'Despesas Reg.', 'Result. Competência', 'Recebimentos', 'Pagamentos', 'Result. Caixa'],
        rows: [
          ...annual.monthly.map((m) => [
            `${m.label}/${selectedYear}`,
            formatBRL(m.faturamento),
            formatBRL(m.despesasRegistradas),
            formatBRL(m.resultadoCompetencia),
            formatBRL(m.recebimentos),
            formatBRL(m.pagamentos),
            formatBRL(m.resultadoCaixa),
          ]),
          ...(expBreakdown.length > 0
            ? [
                [
                  'Maior categoria de despesa',
                  expBreakdown[0].category,
                  formatBRL(expBreakdown[0].amount),
                  formatPercent(expBreakdown[0].sharePercent),
                  '—',
                  '—',
                  '—',
                ],
              ]
            : []),
        ],
        csvHeaders: [
          'Mês',
          'Faturamento (R$)',
          'Despesas Reg. (R$)',
          'Result. Competência (R$)',
          'Recebimentos (R$)',
          'Pagamentos (R$)',
          'Result. Caixa (R$)',
        ],
        csvRows: [
          ...annual.monthly.map((m) => [
            `${m.label}/${selectedYear}`,
            formatCsvMoney(m.faturamento),
            formatCsvMoney(m.despesasRegistradas),
            formatCsvMoney(m.resultadoCompetencia),
            formatCsvMoney(m.recebimentos),
            formatCsvMoney(m.pagamentos),
            formatCsvMoney(m.resultadoCaixa),
          ]),
          ...(expBreakdown.length > 0
            ? [
                [
                  'Maior categoria de despesa',
                  expBreakdown[0].category,
                  formatCsvMoney(expBreakdown[0].amount),
                  formatPercent(expBreakdown[0].sharePercent),
                  '',
                  '',
                  '',
                ],
              ]
            : []),
        ],
      };
    }

    if (selectedReport === 'faturamento-anual') {
      return {
        filtersSummary: `Exercício ${selectedYear} · Limite de referência configurável`,
        kpis: [
          { label: 'Faturamento acumulado', value: money(annual.accumulatedBilling), rawValue: formatBRL(annual.accumulatedBilling) },
          { label: 'Limite de referência', value: money(annual.effectiveLimit), rawValue: formatBRL(annual.effectiveLimit) },
          { label: 'Utilizado', value: formatPercent(annual.usagePercent), rawValue: formatPercent(annual.usagePercent) },
          { label: 'Projeção anual', value: money(annual.projectedAnnualBilling), rawValue: formatBRL(annual.projectedAnnualBilling) },
        ],
        headers: ['Competência', 'Comércio', 'Serviços', 'Total Faturado', 'Recebido em Caixa'],
        rows: annual.monthly.map((m) => [
          `${m.label}/${selectedYear}`,
          formatBRL(m.comercio),
          formatBRL(m.servicos),
          formatBRL(m.faturamento),
          formatBRL(m.recebimentos),
        ]),
        csvHeaders: ['Competência', 'Comércio (R$)', 'Serviços (R$)', 'Total Faturado (R$)', 'Recebido em Caixa (R$)'],
        csvRows: annual.monthly.map((m) => [
          `${m.label}/${selectedYear}`,
          formatCsvMoney(m.comercio),
          formatCsvMoney(m.servicos),
          formatCsvMoney(m.faturamento),
          formatCsvMoney(m.recebimentos),
        ]),
      };
    }

    if (selectedReport === 'clientes') {
      const profiles = customers.map((c) => calculateCustomerFinancialProfile(c, transactions, todayIso));
      const totalBought = profiles.reduce((s, p) => s + p.totalPurchased, 0);
      const totalPend = profiles.reduce((s, p) => s + p.pendingBalance, 0);
      const delinquent = profiles.filter((p) => p.isDelinquent).length;

      return {
        filtersSummary: `Carteira completa (${customers.length} clientes)`,
        kpis: [
          { label: 'Clientes', value: String(customers.length), rawValue: String(customers.length) },
          { label: 'Total comprado', value: money(totalBought), rawValue: formatBRL(totalBought) },
          { label: 'Saldo pendente', value: money(totalPend), rawValue: formatBRL(totalPend) },
          { label: 'Inadimplentes', value: String(delinquent), rawValue: String(delinquent) },
        ],
        headers: ['Cliente', 'Documento', 'Comprado', 'Recebido', 'Pendente', 'Situação'],
        rows: profiles.map((p) => [
          p.customer.name,
          p.customer.documentNumber,
          formatBRL(p.totalPurchased),
          formatBRL(p.totalReceived),
          formatBRL(p.pendingBalance),
          p.isDelinquent ? 'Inadimplente' : p.customer.status === 'ativo' ? 'Regular' : 'Inativo',
        ]),
        csvHeaders: ['Cliente', 'Documento', 'Comprado (R$)', 'Recebido (R$)', 'Pendente (R$)', 'Situação'],
        csvRows: profiles.map((p) => [
          p.customer.name,
          p.customer.documentNumber,
          formatCsvMoney(p.totalPurchased),
          formatCsvMoney(p.totalReceived),
          formatCsvMoney(p.pendingBalance),
          p.isDelinquent ? 'Inadimplente' : p.customer.status === 'ativo' ? 'Regular' : 'Inativo',
        ]),
      };
    }

    if (selectedReport === 'fiscal') {
      const list = obligations.filter(
        (o) => (o.year ?? Number(o.competence.slice(-4))) === selectedYear || o.dueDate.startsWith(String(selectedYear))
      );
      const paidSum = list.filter((o) => o.status === 'pago').reduce((s, o) => s + o.estimatedAmount, 0);
      const pendSum = list.filter((o) => o.status !== 'pago').reduce((s, o) => s + o.estimatedAmount, 0);

      return {
        filtersSummary: `Exercício ${selectedYear} · Guias DAS e obrigações`,
        kpis: [
          { label: 'Obrigações', value: String(list.length), rawValue: String(list.length) },
          { label: 'Total pago', value: money(paidSum), rawValue: formatBRL(paidSum) },
          { label: 'Total pendente', value: money(pendSum), rawValue: formatBRL(pendSum) },
          { label: 'Limite ref. ano', value: money(annual.effectiveLimit), rawValue: formatBRL(annual.effectiveLimit) },
        ],
        headers: ['Obrigação', 'Competência', 'Vencimento', 'Valor', 'Status', 'Pago em'],
        rows: list.map((o) => [
          o.title,
          o.competence,
          formatDateBR(o.dueDate),
          formatBRL(o.estimatedAmount),
          o.status,
          o.paidAt ? formatDateBR(o.paidAt) : '—',
        ]),
        csvHeaders: ['Obrigação', 'Competência', 'Vencimento', 'Valor (R$)', 'Status', 'Pago em'],
        csvRows: list.map((o) => [
          o.title,
          o.competence,
          formatDateBR(o.dueDate),
          formatCsvMoney(o.estimatedAmount),
          o.status,
          o.paidAt ? formatDateBR(o.paidAt) : '',
        ]),
      };
    }

    if (selectedReport === 'apoio-irpf') {
      return {
        filtersSummary: `Ano-base ${selectedYear} · Organização auxiliar para IRPF`,
        kpis: [
          { label: 'Receitas CNPJ', value: money(irpf.annualRevenues), rawValue: formatBRL(irpf.annualRevenues) },
          { label: 'Despesas CNPJ', value: money(irpf.registeredExpenses), rawValue: formatBRL(irpf.registeredExpenses) },
          { label: 'Resultado estimado', value: money(irpf.estimatedMeiProfit), rawValue: formatBRL(irpf.estimatedMeiProfit) },
          { label: 'Retiradas titular', value: money(irpf.ownerWithdrawals), rawValue: formatBRL(irpf.ownerWithdrawals) },
        ],
        headers: ['Indicador de Apoio ao IRPF', 'Valor / Posição'],
        rows: [
          ['Receita Comércio (competência)', formatBRL(irpf.commerceRevenues)],
          ['Receita Serviços (competência)', formatBRL(irpf.servicesRevenues)],
          ['Receita Bruta Total CNPJ', formatBRL(irpf.annualRevenues)],
          ['Despesas Operacionais Registradas', formatBRL(irpf.registeredExpenses)],
          ['Resultado Estimado (Receitas − Despesas)', formatBRL(irpf.estimatedMeiProfit)],
          ['Retiradas do Titular Informadas', formatBRL(irpf.ownerWithdrawals)],
          ['Distribuição de Lucros Informada', formatBRL(irpf.profitDistributions)],
          ['Escrituração Contábil Formal', irpf.hasFormalAccounting ? 'Sim' : 'Não'],
          [
            'Estimativa Parcela Isenta / Tributável',
            irpf.calculationsEnabled
              ? `Isenta: ${formatBRL(irpf.estimatedExemptShare ?? 0)} | Tributável: ${formatBRL(irpf.estimatedTaxableShare ?? 0)}`
              : `Desabilitada (${irpf.disabledReason})`,
          ],
        ],
        csvHeaders: ['Indicador de Apoio ao IRPF', 'Valor (R$) / Posição'],
        csvRows: [
          ['Receita Comércio (competência)', formatCsvMoney(irpf.commerceRevenues)],
          ['Receita Serviços (competência)', formatCsvMoney(irpf.servicesRevenues)],
          ['Receita Bruta Total CNPJ', formatCsvMoney(irpf.annualRevenues)],
          ['Despesas Operacionais Registradas', formatCsvMoney(irpf.registeredExpenses)],
          ['Resultado Estimado (Receitas − Despesas)', formatCsvMoney(irpf.estimatedMeiProfit)],
          ['Retiradas do Titular Informadas', formatCsvMoney(irpf.ownerWithdrawals)],
          ['Distribuição de Lucros Informada', formatCsvMoney(irpf.profitDistributions)],
          ['Escrituração Contábil Formal', irpf.hasFormalAccounting ? 'Sim' : 'Não'],
          [
            'Estimativa Parcela Isenta (R$)',
            irpf.calculationsEnabled
              ? formatCsvMoney(irpf.estimatedExemptShare ?? 0)
              : `Desabilitada (${irpf.disabledReason})`,
          ],
          [
            'Estimativa Parcela Tributável (R$)',
            irpf.calculationsEnabled
              ? formatCsvMoney(irpf.estimatedTaxableShare ?? 0)
              : `Desabilitada (${irpf.disabledReason})`,
          ],
        ],
      };
    }

    // resumo-contador
    const dasPaidCount = obligations.filter(
      (o) =>
        o.category === 'DAS' &&
        o.status === 'pago' &&
        ((o.year ?? Number(o.competence.slice(-4))) === selectedYear || o.dueDate.startsWith(String(selectedYear)))
    ).length;

    return {
      filtersSummary: `Pacote Executivo para Contador · Exercício ${selectedYear}`,
      kpis: [
        { label: 'Faturamento anual', value: money(annual.accumulatedBilling), rawValue: formatBRL(annual.accumulatedBilling) },
        { label: 'Despesas anuais', value: money(irpf.registeredExpenses), rawValue: formatBRL(irpf.registeredExpenses) },
        { label: 'Resultado estimado', value: money(irpf.estimatedMeiProfit), rawValue: formatBRL(irpf.estimatedMeiProfit) },
        { label: 'Saldo caixa atual', value: money(periodSummary.availableBalance), rawValue: formatBRL(periodSummary.availableBalance) },
      ],
      headers: ['Seção', 'Indicador', 'Valor / Referência'],
      rows: [
        ['Identificação', 'Empresa / CNPJ', `${company.legalName} (${company.cnpj || 'Não informado'})`],
        ['Identificação', 'Atividade / CNAE', company.cnaeDescription || company.businessSegment || 'Não informado'],
        ['Faturamento', 'Comércio (competência)', formatBRL(annual.commerceBilling)],
        ['Faturamento', 'Serviços (competência)', formatBRL(annual.servicesBilling)],
        ['Faturamento', 'Total Anual (exclui saldo inicial e cancelados)', formatBRL(annual.accumulatedBilling)],
        ['Faturamento', 'Limite de referência configurado', `${formatBRL(annual.effectiveLimit)} (${formatPercent(annual.usagePercent)})`],
        ['Despesas e Resultado', 'Total de despesas registradas', formatBRL(irpf.registeredExpenses)],
        ['Despesas e Resultado', 'Resultado operacional estimado', formatBRL(irpf.estimatedMeiProfit)],
        ['Caixa', 'Saldo inicial (ref.)', `${formatBRL(periodSummary.openingBalance)} em ${formatDateBR(periodSummary.openingBalanceDate)}`],
        ['Caixa', 'Saldo disponível atual', formatBRL(periodSummary.availableBalance)],
        ['Caixa', 'Contas a receber em aberto', formatBRL(periodSummary.receivablesOpen)],
        ['Caixa', 'Contas a pagar em aberto', formatBRL(periodSummary.payablesOpen)],
        ['Fiscal', `Guias DAS pagas em ${selectedYear}`, `${dasPaidCount} guia(s)`],
        ['Apoio IRPF', 'Retiradas do titular / Lucros distribuídos', `${formatBRL(irpf.ownerWithdrawals)} / ${formatBRL(irpf.profitDistributions)}`],
        ['Apoio IRPF', 'Escrituração contábil formal', irpf.hasFormalAccounting ? 'Sim' : 'Não'],
      ],
      csvHeaders: ['Seção', 'Indicador', 'Valor (R$) / Referência'],
      csvRows: [
        ['Identificação', 'Empresa / CNPJ', `${company.legalName} (${company.cnpj || 'Não informado'})`],
        ['Identificação', 'Atividade / CNAE', company.cnaeDescription || company.businessSegment || 'Não informado'],
        ['Faturamento', 'Comércio (competência)', formatCsvMoney(annual.commerceBilling)],
        ['Faturamento', 'Serviços (competência)', formatCsvMoney(annual.servicesBilling)],
        ['Faturamento', 'Total Anual (exclui saldo inicial e cancelados)', formatCsvMoney(annual.accumulatedBilling)],
        ['Faturamento', 'Limite de referência configurado (R$)', formatCsvMoney(annual.effectiveLimit)],
        ['Faturamento', 'Percentual do limite utilizado', formatPercent(annual.usagePercent)],
        ['Despesas e Resultado', 'Total de despesas registradas', formatCsvMoney(irpf.registeredExpenses)],
        ['Despesas e Resultado', 'Resultado operacional estimado', formatCsvMoney(irpf.estimatedMeiProfit)],
        ['Caixa', `Saldo inicial em ${formatDateBR(periodSummary.openingBalanceDate)}`, formatCsvMoney(periodSummary.openingBalance)],
        ['Caixa', 'Saldo disponível atual', formatCsvMoney(periodSummary.availableBalance)],
        ['Caixa', 'Contas a receber em aberto', formatCsvMoney(periodSummary.receivablesOpen)],
        ['Caixa', 'Contas a pagar em aberto', formatCsvMoney(periodSummary.payablesOpen)],
        ['Fiscal', `Guias DAS pagas em ${selectedYear}`, `${dasPaidCount} guia(s)`],
        ['Apoio IRPF', 'Retiradas do titular', formatCsvMoney(irpf.ownerWithdrawals)],
        ['Apoio IRPF', 'Lucros distribuídos', formatCsvMoney(irpf.profitDistributions)],
        ['Apoio IRPF', 'Escrituração contábil formal', irpf.hasFormalAccounting ? 'Sim' : 'Não'],
      ],
    };
  }, [
    company,
    customers,
    irpfRecords,
    money,
    obligations,
    periodRange,
    scope,
    selectedReport,
    selectedYear,
    statusFilter,
    todayIso,
    transactions,
  ]);

  if (!company || !built) return null;

  const handleExportCsv = () => {
    exportRowsToCsv(
      `neo-mei-relatorio-${selectedReport}-${selectedYear}.csv`,
      built.csvHeaders ?? built.headers,
      built.csvRows ?? built.rows
    );
    notify(`Relatório "${reportDef.label}" exportado em CSV`, 'success');
  };

  const handleExportPdf = () => {
    exportStructuredReportToPdf({
      title: `Relatório de ${reportDef.label}`,
      subtitle: reportDef.description,
      company,
      filterSummary: built.filtersSummary,
      kpis: built.kpis.map((k) => ({ label: k.label, value: k.rawValue })),
      headers: built.headers,
      rows: built.rows,
    });
    notify(`Relatório "${reportDef.label}" preparado para PDF`, 'success');
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Relatórios"
        description="11 relatórios gerenciais, financeiros, fiscais e contábeis prontos para exportação em PDF e CSV."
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Lista lateral dos 11 relatórios */}
        <Panel padding="sm" className="lg:col-span-4 xl:col-span-3 space-y-1">
          <div className="px-2 py-1 text-xs font-bold text-slate-900">Modelos disponíveis (11)</div>
          <ul className="space-y-0.5">
            {REPORT_CATALOG.map((item) => {
              const active = item.id === selectedReport;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedReport(item.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors ${
                      active
                        ? 'bg-[var(--color-brand-primary)] text-white font-semibold'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="truncate">{item.label}</div>
                    <div className={`text-[11px] ${active ? 'text-white/80' : 'text-slate-400'}`}>
                      {item.group}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </Panel>

        {/* Visualização e filtros */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-4">
          <Panel padding="sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">{reportDef.label}</h2>
                <p className="text-xs text-slate-500 mt-0.5">{reportDef.description}</p>
              </div>
              <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
                <select
                  aria-label="Exercício"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className={`${inputClassName} sm:w-28`}
                >
                  <option value={2025}>2025</option>
                  <option value={2026}>2026</option>
                  <option value={2027}>2027</option>
                </select>
                <select
                  aria-label="Escopo temporal"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as 'period' | 'year' | 'all')}
                  className={`${inputClassName} sm:w-40`}
                >
                  <option value="year">Exercício completo</option>
                  <option value="period">{periodRange.shortLabel}</option>
                  <option value="all">Todo o histórico</option>
                </select>
                {(selectedReport === 'receitas' || selectedReport === 'despesas') && (
                  <select
                    aria-label="Status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className={`${inputClassName} sm:w-36 col-span-2 sm:col-span-1`}
                  >
                    <option value="ativos">Ativos</option>
                    <option value="pago">Liquidados</option>
                    <option value="pendente">Pendentes</option>
                    <option value="atrasado">Vencidos</option>
                    <option value="todos">Todos</option>
                  </select>
                )}
              </div>
            </div>
          </Panel>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {built.kpis.map((kpi) => (
              <KpiCard key={kpi.label} label={kpi.label} value={kpi.value} />
            ))}
          </div>

          <Panel padding="none">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
              <span>{built.filtersSummary}</span>
              <span className="tabular-nums">{built.rows.length} linha(s)</span>
            </div>
            {built.rows.length === 0 ? (
              <EmptyState
                title="Sem registros para os filtros escolhidos"
                description="Ajuste o exercício, período ou status para visualizar dados neste relatório."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[600px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-500">
                      {built.headers.map((h) => (
                        <th key={h} className="py-2.5 px-3.5">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {built.rows.slice(0, 60).map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70">
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="py-2.5 px-3.5 text-slate-700 tabular-nums">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Info,
  Plus,
  Save,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import {
  calculateAnnualRevenueReport,
  calculateIrpfSupportSummary,
} from '../../services/financial/financialCalculationService';
import {
  exportRowsToCsv,
  exportStructuredReportToPdf,
  formatCsvMoney,
} from '../../services/export/exportService';
import { formatBRL, formatDateBR } from '../../domain/formatters';
import {
  Button,
  EmptyState,
  FieldLabel,
  inputClassName,
  KpiCard,
  Modal,
  PageHeader,
  Panel,
  SegmentedControl,
  StatusLabel,
} from '../../components/ui/Primitives';
import { FiscalObligation, IrpfYearRecord } from '../../types/domain';

type FiscalTab = 'visao-geral' | 'das-mensal' | 'dasn-simei' | 'irpf';

const DASN_CHECKLIST_ITEMS = [
  { id: 'rev_comercio', label: 'Conferir receita bruta anual de comércio/indústria' },
  { id: 'rev_servicos', label: 'Conferir receita bruta anual de prestação de serviços' },
  { id: 'notas_fiscais', label: 'Confrontar valores com notas fiscais emitidas no exercício' },
  { id: 'empregado', label: 'Informar se houve empregado registrado durante o ano' },
  { id: 'recibo_dasn', label: 'Arquivar o recibo de entrega da DASN-SIMEI no Portal do Simples Nacional' },
];

const IRPF_QUESTIONNAIRE_ITEMS = [
  {
    id: 'outras_rendas',
    label: 'Possuo outras fontes de renda na pessoa física (CLT, aluguéis, aposentadoria ou serviços fora do MEI)',
  },
  {
    id: 'bens_direitos',
    label: 'Possuía bens, imóveis, veículos ou investimentos relevantes em 31/12 do ano-base',
  },
  {
    id: 'bolsa_operacoes',
    label: 'Realizei operações em bolsa de valores, criptoativos ou ganho de capital',
  },
  {
    id: 'retiradas_pessoais',
    label: 'Fiz transferências regulares da conta da empresa para minha conta pessoal (pró-labore / retiradas)',
  },
];

const IRPF_DOCUMENT_CHECKLIST = [
  { id: 'informe_bancos', label: 'Informes de rendimentos bancários (PF e PJ)' },
  { id: 'comprovantes_despesas', label: 'Comprovantes de despesas operacionais pagas pelo CNPJ' },
  { id: 'recibo_dasn_irpf', label: 'Cópia da DASN-SIMEI entregue para o exercício' },
  { id: 'despesas_dedutiveis', label: 'Recibos médicos, odontológicos e de educação da pessoa física' },
  { id: 'escrituracao', label: 'Demonstração contábil / DRE assinada por contador (caso utilize contabilidade formal)' },
];

const OFFICIAL_LINKS = [
  {
    label: 'PGMEI — Emissão de guia DAS (Receita Federal)',
    url: 'https://www8.receita.fazenda.gov.br/SimplesNacional/Aplicacoes/ATSPO/pgmei.app/Identificacao',
  },
  {
    label: 'Portal do Empreendedor (Gov.br)',
    url: 'https://www.gov.br/empresas-e-negocios/pt-br/empreendedor',
  },
  {
    label: 'DASN-SIMEI — Declaração Anual do Simples Nacional',
    url: 'https://www8.receita.fazenda.gov.br/SimplesNacional/Aplicacoes/ATSPO/dasnsimei.app/Identificacao',
  },
];

const EXERCISE_YEARS = [2025, 2026, 2027];

export const FiscalPage: React.FC = () => {
  const { workspace, addObligation, updateObligation, saveIrpfRecord, notify } = useApp();
  const { money } = useCurrencyDisplay();

  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(
    EXERCISE_YEARS.includes(currentYear) ? currentYear : 2026
  );
  const [activeTab, setActiveTab] = useState<FiscalTab>('visao-geral');

  // Modal Nova Guia DAS
  const [dasModalOpen, setDasModalOpen] = useState(false);
  const [dasMonth, setDasMonth] = useState('01');
  const [dasDueDate, setDasDueDate] = useState(`${selectedYear}-02-20`);
  const [dasAmount, setDasAmount] = useState('');
  const [dasNotes, setDasNotes] = useState('');

  const company = workspace?.company;
  const transactions = workspace?.transactions ?? [];
  const obligations = workspace?.obligations ?? [];
  const irpfRecords = workspace?.irpfRecords ?? {};
  const todayIso = new Date().toISOString().slice(0, 10);

  const savedIrpf = irpfRecords[selectedYear];

  // Estado local editável do registro IRPF/DASN do ano
  const [ownerWithdrawals, setOwnerWithdrawals] = useState('0');
  const [profitDistributions, setProfitDistributions] = useState('0');
  const [hasFormalAccounting, setHasFormalAccounting] = useState(false);
  const [questionnaireAnswers, setQuestionnaireAnswers] = useState<Record<string, boolean>>({});
  const [documentChecklist, setDocumentChecklist] = useState<Record<string, boolean>>({});
  const [dasnChecklist, setDasnChecklist] = useState<Record<string, boolean>>({});
  const [irpfNotes, setIrpfNotes] = useState('');

  useEffect(() => {
    setOwnerWithdrawals(String(savedIrpf?.ownerWithdrawals ?? 0));
    setProfitDistributions(String(savedIrpf?.profitDistributions ?? 0));
    setHasFormalAccounting(Boolean(savedIrpf?.hasFormalAccounting));
    setQuestionnaireAnswers(savedIrpf?.questionnaireAnswers ?? {});
    setDocumentChecklist(savedIrpf?.documentChecklist ?? {});
    setDasnChecklist(savedIrpf?.dasnChecklist ?? {});
    setIrpfNotes(savedIrpf?.notes ?? '');
  }, [savedIrpf, selectedYear]);

  const annualReport = useMemo(() => {
    if (!company) return null;
    return calculateAnnualRevenueReport(company, transactions, selectedYear, todayIso);
  }, [company, selectedYear, todayIso, transactions]);

  const yearObligations = useMemo(
    () =>
      obligations
        .filter((o) => {
          const obYear = o.year ?? Number(o.competence.slice(-4));
          return obYear === selectedYear || o.dueDate.startsWith(String(selectedYear));
        })
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [obligations, selectedYear]
  );

  const dasGuides = useMemo(
    () => yearObligations.filter((o) => o.category === 'DAS'),
    [yearObligations]
  );

  const liveIrpfRecord: IrpfYearRecord = useMemo(
    () => ({
      year: selectedYear,
      ownerWithdrawals: Math.max(0, Number(ownerWithdrawals) || 0),
      profitDistributions: Math.max(0, Number(profitDistributions) || 0),
      hasFormalAccounting,
      questionnaireAnswers,
      documentChecklist,
      dasnChecklist,
      notes: irpfNotes,
      updatedAt: todayIso,
    }),
    [
      dasnChecklist,
      documentChecklist,
      hasFormalAccounting,
      irpfNotes,
      ownerWithdrawals,
      profitDistributions,
      questionnaireAnswers,
      selectedYear,
      todayIso,
    ]
  );

  const irpfSummary = useMemo(() => {
    if (!company) return null;
    return calculateIrpfSupportSummary(company, transactions, liveIrpfRecord, selectedYear);
  }, [company, liveIrpfRecord, selectedYear, transactions]);

  if (!company || !annualReport || !irpfSummary) return null;

  const openDasModal = () => {
    const nextMonthNum = Math.min(12, dasGuides.length + 1);
    const mStr = String(nextMonthNum).padStart(2, '0');
    const dueMonth = nextMonthNum === 12 ? 1 : nextMonthNum + 1;
    const dueYear = nextMonthNum === 12 ? selectedYear + 1 : selectedYear;
    const dueDay = String(annualReport.parameters.dasDueDay || 20).padStart(2, '0');
    setDasMonth(mStr);
    setDasDueDate(`${dueYear}-${String(dueMonth).padStart(2, '0')}-${dueDay}`);
    setDasAmount(String(annualReport.parameters.estimatedMonthlyDasReference || 0));
    setDasNotes('');
    setDasModalOpen(true);
  };

  const handleCreateDas = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Math.max(0, Number(dasAmount) || 0);
    await addObligation({
      title: `DAS MEI — ${dasMonth}/${selectedYear}`,
      competence: `${dasMonth}/${selectedYear}`,
      year: selectedYear,
      dueDate: dasDueDate,
      estimatedAmount: val,
      status: dasDueDate < todayIso ? 'atrasado' : 'pendente',
      category: 'DAS',
      notes: dasNotes.trim() || undefined,
      isDemoData: company.isDemoData,
    });
    setDasModalOpen(false);
  };

  const handleToggleObligationPaid = async (ob: FiscalObligation) => {
    if (ob.status === 'pago') {
      await updateObligation(ob.id, {
        status: ob.dueDate < todayIso ? 'atrasado' : 'pendente',
        paidAt: undefined,
      });
    } else {
      await updateObligation(ob.id, {
        status: 'pago',
        paidAt: todayIso,
      });
    }
  };

  const handleSaveIrpf = async () => {
    await saveIrpfRecord(liveIrpfRecord);
  };

  const handleExportDasnSummary = (format: 'csv' | 'pdf') => {
    const headers = ['Item de Conferência', format === 'csv' ? 'Valor (R$) / Situação' : 'Valor / Situação'];
    const moneyFmt = format === 'csv' ? formatCsvMoney : formatBRL;
    const rows = [
      ['Exercício de referência', String(selectedYear)],
      ['Empresa', `${company.tradeName} (${company.cnpj || 'CNPJ não informado'})`],
      ['Receita bruta — Comércio / Indústria', moneyFmt(annualReport.commerceBilling)],
      ['Receita bruta — Prestação de Serviços', moneyFmt(annualReport.servicesBilling)],
      ['Receita bruta total anual (Competência)', moneyFmt(annualReport.accumulatedBilling)],
      ['Total efetivamente recebido em caixa', moneyFmt(annualReport.accumulatedCashReceipts)],
      ['Limite anual de referência (configurável)', moneyFmt(annualReport.effectiveLimit)],
      ...DASN_CHECKLIST_ITEMS.map((item) => [
        item.label,
        dasnChecklist[item.id] ? 'Concluído' : 'Pendente',
      ]),
    ];

    if (format === 'csv') {
      exportRowsToCsv(`neo-mei-dasn-simei-${selectedYear}.csv`, headers, rows);
      notify('Resumo DASN-SIMEI exportado em CSV', 'success');
    } else {
      exportStructuredReportToPdf({
        title: `Resumo de Apoio à DASN-SIMEI — ${selectedYear}`,
        subtitle: 'Documento auxiliar de conferência — a transmissão deve ser realizada no Portal oficial do Simples Nacional.',
        company,
        filterSummary: `Exercício ${selectedYear}`,
        kpis: [
          { label: 'Receita Comércio', value: formatBRL(annualReport.commerceBilling) },
          { label: 'Receita Serviços', value: formatBRL(annualReport.servicesBilling) },
          { label: 'Total Anual', value: formatBRL(annualReport.accumulatedBilling) },
          { label: 'Limite Referência', value: formatBRL(annualReport.effectiveLimit) },
        ],
        headers,
        rows,
      });
      notify('Resumo DASN-SIMEI preparado para PDF', 'success');
    }
  };

  const handleExportIrpfAccountantReport = (format: 'csv' | 'pdf') => {
    const headers = ['Informação Consolidada', format === 'csv' ? 'Valor (R$) / Observação' : 'Valor / Observação'];
    const moneyFmt = format === 'csv' ? formatCsvMoney : formatBRL;
    const rows = [
      ['Exercício-base', String(selectedYear)],
      ['Receitas anuais do CNPJ (competência)', moneyFmt(irpfSummary.annualRevenues)],
      ['Despesas registradas no CNPJ', moneyFmt(irpfSummary.registeredExpenses)],
      ['Resultado estimado da empresa (Receitas − Despesas)', moneyFmt(irpfSummary.estimatedMeiProfit)],
      ['Retiradas informadas do titular', moneyFmt(irpfSummary.ownerWithdrawals)],
      ['Distribuição de lucros informada', moneyFmt(irpfSummary.profitDistributions)],
      ['Possui escrituração contábil formal?', irpfSummary.hasFormalAccounting ? 'Sim' : 'Não'],
      [
        'Parcela isenta estimada (IRPF)',
        irpfSummary.calculationsEnabled && irpfSummary.estimatedExemptShare !== null
          ? moneyFmt(irpfSummary.estimatedExemptShare)
          : `Desabilitada — ${irpfSummary.disabledReason}`,
      ],
      [
        'Parcela tributável estimada (IRPF)',
        irpfSummary.calculationsEnabled && irpfSummary.estimatedTaxableShare !== null
          ? moneyFmt(irpfSummary.estimatedTaxableShare)
          : `Desabilitada — ${irpfSummary.disabledReason}`,
      ],
      ...IRPF_DOCUMENT_CHECKLIST.map((doc) => [
        `Documento: ${doc.label}`,
        documentChecklist[doc.id] ? 'Separado' : 'Pendente',
      ]),
      ['Observações para o contador', irpfNotes || 'Nenhuma observação informada'],
    ];

    if (format === 'csv') {
      exportRowsToCsv(`neo-mei-apoio-irpf-contador-${selectedYear}.csv`, headers, rows);
      notify('Relatório de apoio ao IRPF exportado em CSV', 'success');
    } else {
      exportStructuredReportToPdf({
        title: `Relatório de Apoio ao IRPF — Exercício ${selectedYear}`,
        subtitle:
          'Ferramenta de organização financeira para envio ao contador. Não substitui orientação contábil nem realiza transmissão à Receita Federal.',
        company,
        filterSummary: `Ano-base: ${selectedYear} · Faturamento CNPJ não se confunde com rendimento tributável do CPF.`,
        kpis: [
          { label: 'Receitas anuais CNPJ', value: formatBRL(irpfSummary.annualRevenues) },
          { label: 'Despesas registradas', value: formatBRL(irpfSummary.registeredExpenses) },
          { label: 'Resultado estimado', value: formatBRL(irpfSummary.estimatedMeiProfit) },
          { label: 'Retiradas do titular', value: formatBRL(irpfSummary.ownerWithdrawals) },
        ],
        headers,
        rows,
      });
      notify('Relatório para contador preparado em PDF', 'success');
    }
  };

  const pendingObligations = yearObligations.filter((o) => o.status !== 'pago');
  const paidObligations = yearObligations.filter((o) => o.status === 'pago');

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Fiscal e tributário"
        description="Organize guias DAS, conferência anual DASN-SIMEI e documentação de apoio ao IRPF por exercício."
        actions={
          <SegmentedControl
            value={String(selectedYear)}
            onChange={(v) => setSelectedYear(Number(v))}
            options={EXERCISE_YEARS.map((y) => ({ value: String(y), label: String(y) }))}
          />
        }
      />

      {/* Abas principais */}
      <SegmentedControl
        value={activeTab}
        onChange={(v) => setActiveTab(v as FiscalTab)}
        options={[
          { value: 'visao-geral', label: 'Visão geral' },
          { value: 'das-mensal', label: 'DAS mensal' },
          { value: 'dasn-simei', label: 'DASN-SIMEI' },
          { value: 'irpf', label: 'IRPF (Apoio)' },
        ]}
      />

      {/* ABA 1: VISÃO GERAL */}
      {activeTab === 'visao-geral' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <KpiCard
              label="Obrigações no exercício"
              value={String(yearObligations.length)}
              subtext={`${paidObligations.length} quitada(s) · ${pendingObligations.length} pendente(s)`}
            />
            <KpiCard
              label="Pendências em aberto"
              value={String(pendingObligations.length)}
              subtext={
                pendingObligations.some((o) => o.dueDate < todayIso)
                  ? 'Existe guia vencida'
                  : 'Sem guias vencidas'
              }
              tone={pendingObligations.some((o) => o.dueDate < todayIso) ? 'expense' : 'default'}
            />
            <KpiCard
              label={`Faturamento ${selectedYear}`}
              value={money(annualReport.accumulatedBilling)}
              subtext={`Ref.: ${money(annualReport.effectiveLimit)}`}
              tone="revenue"
            />
            <KpiCard
              label="Dia padrão DAS"
              value={`Dia ${annualReport.parameters.dasDueDay}`}
              subtext={`Ref. estimada: ${money(annualReport.parameters.estimatedMonthlyDasReference)}`}
              tone="primary"
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel padding="none">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Próximos vencimentos e pendências</h2>
                  <p className="text-xs text-slate-500">Obrigações fiscais em aberto no exercício {selectedYear}</p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setActiveTab('das-mensal')}>
                  Gerenciar DAS
                </Button>
              </div>
              {pendingObligations.length === 0 ? (
                <EmptyState
                  title="Nenhuma pendência fiscal cadastrada"
                  description="Cadastre suas guias mensais na aba DAS mensal para controlar vencimentos e comprovantes."
                  actionLabel="Adicionar guia DAS"
                  onAction={openDasModal}
                />
              ) : (
                <ul className="divide-y divide-slate-200">
                  {pendingObligations.slice(0, 6).map((ob) => (
                    <li
                      key={ob.id}
                      className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">{ob.title}</div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          Vencimento: {formatDateBR(ob.dueDate)} · <StatusLabel status={ob.status} />
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {money(ob.estimatedAmount)}
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleToggleObligationPaid(ob)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Marcar pago
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel>
              <div className="flex items-center gap-2 mb-3">
                <CalendarDays className="h-4 w-4 text-[var(--color-brand-primary)]" />
                <h2 className="text-sm font-bold text-slate-900">
                  Calendário fiscal orientativo ({selectedYear})
                </h2>
              </div>
              <ul className="space-y-2.5 text-xs text-slate-700">
                <li className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="font-semibold text-slate-900">Todo dia 20 (ou próximo dia útil)</div>
                  <p className="text-slate-600 mt-0.5">
                    Vencimento mensal da guia DAS-MEI referente à competência anterior.
                  </p>
                </li>
                <li className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="font-semibold text-slate-900">Até 31 de maio</div>
                  <p className="text-slate-600 mt-0.5">
                    Prazo usual da Declaração Anual do Simples Nacional (DASN-SIMEI) relativa ao ano-calendário anterior.
                  </p>
                </li>
                <li className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="font-semibold text-slate-900">Março a Maio (Pessoa Física)</div>
                  <p className="text-slate-600 mt-0.5">
                    Conferência de obrigatoriedade do IRPF do titular conforme regras oficiais divulgadas pela Receita Federal para o exercício.
                  </p>
                </li>
              </ul>
            </Panel>
          </div>
        </div>
      )}

      {/* ABA 2: DAS MENSAL */}
      {activeTab === 'das-mensal' && (
        <div className="space-y-4">
          <Panel padding="sm" className="bg-slate-50/70">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="text-xs text-slate-700">
                <strong className="text-slate-900">Emissão oficial da guia DAS:</strong> o boleto/Pix oficial é emitido diretamente nos portais do governo. Registre aqui o valor informado e a quitação para manter seu histórico em dia.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {OFFICIAL_LINKS.slice(0, 2).map((link) => (
                  <a
                    key={link.url}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <span>{link.label.split(' — ')[0]}</span>
                    <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                  </a>
                ))}
                <Button size="sm" onClick={openDasModal}>
                  <Plus className="h-3.5 w-3.5" />
                  Registrar guia DAS
                </Button>
              </div>
            </div>
          </Panel>

          <Panel padding="none">
            {dasGuides.length === 0 ? (
              <EmptyState
                title={`Nenhuma guia DAS registrada em ${selectedYear}`}
                description="Registre suas guias mensais com competência, vencimento e valor para acompanhar pagamentos."
                actionLabel="Registrar primeira guia DAS"
                onAction={openDasModal}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm min-w-[660px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                      <th className="py-2.5 px-4">Competência</th>
                      <th className="py-2.5 px-3">Vencimento</th>
                      <th className="py-2.5 px-3 text-right">Valor informado</th>
                      <th className="py-2.5 px-3">Situação</th>
                      <th className="py-2.5 px-3">Data pagamento</th>
                      <th className="py-2.5 px-4 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {dasGuides.map((ob) => (
                      <tr key={ob.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-medium text-slate-900">
                          <div>{ob.title}</div>
                          {ob.notes && <div className="text-xs text-slate-500">{ob.notes}</div>}
                        </td>
                        <td className="py-3 px-3 text-xs tabular-nums text-slate-600">
                          {formatDateBR(ob.dueDate)}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold tabular-nums text-slate-900">
                          {money(ob.estimatedAmount)}
                        </td>
                        <td className="py-3 px-3">
                          <StatusLabel
                            status={ob.status}
                            customText={ob.status === 'pago' ? 'Pago' : ob.status === 'atrasado' ? 'Vencido' : 'Pendente'}
                          />
                        </td>
                        <td className="py-3 px-3 text-xs tabular-nums text-slate-600">
                          {ob.paidAt ? formatDateBR(ob.paidAt) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <Button
                            size="sm"
                            variant={ob.status === 'pago' ? 'ghost' : 'secondary'}
                            onClick={() => void handleToggleObligationPaid(ob)}
                          >
                            {ob.status === 'pago' ? 'Reabrir' : 'Marcar como pago'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* ABA 3: DASN-SIMEI */}
      {activeTab === 'dasn-simei' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <KpiCard
              label={`Receita Comércio (${selectedYear})`}
              value={money(annualReport.commerceBilling)}
              subtext="Vendas de produtos / mercadorias"
              tone="revenue"
            />
            <KpiCard
              label={`Receita Serviços (${selectedYear})`}
              value={money(annualReport.servicesBilling)}
              subtext="Prestação de serviços sujeitos ao ISS"
              tone="primary"
            />
            <KpiCard
              label={`Receita Bruta Total (${selectedYear})`}
              value={money(annualReport.accumulatedBilling)}
              subtext="Base de conferência para DASN-SIMEI"
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Checklist da declaração anual</h2>
                  <p className="text-xs text-slate-500">
                    Marque cada conferência antes de transmitir no Portal oficial do Simples Nacional.
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => void handleSaveIrpf()}>
                  <Save className="h-3.5 w-3.5" />
                  Salvar checklist
                </Button>
              </div>
              <ul className="space-y-2">
                {DASN_CHECKLIST_ITEMS.map((item) => (
                  <li key={item.id}>
                    <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs text-slate-800">
                      <input
                        type="checkbox"
                        checked={Boolean(dasnChecklist[item.id])}
                        onChange={(e) =>
                          setDasnChecklist((prev) => ({ ...prev, [item.id]: e.target.checked }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-300"
                      />
                      <span>{item.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel className="space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Exportação e portal oficial</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Exporte o resumo anual consolidado para facilitar o preenchimento oficial da DASN-SIMEI.
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1.5">
                <div>
                  <strong className="text-slate-900">CNPJ:</strong> {company.cnpj || 'Não informado'}
                </div>
                <div>
                  <strong className="text-slate-900">Razão social:</strong> {company.legalName}
                </div>
                <div>
                  <strong className="text-slate-900">CNAE / Atividade:</strong>{' '}
                  {company.cnaeDescription || company.businessSegment || 'Não informado'}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => handleExportDasnSummary('csv')}
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar resumo CSV
                </Button>
                <Button size="sm" onClick={() => handleExportDasnSummary('pdf')}>
                  <FileText className="h-3.5 w-3.5" />
                  Exportar resumo PDF
                </Button>
                <a
                  href={OFFICIAL_LINKS[2].url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <span>Abrir Portal DASN-SIMEI</span>
                  <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                </a>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* ABA 4: IRPF (APOIO AO TITULAR E CONTADOR) */}
      {activeTab === 'irpf' && (
        <div className="space-y-4">
          {/* Aviso obrigatório de conformidade */}
          <Panel padding="sm" className="bg-slate-50 border-slate-300">
            <div className="flex items-start gap-2.5 text-xs text-slate-700 leading-relaxed">
              <Info className="h-4 w-4 text-[var(--color-brand-primary)] shrink-0 mt-0.5" />
              <div>
                <strong className="text-slate-900">
                  Ferramenta de organização e apoio ao IRPF (não realiza transmissão automática):
                </strong>{' '}
                o faturamento bruto do CNPJ não se confunde com rendimento tributável do CPF. O NEO MEI não declara o titular automaticamente isento nem substitui avaliação de um profissional contábil.
              </div>
            </div>
          </Panel>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <KpiCard
              label={`Receitas anuais CNPJ (${selectedYear})`}
              value={money(irpfSummary.annualRevenues)}
              subtext="Faturamento bruto por competência"
              tone="revenue"
            />
            <KpiCard
              label="Despesas registradas"
              value={money(irpfSummary.registeredExpenses)}
              subtext="Despesas operacionais do CNPJ"
              tone="expense"
            />
            <KpiCard
              label="Resultado estimado da empresa"
              value={money(irpfSummary.estimatedMeiProfit)}
              subtext="Receitas − despesas comprovadas"
              tone={irpfSummary.estimatedMeiProfit >= 0 ? 'primary' : 'expense'}
            />
            <KpiCard
              label="Retiradas informadas do titular"
              value={money(irpfSummary.ownerWithdrawals)}
              subtext={`Lucros distribuídos: ${money(irpfSummary.profitDistributions)}`}
            />
          </div>

          {/* Estimativa de parcela isenta / tributável (desabilitada se ano sem validação oficial) */}
          <Panel>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Estimativa orientativa de parcela isenta e tributável ({selectedYear})
                </h2>
                <p className="text-xs text-slate-500">
                  Habilitada somente quando o exercício possui parâmetros fiscais oficialmente validados em Configurações.
                </p>
              </div>
            </div>

            {!irpfSummary.calculationsEnabled ? (
              <div className="mt-3 p-3.5 rounded-lg bg-amber-50/70 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">
                    Cálculo automático de parcela isenta/tributável desabilitado para {selectedYear}
                  </div>
                  <p className="mt-0.5 text-amber-900 leading-relaxed">
                    {irpfSummary.disabledReason} Continue utilizando os campos abaixo para organizar suas receitas, despesas, retiradas e documentos para seu contador.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Estimativa orientativa de parcela isenta</div>
                  <div className="mt-1 text-lg font-bold text-[#16A34A] tabular-nums">
                    {money(irpfSummary.estimatedExemptShare ?? 0)}
                  </div>
                  <div className="mt-1 text-slate-500">
                    {hasFormalAccounting
                      ? 'Com escrituração contábil formal (confirmar com contador).'
                      : 'Baseada nos percentuais legais de presunção (8% comércio / 32% serviços).'}
                  </div>
                </div>
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Estimativa orientativa de parcela tributável</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {money(irpfSummary.estimatedTaxableShare ?? 0)}
                  </div>
                  <div className="mt-1 text-slate-500">
                    Sujeita à conferência frente à tabela progressiva vigente da Receita Federal.
                  </div>
                </div>
              </div>
            )}
          </Panel>

          {/* Formulário de Retiradas, Questionário e Checklist */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel className="space-y-3.5">
              <h2 className="text-sm font-bold text-slate-900">
                Retiradas do titular e contabilidade ({selectedYear})
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FieldLabel htmlFor="irpf-withdrawals" label="Retiradas do titular (R$)">
                  <input
                    id="irpf-withdrawals"
                    type="number"
                    step="0.01"
                    min="0"
                    value={ownerWithdrawals}
                    onChange={(e) => setOwnerWithdrawals(e.target.value)}
                    className={`${inputClassName} tabular-nums`}
                  />
                </FieldLabel>
                <FieldLabel htmlFor="irpf-dist" label="Distribuição de lucros (R$)">
                  <input
                    id="irpf-dist"
                    type="number"
                    step="0.01"
                    min="0"
                    value={profitDistributions}
                    onChange={(e) => setProfitDistributions(e.target.value)}
                    className={`${inputClassName} tabular-nums`}
                  />
                </FieldLabel>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={hasFormalAccounting}
                  onChange={(e) => setHasFormalAccounting(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300"
                />
                <span>
                  <strong className="text-slate-900">Possuo escrituração contábil formal</strong>{' '}
                  (balanço e DRE elaborados por contador registrado no CRC)
                </span>
              </label>

              <FieldLabel htmlFor="irpf-notes" label="Observações para o contador">
                <textarea
                  id="irpf-notes"
                  rows={3}
                  value={irpfNotes}
                  onChange={(e) => setIrpfNotes(e.target.value)}
                  placeholder="Informe particularidades do ano-base, empréstimos, bens adquiridos ou dúvidas..."
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
                />
              </FieldLabel>

              <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void handleSaveIrpf()}>
                  <Save className="h-3.5 w-3.5" />
                  Salvar dados de {selectedYear}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => handleExportIrpfAccountantReport('csv')}
                >
                  <Download className="h-3.5 w-3.5" />
                  Relatório contador (CSV)
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => handleExportIrpfAccountantReport('pdf')}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Relatório contador (PDF)
                </Button>
              </div>
            </Panel>

            <div className="space-y-4">
              <Panel className="space-y-2.5">
                <h2 className="text-sm font-bold text-slate-900">
                  Questionário de apoio à obrigatoriedade
                </h2>
                <p className="text-xs text-slate-500">
                  Ajuda a mapear pontos de atenção para revisar com seu contador ou nas regras anuais da Receita Federal.
                </p>
                <ul className="space-y-2">
                  {IRPF_QUESTIONNAIRE_ITEMS.map((q) => (
                    <li key={q.id}>
                      <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(questionnaireAnswers[q.id])}
                          onChange={(e) =>
                            setQuestionnaireAnswers((prev) => ({
                              ...prev,
                              [q.id]: e.target.checked,
                            }))
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300"
                        />
                        <span>{q.label}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </Panel>

              <Panel className="space-y-2.5">
                <h2 className="text-sm font-bold text-slate-900">Checklist de documentos</h2>
                <ul className="space-y-2">
                  {IRPF_DOCUMENT_CHECKLIST.map((doc) => (
                    <li key={doc.id}>
                      <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(documentChecklist[doc.id])}
                          onChange={(e) =>
                            setDocumentChecklist((prev) => ({
                              ...prev,
                              [doc.id]: e.target.checked,
                            }))
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300"
                        />
                        <span>{doc.label}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </Panel>
            </div>
          </div>
        </div>
      )}

      {/* Modal Registrar Guia DAS */}
      <Modal
        open={dasModalOpen}
        title={`Registrar guia DAS (${selectedYear})`}
        description="Informe a competência, vencimento e valor emitido no PGMEI."
        onClose={() => setDasModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleCreateDas(e)} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <FieldLabel htmlFor="das-month" label="Mês de competência">
              <select
                id="das-month"
                value={dasMonth}
                onChange={(e) => setDasMonth(e.target.value)}
                className={inputClassName}
              >
                {Array.from({ length: 12 }, (_, idx) => {
                  const m = String(idx + 1).padStart(2, '0');
                  return (
                    <option key={m} value={m}>
                      {m}/{selectedYear}
                    </option>
                  );
                })}
              </select>
            </FieldLabel>
            <FieldLabel htmlFor="das-due" label="Data de vencimento">
              <input
                id="das-due"
                type="date"
                value={dasDueDate}
                onChange={(e) => setDasDueDate(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
          </div>

          <FieldLabel htmlFor="das-val" label="Valor da guia informado (R$)">
            <input
              id="das-val"
              type="number"
              step="0.01"
              min="0"
              value={dasAmount}
              onChange={(e) => setDasAmount(e.target.value)}
              className={`${inputClassName} tabular-nums`}
            />
          </FieldLabel>

          <FieldLabel htmlFor="das-notes" label="Observação (opcional)">
            <input
              id="das-notes"
              type="text"
              value={dasNotes}
              onChange={(e) => setDasNotes(e.target.value)}
              placeholder="Ex.: Guia emitida no PGMEI"
              className={inputClassName}
            />
          </FieldLabel>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDasModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit">Salvar guia DAS</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

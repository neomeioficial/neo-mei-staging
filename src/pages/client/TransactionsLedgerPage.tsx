import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Ban,
  CheckCircle2,
  Download,
  History,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import { useIdempotentSubmission } from '../../hooks/useIdempotentSubmission';
import {
  calculateTransactionLineTotal,
  deriveTransactionStatus,
  getTransactionPaidAmount,
  getTransactionRemainingAmount,
  getTransactionSettlements,
  isDateInRange,
} from '../../services/financial/financialCalculationService';
import { exportRowsToCsv } from '../../services/export/exportService';
import { formatBRL, formatDateBR } from '../../domain/formatters';
import { roundMoney } from '../../domain/money';
import {
  Button,
  ConfirmModal,
  EmptyState,
  FieldLabel,
  inputClassName,
  KpiCard,
  Modal,
  PageHeader,
  PaginationBar,
  Panel,
  StatusLabel,
} from '../../components/ui/Primitives';
import {
  FinancialTransaction,
  PaymentMethod,
  TransactionStatus,
  TransactionType,
} from '../../types/domain';

type LedgerMode = 'receitas' | 'despesas' | 'contas-receber' | 'contas-pagar';
type SortOption = 'date_desc' | 'due_asc' | 'amount_desc' | 'amount_asc';

const DEFAULT_REVENUE_CATEGORIES = [
  'Prestação de Serviços',
  'Venda de Produtos',
  'Consultoria / Projetos',
  'Manutenção / Suporte',
  'Outras Receitas',
];

const DEFAULT_EXPENSE_CATEGORIES = [
  'Fornecedores / Estoque',
  'Despesas Operacionais',
  'Aluguel e Utilidades',
  'Marketing e Vendas',
  'Software e Ferramentas',
  'Tributos / DAS',
  'Transporte e Logística',
  'Outras Despesas',
];

const DEFAULT_PAYMENT_METHODS: PaymentMethod[] = [
  'Pix',
  'Boleto',
  'Transferência',
  'Cartão de Crédito',
  'Cartão de Débito',
  'Dinheiro',
];

const PAGE_SIZE = 10;

export const TransactionsLedgerPage: React.FC<{ mode: LedgerMode }> = ({ mode }) => {
  const {
    workspace,
    periodRange,
    addTransaction,
    createRecurringExpenses,
    updateTransaction,
    reconcileIdempotentOperation,
    recordTransactionSettlement,
    reverseTransactionSettlement,
    cancelTransaction,
    deleteTransaction,
    notify,
  } = useApp();

  const { money } = useCurrencyDisplay();

  const isRevenue = mode === 'receitas' || mode === 'contas-receber';
  const isAccountsMode = mode === 'contas-receber' || mode === 'contas-pagar';
  const txType: TransactionType = isRevenue ? 'receita' : 'despesa';
  const todayIso = new Date().toISOString().slice(0, 10);
  const next7DaysIso = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

  // Filtros e paginação
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(isAccountsMode ? 'em_aberto' : 'todos');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [partyFilter, setPartyFilter] = useState<string>('todos');
  const [periodScope, setPeriodScope] = useState<'all' | 'period'>(
    isAccountsMode ? 'all' : 'all'
  );
  const [sortBy, setSortBy] = useState<SortOption>(isAccountsMode ? 'due_asc' : 'date_desc');
  const [page, setPage] = useState(1);

  // Modal Criar / Editar
  const [formOpen, setFormOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<FinancialTransaction | null>(null);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [catalogItemId, setCatalogItemId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [discount, setDiscount] = useState('0');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [competenceDate, setCompetenceDate] = useState(todayIso);
  const [dueDate, setDueDate] = useState(todayIso);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Pix');
  const [activityBucket, setActivityBucket] = useState<'comercio' | 'servicos'>('servicos');
  const [settlementMode, setSettlementMode] = useState<'imediato' | 'parcial' | 'futuro'>('imediato');
  const [initialPaidAmount, setInitialPaidAmount] = useState('');
  const [initialPaidDate, setInitialPaidDate] = useState(todayIso);
  const [notes, setNotes] = useState('');
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrenceFrequency, setRecurrenceFrequency] = useState<'mensal' | 'trimestral' | 'anual'>('mensal');
  const [recurrenceCount, setRecurrenceCount] = useState('6');
  const [formError, setFormError] = useState<string | null>(null);

  // Modal de Baixa Parcial / Total
  const [settleTarget, setSettleTarget] = useState<FinancialTransaction | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleDate, setSettleDate] = useState(todayIso);
  const [settleMethod, setSettleMethod] = useState<PaymentMethod>('Pix');
  const [settleNotes, setSettleNotes] = useState('');
  const [settleError, setSettleError] = useState<string | null>(null);

  // Modal de Histórico de Baixas & Estorno
  const [historyTargetId, setHistoryTargetId] = useState<string | null>(null);
  const [reversalPrompt, setReversalPrompt] = useState<{
    txId: string;
    settlementId: string;
    amount: number;
  } | null>(null);

  // Confirmação de Cancelamento / Exclusão
  const [cancelTarget, setCancelTarget] = useState<FinancialTransaction | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FinancialTransaction | null>(null);

  // Controladores síncronos de idempotência para todas as mutações financeiras (BUG-001)
  const txFormSubmit = useIdempotentSubmission('tx-form');
  const settleSubmit = useIdempotentSubmission('tx-settle');
  const reversalSubmit = useIdempotentSubmission('tx-reverse');
  const cancelSubmit = useIdempotentSubmission('tx-cancel');
  const deleteSubmit = useIdempotentSubmission('tx-delete');

  const company = workspace?.company;
  const transactions = workspace?.transactions ?? [];
  const customers = workspace?.customers ?? [];
  const catalog = workspace?.catalog ?? [];

  const availableCategories = useMemo(() => {
    const defaults = isRevenue ? DEFAULT_REVENUE_CATEGORIES : DEFAULT_EXPENSE_CATEGORIES;
    const custom = isRevenue
      ? company?.customRevenueCategories ?? []
      : company?.customExpenseCategories ?? [];
    const fromData = transactions
      .filter((t) => t.type === txType)
      .map((t) => t.category)
      .filter(Boolean);
    return Array.from(new Set([...defaults, ...custom, ...fromData]));
  }, [company?.customExpenseCategories, company?.customRevenueCategories, isRevenue, transactions, txType]);

  const availablePaymentMethods = useMemo(() => {
    const custom = company?.customPaymentMethods ?? [];
    return Array.from(new Set([...DEFAULT_PAYMENT_METHODS, ...custom]));
  }, [company?.customPaymentMethods]);

  const typeTransactions = useMemo(
    () =>
      transactions
        .filter((t) => t.type === txType)
        .map((t) => ({
          ...t,
          computedStatus: deriveTransactionStatus(t, todayIso),
          paidAmount: getTransactionPaidAmount(t),
          remainingAmount: getTransactionRemainingAmount(t),
        })),
    [todayIso, transactions, txType]
  );

  const partyOptions = useMemo(() => {
    if (isRevenue) {
      return customers.map((c) => ({ value: c.id, label: c.name }));
    }
    const suppliers = Array.from(
      new Set(
        typeTransactions
          .map((t) => t.supplierName?.trim())
          .filter((v): v is string => Boolean(v))
      )
    ).sort();
    return suppliers.map((s) => ({ value: s, label: s }));
  }, [customers, isRevenue, typeTransactions]);

  // Indicadores resumidos da tela
  const stats = useMemo(() => {
    const active = typeTransactions.filter((t) => t.computedStatus !== 'cancelado');
    const totalBruto = active.reduce((s, t) => s + t.amount, 0);
    const totalLiquidado = active.reduce((s, t) => s + t.paidAmount, 0);
    const totalPendente = active.reduce((s, t) => s + t.remainingAmount, 0);
    const overdueList = active.filter(
      (t) => t.remainingAmount > 0 && t.dueDate.slice(0, 10) < todayIso
    );
    const totalVencido = overdueList.reduce((s, t) => s + t.remainingAmount, 0);
    const upcoming7List = active.filter(
      (t) =>
        t.remainingAmount > 0 &&
        t.dueDate.slice(0, 10) >= todayIso &&
        t.dueDate.slice(0, 10) <= next7DaysIso
    );
    const upcoming7Total = upcoming7List.reduce((s, t) => s + t.remainingAmount, 0);

    // Clientes inadimplentes (para Contas a Receber)
    const delinquentMap = new Map<string, { name: string; overdueAmount: number; count: number }>();
    if (isRevenue) {
      for (const tx of overdueList) {
        const key = tx.customerId || tx.customerName || 'Cliente não identificado';
        const label = tx.customerName || 'Cliente não identificado';
        const prev = delinquentMap.get(key) ?? { name: label, overdueAmount: 0, count: 0 };
        prev.overdueAmount = roundMoney(prev.overdueAmount + tx.remainingAmount);
        prev.count += 1;
        delinquentMap.set(key, prev);
      }
    }

    return {
      totalBruto: roundMoney(totalBruto),
      totalLiquidado: roundMoney(totalLiquidado),
      totalPendente: roundMoney(totalPendente),
      totalVencido: roundMoney(totalVencido),
      overdueCount: overdueList.length,
      upcoming7Total: roundMoney(upcoming7Total),
      upcoming7Count: upcoming7List.length,
      delinquentCustomers: Array.from(delinquentMap.values()).sort(
        (a, b) => b.overdueAmount - a.overdueAmount
      ),
    };
  }, [isRevenue, next7DaysIso, todayIso, typeTransactions]);

  // Lista filtrada e ordenada
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = typeTransactions.filter((t) => {
      if (periodScope === 'period') {
        const refDate = isAccountsMode ? t.dueDate : t.date;
        if (!isDateInRange(refDate, periodRange.startDate, periodRange.endDate)) return false;
      }
      if (statusFilter === 'em_aberto') {
        if (t.computedStatus === 'cancelado' || t.remainingAmount <= 0) return false;
      } else if (statusFilter !== 'todos' && t.computedStatus !== statusFilter) {
        return false;
      }
      if (categoryFilter !== 'todas' && t.category !== categoryFilter) return false;
      if (partyFilter !== 'todos') {
        if (isRevenue) {
          if (t.customerId !== partyFilter) return false;
        } else {
          if ((t.supplierName || '') !== partyFilter) return false;
        }
      }
      if (q) {
        const haystack = [
          t.description,
          t.category,
          t.customerName,
          t.supplierName,
          t.catalogItemName,
          t.paymentMethod,
          t.notes,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      if (sortBy === 'due_asc') return a.dueDate.localeCompare(b.dueDate);
      if (sortBy === 'amount_desc') return b.amount - a.amount;
      if (sortBy === 'amount_asc') return a.amount - b.amount;
      return b.date.localeCompare(a.date);
    });
  }, [
    categoryFilter,
    isAccountsMode,
    isRevenue,
    partyFilter,
    periodRange.endDate,
    periodRange.startDate,
    periodScope,
    search,
    sortBy,
    statusFilter,
    typeTransactions,
  ]);

  const paginatedRows = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, page]);

  const historyTarget = useMemo(
    () => (historyTargetId ? transactions.find((t) => t.id === historyTargetId) ?? null : null),
    [historyTargetId, transactions]
  );

  if (!company) return null;

  const computedRevenueTotal = calculateTransactionLineTotal(
    Number(quantity) || 0,
    Number(unitPrice) || 0,
    Number(discount) || 0
  );

  const closeFormModal = () => {
    if (txFormSubmit.isSubmitting) return;
    txFormSubmit.reset();
    setFormOpen(false);
  };

  const openCreateModal = () => {
    txFormSubmit.reset();
    setEditingTx(null);
    setFormError(null);
    setDescription('');
    setCategory(availableCategories[0] ?? (isRevenue ? 'Prestação de Serviços' : 'Despesas Operacionais'));
    setCustomerId('');
    setSupplierName('');
    setCatalogItemId('');
    setQuantity('1');
    setUnitPrice('');
    setDiscount('0');
    setExpenseAmount('');
    setCompetenceDate(todayIso);
    setDueDate(todayIso);
    setPaymentMethod(availablePaymentMethods[0] ?? 'Pix');
    setActivityBucket(company.activityType === 'comercio' ? 'comercio' : 'servicos');
    setSettlementMode(isAccountsMode ? 'futuro' : 'imediato');
    setInitialPaidAmount('');
    setInitialPaidDate(todayIso);
    setNotes('');
    setIsRecurring(false);
    setRecurrenceFrequency('mensal');
    setRecurrenceCount('6');
    setFormOpen(true);
  };

  const openEditModal = (tx: FinancialTransaction) => {
    txFormSubmit.reset();
    setEditingTx(tx);
    setFormError(null);
    setDescription(tx.description);
    setCategory(tx.category);
    setCustomerId(tx.customerId ?? '');
    setSupplierName(tx.supplierName ?? '');
    setCatalogItemId(tx.catalogItemId ?? '');
    setQuantity(String(tx.quantity ?? 1));
    setUnitPrice(String(tx.unitPrice ?? tx.amount));
    setDiscount(String(tx.discount ?? 0));
    setExpenseAmount(String(tx.amount));
    setCompetenceDate(tx.date);
    setDueDate(tx.dueDate);
    setPaymentMethod(tx.paymentMethod);
    setActivityBucket(tx.activityBucket ?? 'servicos');
    setNotes(tx.notes ?? '');
    setIsRecurring(false);
    setFormOpen(true);
  };

  const handleCatalogSelect = (itemId: string) => {
    setCatalogItemId(itemId);
    const found = catalog.find((i) => i.id === itemId);
    if (!found) return;
    if (!description.trim()) setDescription(found.name);
    setUnitPrice(String(found.salePrice));
    setCategory(found.type === 'produto' ? 'Venda de Produtos' : 'Prestação de Serviços');
    setActivityBucket(found.type === 'produto' ? 'comercio' : 'servicos');
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (txFormSubmit.isSubmitting) return;
    setFormError(null);

    const finalAmount = isRevenue ? computedRevenueTotal : roundMoney(Number(expenseAmount) || 0);
    if (!description.trim()) {
      setFormError('Informe a descrição do lançamento.');
      return;
    }
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      setFormError('O valor total deve ser maior que zero.');
      return;
    }

    const selectedCustomer = customers.find((c) => c.id === customerId);
    const selectedItem = catalog.find((i) => i.id === catalogItemId);

    if (editingTx) {
      const paidSoFar = getTransactionPaidAmount(editingTx);
      if (finalAmount < paidSoFar) {
        setFormError(
          `O valor total (${formatBRL(finalAmount)}) não pode ser inferior ao já liquidado (${formatBRL(paidSoFar)}). Estorne primeiro a baixa excedente.`
        );
        return;
      }
      const nextPatch: Partial<FinancialTransaction> = {
        description: description.trim(),
        category: category.trim() || availableCategories[0],
        amount: finalAmount,
        date: competenceDate,
        dueDate: dueDate || competenceDate,
        paymentMethod,
        notes: notes.trim() || undefined,
        customerId: isRevenue ? selectedCustomer?.id : undefined,
        customerName: isRevenue ? selectedCustomer?.name : undefined,
        supplierName: !isRevenue ? supplierName.trim() || undefined : undefined,
        catalogItemId: isRevenue ? selectedItem?.id : undefined,
        catalogItemName: isRevenue ? selectedItem?.name : undefined,
        quantity: isRevenue ? Number(quantity) || 1 : undefined,
        unitPrice: isRevenue ? roundMoney(Number(unitPrice) || finalAmount) : undefined,
        discount: isRevenue ? roundMoney(Number(discount) || 0) : undefined,
        activityBucket: isRevenue ? activityBucket : undefined,
      };
      const updatedPreview: FinancialTransaction = { ...editingTx, ...nextPatch };
      nextPatch.status = deriveTransactionStatus(updatedPreview, todayIso);

      try {
        const result = await txFormSubmit.submit(
          { kind: 'edit', txId: editingTx.id, patch: nextPatch },
          async (idempotencyKey) => {
            await updateTransaction(editingTx.id, nextPatch, idempotencyKey);
          },
          {
            reconcile: (key) => reconcileIdempotentOperation('update_transaction', key),
          }
        );
        if (!result.skipped) {
          setFormOpen(false);
        }
      } catch (err) {
        setFormError(
          err instanceof Error
            ? err.message
            : 'Não foi possível salvar as alterações. Tente novamente.'
        );
      }
      return;
    }

    // Criação de novo lançamento
    let initialStatus: TransactionStatus = 'pendente';
    let initialSettlements: FinancialTransaction['settlements'] = [];
    let initialSettlementDate: string | undefined;
    let initialSettledAmount = 0;

    if (settlementMode === 'imediato') {
      initialStatus = 'pago';
      initialSettlementDate = initialPaidDate || competenceDate;
      initialSettledAmount = finalAmount;
      initialSettlements = [
        {
          id: `stl-${Date.now().toString(36)}`,
          amount: finalAmount,
          date: initialSettlementDate,
          paymentMethod,
          createdAt: new Date().toISOString(),
        },
      ];
    } else if (settlementMode === 'parcial') {
      const partVal = roundMoney(Number(initialPaidAmount) || 0);
      if (partVal <= 0 || partVal >= finalAmount) {
        setFormError(
          `Na baixa parcial inicial, informe um valor entre R$ 0,01 e ${formatBRL(finalAmount - 0.01)}.`
        );
        return;
      }
      initialStatus = 'parcial';
      initialSettlementDate = initialPaidDate || competenceDate;
      initialSettledAmount = partVal;
      initialSettlements = [
        {
          id: `stl-${Date.now().toString(36)}`,
          amount: partVal,
          date: initialSettlementDate,
          paymentMethod,
          notes: 'Entrada / baixa parcial inicial',
          createdAt: new Date().toISOString(),
        },
      ];
    } else {
      initialStatus = dueDate < todayIso ? 'atrasado' : 'pendente';
    }

    const payload: Omit<FinancialTransaction, 'id' | 'companyId'> = {
      type: txType,
      description: description.trim(),
      category: category.trim() || availableCategories[0],
      supplierName: !isRevenue ? supplierName.trim() || undefined : undefined,
      customerId: isRevenue ? selectedCustomer?.id : undefined,
      customerName: isRevenue ? selectedCustomer?.name : undefined,
      catalogItemId: isRevenue ? selectedItem?.id : undefined,
      catalogItemName: isRevenue ? selectedItem?.name : undefined,
      quantity: isRevenue ? Number(quantity) || 1 : undefined,
      unitPrice: isRevenue ? roundMoney(Number(unitPrice) || finalAmount) : undefined,
      discount: isRevenue ? roundMoney(Number(discount) || 0) : undefined,
      amount: finalAmount,
      date: competenceDate,
      dueDate: dueDate || competenceDate,
      settlementDate: initialSettlementDate,
      settlements: initialSettlements,
      status: initialStatus,
      paymentMethod,
      activityBucket: isRevenue ? activityBucket : undefined,
      notes: notes.trim() || undefined,
      isDemoData: company.isDemoData,
    };

    const recurringBatch = !isRevenue && isRecurring;
    const occurrences = recurringBatch
      ? Math.min(24, Math.max(2, Number(recurrenceCount) || 2))
      : 1;

    // Fingerprint determinístico (sem timestamps) para preservar a mesma chave em retries após falha
    const deterministicFingerprint = {
      kind: recurringBatch ? 'recurring' : 'create',
      type: payload.type,
      description: payload.description,
      category: payload.category,
      supplierName: payload.supplierName ?? null,
      customerId: payload.customerId ?? null,
      catalogItemId: payload.catalogItemId ?? null,
      quantity: payload.quantity ?? null,
      unitPrice: payload.unitPrice ?? null,
      discount: payload.discount ?? null,
      amount: payload.amount,
      date: payload.date,
      dueDate: payload.dueDate,
      settlementMode,
      initialSettledAmount,
      initialSettlementDate: initialSettlementDate ?? null,
      paymentMethod: payload.paymentMethod,
      activityBucket: payload.activityBucket ?? null,
      notes: payload.notes ?? null,
      recurrenceFrequency: recurringBatch ? recurrenceFrequency : null,
      occurrences,
    };

    try {
      const result = await txFormSubmit.submit(
        deterministicFingerprint,
        async (idempotencyKey) => {
          if (recurringBatch) {
            await createRecurringExpenses(payload, recurrenceFrequency, occurrences, idempotencyKey);
          } else {
            await addTransaction(payload, idempotencyKey);
          }
        },
        {
          reconcile: (key) =>
            reconcileIdempotentOperation(
              recurringBatch ? 'create_recurring_transactions' : 'create_transaction',
              key
            ),
        }
      );
      if (!result.skipped) {
        setFormOpen(false);
      }
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Não foi possível registrar o lançamento. Os dados foram preservados para nova tentativa.'
      );
    }
  };

  const closeSettleModal = () => {
    if (settleSubmit.isSubmitting) return;
    settleSubmit.reset();
    setSettleTarget(null);
  };

  const openSettleModal = (tx: FinancialTransaction) => {
    settleSubmit.reset();
    const remaining = getTransactionRemainingAmount(tx);
    setSettleTarget(tx);
    setSettleAmount(remaining.toFixed(2));
    setSettleDate(todayIso);
    setSettleMethod(tx.paymentMethod);
    setSettleNotes('');
    setSettleError(null);
  };

  const handleSettleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget || settleSubmit.isSubmitting) return;
    setSettleError(null);
    const numericVal = roundMoney(Number(settleAmount) || 0);
    const remaining = getTransactionRemainingAmount(settleTarget);
    if (numericVal <= 0) {
      setSettleError('Informe um valor maior que zero.');
      return;
    }
    if (numericVal > remaining) {
      setSettleError(`O valor não pode exceder o saldo pendente (${formatBRL(remaining)}).`);
      return;
    }

    const fingerprint = {
      txId: settleTarget.id,
      amount: numericVal,
      date: settleDate,
      paymentMethod: settleMethod,
      notes: settleNotes.trim(),
    };

    try {
      const result = await settleSubmit.submit(
        fingerprint,
        async (idempotencyKey) => {
          const ok = await recordTransactionSettlement(
            settleTarget.id,
            {
              amount: numericVal,
              date: settleDate,
              paymentMethod: settleMethod,
              notes: settleNotes,
            },
            idempotencyKey
          );
          if (!ok) {
            throw new Error(
              'Não foi possível concluir a baixa. Confira os dados ou tente novamente.'
            );
          }
        },
        {
          reconcile: async (key) => {
            const outcome = await reconcileIdempotentOperation('record_settlement', key);
            return outcome;
          },
        }
      );
      if (!result.skipped) {
        setSettleTarget(null);
      }
    } catch (err) {
      setSettleError(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir a baixa. Tente novamente.'
      );
    }
  };

  const handleExportCsv = () => {
    if (filteredRows.length === 0) {
      notify('Nenhum registro para exportar', 'info');
      return;
    }
    const headers = isRevenue
      ? [
          'Competência',
          'Vencimento',
          'Descrição',
          'Cliente',
          'Item',
          'Categoria',
          'Forma Pagamento',
          'Valor Total (R$)',
          'Recebido (R$)',
          'Pendente (R$)',
          'Status',
        ]
      : [
          'Competência',
          'Vencimento',
          'Descrição',
          'Fornecedor',
          'Categoria',
          'Forma Pagamento',
          'Valor Total (R$)',
          'Pago (R$)',
          'Pendente (R$)',
          'Status',
        ];

    const rows = filteredRows.map((t) =>
      isRevenue
        ? [
            formatDateBR(t.date),
            formatDateBR(t.dueDate),
            t.description,
            t.customerName || '',
            t.catalogItemName || '',
            t.category,
            t.paymentMethod,
            t.amount.toFixed(2).replace('.', ','),
            t.paidAmount.toFixed(2).replace('.', ','),
            t.remainingAmount.toFixed(2).replace('.', ','),
            t.computedStatus,
          ]
        : [
            formatDateBR(t.date),
            formatDateBR(t.dueDate),
            t.description,
            t.supplierName || '',
            t.category,
            t.paymentMethod,
            t.amount.toFixed(2).replace('.', ','),
            t.paidAmount.toFixed(2).replace('.', ','),
            t.remainingAmount.toFixed(2).replace('.', ','),
            t.computedStatus,
          ]
    );

    exportRowsToCsv(`neo-mei-${mode}-${todayIso}.csv`, headers, rows);
    notify('Exportação CSV concluída', 'success', `${filteredRows.length} registros exportados.`);
  };

  const pageMeta: Record<LedgerMode, { title: string; desc: string; cta: string }> = {
    receitas: {
      title: 'Receitas',
      desc: 'Controle de vendas e serviços com baixa imediata, parcial ou futura, histórico e estornos.',
      cta: 'Nova receita',
    },
    despesas: {
      title: 'Despesas',
      desc: 'Gestão de despesas operacionais, fornecedores, recorrências sem duplicidade e baixas parciais.',
      cta: 'Nova despesa',
    },
    'contas-receber': {
      title: 'Contas a receber',
      desc: 'Saldos pendentes, inadimplência por cliente, vencimentos próximos e recebimentos parciais ou totais.',
      cta: 'Nova conta a receber',
    },
    'contas-pagar': {
      title: 'Contas a pagar',
      desc: 'Obrigações abertas, vencimentos próximos e vencidos com pagamento parcial, total e estorno auditável.',
      cta: 'Nova conta a pagar',
    },
  };

  const meta = pageMeta[mode];

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title={meta.title}
        description={meta.desc}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </Button>
            <Button size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              {meta.cta}
            </Button>
          </>
        }
      />

      {/* Indicadores do módulo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          label={isRevenue ? 'Total faturado (ativo)' : 'Total de despesas (ativo)'}
          value={money(stats.totalBruto)}
          subtext={`${typeTransactions.filter((t) => t.computedStatus !== 'cancelado').length} lançamentos ativos`}
          tone={isRevenue ? 'revenue' : 'expense'}
        />
        <KpiCard
          label={isRevenue ? 'Recebido em caixa' : 'Pago em caixa'}
          value={money(stats.totalLiquidado)}
          subtext="Inclui baixas parciais e abate estornos"
          tone="primary"
        />
        <KpiCard
          label={isRevenue ? 'Saldo a receber' : 'Saldo a pagar'}
          value={money(stats.totalPendente)}
          subtext={
            stats.upcoming7Count > 0
              ? `Próx. 7 dias: ${money(stats.upcoming7Total)} (${stats.upcoming7Count})`
              : 'Sem vencimentos nos próximos 7 dias'
          }
          tone={stats.totalPendente > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label={isRevenue ? 'Em atraso (inadimplência)' : 'Contas vencidas'}
          value={money(stats.totalVencido)}
          subtext={
            stats.overdueCount > 0
              ? `${stats.overdueCount} título(s) vencido(s)`
              : 'Nenhum título vencido'
          }
          tone={stats.totalVencido > 0 ? 'expense' : 'default'}
        />
      </div>

      {/* Painel de clientes inadimplentes em Contas a Receber */}
      {mode === 'contas-receber' && stats.delinquentCustomers.length > 0 && (
        <Panel padding="sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-[#DC2626] shrink-0" />
              <h2 className="text-sm font-bold text-slate-900">
                Clientes com pendências vencidas ({stats.delinquentCustomers.length})
              </h2>
            </div>
            <span className="text-xs font-semibold text-[#DC2626] tabular-nums">
              Total vencido: {money(stats.totalVencido)}
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {stats.delinquentCustomers.slice(0, 6).map((c) => (
              <div
                key={c.name}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{c.name}</div>
                  <div className="text-slate-500">
                    {c.count} {c.count === 1 ? 'título vencido' : 'títulos vencidos'}
                  </div>
                </div>
                <span className="font-bold text-[#DC2626] tabular-nums shrink-0">
                  {money(c.overdueAmount)}
                </span>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* Barra de filtros, busca e ordenação */}
      <Panel padding="sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={
                isRevenue
                  ? 'Buscar descrição, cliente, item ou categoria...'
                  : 'Buscar descrição, fornecedor ou categoria...'
              }
              className={`${inputClassName} pl-9`}
            />
          </div>

          <select
            aria-label="Filtrar por status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className={inputClassName}
          >
            <option value="todos">Todos os status</option>
            <option value="em_aberto">Somente em aberto (pendente/parcial/vencido)</option>
            <option value="pendente">Pendente</option>
            <option value="parcial">Parcial</option>
            <option value="pago">{isRevenue ? 'Recebido' : 'Pago'}</option>
            <option value="atrasado">Vencido</option>
            <option value="cancelado">Cancelado</option>
          </select>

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
            {availableCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label={isRevenue ? 'Filtrar por cliente' : 'Filtrar por fornecedor'}
            value={partyFilter}
            onChange={(e) => {
              setPartyFilter(e.target.value);
              setPage(1);
            }}
            className={inputClassName}
          >
            <option value="todos">{isRevenue ? 'Todos os clientes' : 'Todos os fornecedores'}</option>
            {partyOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="flex gap-2">
            <select
              aria-label="Filtrar por período"
              value={periodScope}
              onChange={(e) => {
                setPeriodScope(e.target.value as 'all' | 'period');
                setPage(1);
              }}
              className={inputClassName}
            >
              <option value="all">Todo histórico</option>
              <option value="period">{periodRange.shortLabel}</option>
            </select>
          </div>
        </div>

        <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span className="tabular-nums">
            <strong className="text-slate-900">{filteredRows.length}</strong> lançamento(s) encontrado(s)
          </span>
          <div className="flex items-center gap-1.5">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
            <label htmlFor="ledger-sort" className="text-slate-500">
              Ordenar:
            </label>
            <select
              id="ledger-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="date_desc">Competência (mais recente)</option>
              <option value="due_asc">Vencimento (mais próximo)</option>
              <option value="amount_desc">Maior valor</option>
              <option value="amount_asc">Menor valor</option>
            </select>
          </div>
        </div>
      </Panel>

      {/* Tabela principal */}
      <Panel padding="none">
        {paginatedRows.length === 0 ? (
          <EmptyState
            title={`Nenhum lançamento em ${meta.title}`}
            description="Ajuste os filtros aplicados ou cadastre um novo registro financeiro."
            actionLabel={meta.cta}
            onAction={openCreateModal}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Descrição / Vínculo</th>
                    <th className="py-2.5 px-3">Categoria</th>
                    <th className="py-2.5 px-3">Datas</th>
                    <th className="py-2.5 px-3 text-right">Valor total</th>
                    <th className="py-2.5 px-3 text-right">
                      {isRevenue ? 'Recebido / Restante' : 'Pago / Restante'}
                    </th>
                    <th className="py-2.5 px-3">Situação</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {paginatedRows.map((tx) => {
                    const settlements = getTransactionSettlements(tx);
                    const isCancelled = tx.computedStatus === 'cancelado';
                    const canSettle = !isCancelled && tx.remainingAmount > 0;
                    const customStatusLabel =
                      tx.computedStatus === 'pago'
                        ? isRevenue
                          ? 'Recebido'
                          : 'Pago'
                        : tx.computedStatus === 'parcial'
                          ? isRevenue
                            ? 'Parcialmente recebido'
                            : 'Parcialmente pago'
                          : undefined;

                    return (
                      <tr
                        key={tx.id}
                        className={`hover:bg-slate-50/70 transition-colors ${
                          isCancelled ? 'opacity-65' : ''
                        }`}
                      >
                        <td className="py-3 px-4 max-w-[270px]">
                          <div className="font-medium text-slate-900 truncate flex items-center gap-1.5">
                            {tx.recurrence && (
                              <Repeat
                                className="h-3.5 w-3.5 text-slate-400 shrink-0"
                                aria-label="Despesa recorrente"
                              />
                            )}
                            <span className="truncate">{tx.description}</span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5">
                            {isRevenue && tx.customerName && (
                              <span className="truncate max-w-[160px]">{tx.customerName}</span>
                            )}
                            {!isRevenue && tx.supplierName && (
                              <span className="truncate max-w-[160px]">{tx.supplierName}</span>
                            )}
                            {isRevenue && tx.catalogItemName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate max-w-[140px]">
                                  {tx.quantity ? `${tx.quantity}× ` : ''}
                                  {tx.catalogItemName}
                                </span>
                              </>
                            )}
                            <span>{tx.paymentMethod}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                          {tx.category}
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                          <div>Comp. {formatDateBR(tx.date)}</div>
                          <div
                            className={
                              tx.computedStatus === 'atrasado'
                                ? 'text-[#DC2626] font-medium'
                                : 'text-slate-400'
                            }
                          >
                            Venc. {formatDateBR(tx.dueDate)}
                          </div>
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-semibold tabular-nums whitespace-nowrap ${
                            isCancelled
                              ? 'text-slate-400 line-through'
                              : isRevenue
                                ? 'text-[#16A34A]'
                                : 'text-[#DC2626]'
                          }`}
                        >
                          {money(tx.amount)}
                        </td>
                        <td className="py-3 px-3 text-right text-xs tabular-nums whitespace-nowrap">
                          <div className="font-medium text-slate-800">{money(tx.paidAmount)}</div>
                          <div className="text-slate-400">
                            {tx.remainingAmount > 0
                              ? `Resta ${money(tx.remainingAmount)}`
                              : 'Quitado'}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <StatusLabel status={tx.computedStatus} customText={customStatusLabel} />
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1">
                            {canSettle && (
                              <button
                                type="button"
                                onClick={() => openSettleModal(tx)}
                                title={isRevenue ? 'Registrar recebimento' : 'Registrar pagamento'}
                                className="h-8 px-2.5 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-[var(--color-brand-primary)] hover:text-[var(--color-brand-primary)] transition-colors"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>{isRevenue ? 'Receber' : 'Pagar'}</span>
                              </button>
                            )}
                            {settlements.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setHistoryTargetId(tx.id)}
                                title="Histórico de baixas e estornos"
                                aria-label="Histórico de baixas e estornos"
                                className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                              >
                                <History className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {!isCancelled && (
                              <button
                                type="button"
                                onClick={() => openEditModal(tx)}
                                title="Editar lançamento"
                                aria-label="Editar lançamento"
                                className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {!isCancelled && (
                              <button
                                type="button"
                                onClick={() => setCancelTarget(tx)}
                                title="Cancelar lançamento"
                                aria-label="Cancelar lançamento"
                                className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(tx)}
                              title="Excluir registro"
                              aria-label="Excluir registro"
                              className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-[#DC2626]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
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
              totalItems={filteredRows.length}
              onPageChange={setPage}
            />
          </>
        )}
      </Panel>

      {/* Modal Criar / Editar Lançamento */}
      <Modal
        open={formOpen}
        title={
          editingTx
            ? `Editar ${isRevenue ? 'receita' : 'despesa'}`
            : `Nova ${isRevenue ? 'receita' : 'despesa'}`
        }
        description={
          isRevenue
            ? 'Calcule automaticamente quantidade × valor unitário − desconto e defina o recebimento.'
            : 'Registre a despesa com controle de vencimento, pagamento imediato/parcial/futuro ou recorrência.'
        }
        onClose={closeFormModal}
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-3.5">
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
              {formError}
            </div>
          )}

          {isRevenue && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FieldLabel htmlFor="tx-customer" label="Cliente (opcional)">
                <select
                  id="tx-customer"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className={inputClassName}
                >
                  <option value="">Sem cliente vinculado</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </FieldLabel>

              <FieldLabel htmlFor="tx-catalog" label="Produto ou serviço (opcional)">
                <select
                  id="tx-catalog"
                  value={catalogItemId}
                  onChange={(e) => handleCatalogSelect(e.target.value)}
                  className={inputClassName}
                >
                  <option value="">Lançamento avulso</option>
                  {catalog
                    .filter((i) => i.active)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({formatBRL(item.salePrice)})
                      </option>
                    ))}
                </select>
              </FieldLabel>
            </div>
          )}

          {!isRevenue && (
            <FieldLabel htmlFor="tx-supplier" label="Fornecedor (opcional)">
              <input
                id="tx-supplier"
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Ex.: Distribuidora Central, Energia Elétrica, Fornecedor XYZ"
                className={inputClassName}
              />
            </FieldLabel>
          )}

          <FieldLabel htmlFor="tx-desc" label="Descrição *">
            <input
              id="tx-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                isRevenue
                  ? 'Ex.: Projeto de identidade visual ou venda de mercadoria'
                  : 'Ex.: Compra de insumos, internet, aluguel comercial'
              }
              className={inputClassName}
            />
          </FieldLabel>

          {isRevenue ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <FieldLabel htmlFor="tx-qty" label="Quantidade">
                <input
                  id="tx-qty"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
              <FieldLabel htmlFor="tx-unit" label="Valor unitário (R$) *">
                <input
                  id="tx-unit"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                  placeholder="0,00"
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
              <FieldLabel htmlFor="tx-disc" label="Desconto (R$)">
                <input
                  id="tx-disc"
                  type="number"
                  step="0.01"
                  min="0"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
              <FieldLabel label="Total líquido">
                <div className="h-11 sm:h-10 px-3 flex items-center rounded-lg bg-slate-50 border border-slate-200 text-sm font-bold text-[#16A34A] tabular-nums">
                  {formatBRL(computedRevenueTotal)}
                </div>
              </FieldLabel>
            </div>
          ) : (
            <FieldLabel htmlFor="tx-exp-amount" label="Valor total da despesa (R$) *">
              <input
                id="tx-exp-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={expenseAmount}
                onChange={(e) => setExpenseAmount(e.target.value)}
                placeholder="0,00"
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="tx-category" label="Categoria">
              <select
                id="tx-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={inputClassName}
              >
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </FieldLabel>

            <FieldLabel htmlFor="tx-method" label="Forma de pagamento">
              <select
                id="tx-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className={inputClassName}
              >
                {availablePaymentMethods.map((pm) => (
                  <option key={pm} value={pm}>
                    {pm}
                  </option>
                ))}
              </select>
            </FieldLabel>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="tx-comp-date" label="Data de competência">
              <input
                id="tx-comp-date"
                type="date"
                value={competenceDate}
                onChange={(e) => setCompetenceDate(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
            <FieldLabel htmlFor="tx-due-date" label="Data de vencimento">
              <input
                id="tx-due-date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
          </div>

          {isRevenue && (
            <FieldLabel htmlFor="tx-bucket" label="Natureza fiscal (DASN-SIMEI)">
              <select
                id="tx-bucket"
                value={activityBucket}
                onChange={(e) => setActivityBucket(e.target.value as 'comercio' | 'servicos')}
                className={inputClassName}
              >
                <option value="servicos">Prestação de serviços</option>
                <option value="comercio">Comércio / venda de mercadorias</option>
              </select>
            </FieldLabel>
          )}

          {!editingTx && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
              <FieldLabel
                htmlFor="tx-settle-mode"
                label={isRevenue ? 'Condição de recebimento' : 'Condição de pagamento'}
              >
                <select
                  id="tx-settle-mode"
                  value={settlementMode}
                  onChange={(e) =>
                    setSettlementMode(e.target.value as 'imediato' | 'parcial' | 'futuro')
                  }
                  className={inputClassName}
                >
                  <option value="imediato">
                    {isRevenue ? 'Recebido integralmente (entra no caixa)' : 'Pago integralmente (sai do caixa)'}
                  </option>
                  <option value="parcial">
                    {isRevenue ? 'Recebimento parcial inicial' : 'Pagamento parcial inicial'}
                  </option>
                  <option value="futuro">
                    {isRevenue ? 'A receber (pendente / futuro)' : 'A pagar (pendente / futuro)'}
                  </option>
                </select>
              </FieldLabel>

              {settlementMode === 'parcial' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FieldLabel htmlFor="tx-part-val" label="Valor já liquidado (R$) *">
                    <input
                      id="tx-part-val"
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={initialPaidAmount}
                      onChange={(e) => setInitialPaidAmount(e.target.value)}
                      placeholder="0,00"
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                  <FieldLabel htmlFor="tx-part-date" label="Data desta baixa">
                    <input
                      id="tx-part-date"
                      type="date"
                      value={initialPaidDate}
                      onChange={(e) => setInitialPaidDate(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                </div>
              )}

              {settlementMode === 'imediato' && (
                <FieldLabel htmlFor="tx-imm-date" label="Data efetiva no caixa">
                  <input
                    id="tx-imm-date"
                    type="date"
                    value={initialPaidDate}
                    onChange={(e) => setInitialPaidDate(e.target.value)}
                    className={`${inputClassName} tabular-nums`}
                  />
                </FieldLabel>
              )}
            </div>
          )}

          {/* Despesa recorrente (somente criação de despesa) */}
          {!isRevenue && !editingTx && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRecurring}
                  onChange={(e) => setIsRecurring(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                <span>Despesa recorrente (gera parcelas futuras evitando duplicidades)</span>
              </label>

              {isRecurring && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FieldLabel htmlFor="tx-rec-freq" label="Periodicidade">
                    <select
                      id="tx-rec-freq"
                      value={recurrenceFrequency}
                      onChange={(e) =>
                        setRecurrenceFrequency(e.target.value as 'mensal' | 'trimestral' | 'anual')
                      }
                      className={inputClassName}
                    >
                      <option value="mensal">Mensal</option>
                      <option value="trimestral">Trimestral</option>
                      <option value="anual">Anual</option>
                    </select>
                  </FieldLabel>
                  <FieldLabel htmlFor="tx-rec-count" label="Quantidade de ocorrências (2 a 24)">
                    <input
                      id="tx-rec-count"
                      type="number"
                      min="2"
                      max="24"
                      value={recurrenceCount}
                      onChange={(e) => setRecurrenceCount(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                </div>
              )}
            </div>
          )}

          <FieldLabel htmlFor="tx-notes" label="Observações (opcional)">
            <textarea
              id="tx-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Informações complementares, número de pedido ou nota..."
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
            />
          </FieldLabel>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={txFormSubmit.isSubmitting}
              onClick={closeFormModal}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              loading={txFormSubmit.isSubmitting}
              loadingLabel={editingTx ? 'Salvando...' : 'Registrando...'}
            >
              {editingTx ? 'Salvar alterações' : 'Registrar lançamento'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal de Baixa Parcial ou Total */}
      <Modal
        open={Boolean(settleTarget)}
        title={isRevenue ? 'Registrar recebimento' : 'Registrar pagamento'}
        description={
          settleTarget
            ? `${settleTarget.description} · Saldo pendente: ${formatBRL(getTransactionRemainingAmount(settleTarget))}`
            : undefined
        }
        onClose={closeSettleModal}
        maxWidthClass="max-w-md"
      >
        {settleTarget && (
          <form onSubmit={(e) => void handleSettleSubmit(e)} className="space-y-3.5">
            {settleError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
                {settleError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <div className="text-slate-500">Valor total</div>
                <div className="font-bold text-slate-900 tabular-nums mt-0.5">
                  {formatBRL(settleTarget.amount)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Saldo pendente</div>
                <div className="font-bold text-[var(--color-brand-primary)] tabular-nums mt-0.5">
                  {formatBRL(getTransactionRemainingAmount(settleTarget))}
                </div>
              </div>
            </div>

            <FieldLabel
              htmlFor="stl-amount"
              label="Valor desta baixa (R$) *"
              hint="Você pode informar um valor parcial ou o saldo pendente completo."
            >
              <input
                id="stl-amount"
                type="number"
                step="0.01"
                min="0.01"
                max={getTransactionRemainingAmount(settleTarget)}
                value={settleAmount}
                onChange={(e) => {
                  setSettleAmount(e.target.value);
                  setSettleError(null);
                }}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FieldLabel htmlFor="stl-date" label="Data efetiva no caixa">
                <input
                  id="stl-date"
                  type="date"
                  value={settleDate}
                  onChange={(e) => setSettleDate(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
              <FieldLabel htmlFor="stl-method" label="Forma de pagamento">
                <select
                  id="stl-method"
                  value={settleMethod}
                  onChange={(e) => setSettleMethod(e.target.value)}
                  className={inputClassName}
                >
                  {availablePaymentMethods.map((pm) => (
                    <option key={pm} value={pm}>
                      {pm}
                    </option>
                  ))}
                </select>
              </FieldLabel>
            </div>

            <FieldLabel htmlFor="stl-notes" label="Observação (opcional)">
              <input
                id="stl-notes"
                type="text"
                value={settleNotes}
                onChange={(e) => setSettleNotes(e.target.value)}
                placeholder="Ex.: Comprovante Pix, parcela 1 de 2..."
                className={inputClassName}
              />
            </FieldLabel>

            <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={settleSubmit.isSubmitting}
                onClick={closeSettleModal}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                loading={settleSubmit.isSubmitting}
                loadingLabel="Confirmando..."
              >
                Confirmar baixa
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal de Histórico de Baixas e Estornos */}
      <Modal
        open={Boolean(historyTarget)}
        title="Histórico de baixas e estornos"
        description={historyTarget?.description}
        onClose={() => setHistoryTargetId(null)}
        maxWidthClass="max-w-lg"
      >
        {historyTarget && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <div className="text-slate-500">Valor total</div>
                <div className="font-bold text-slate-900 tabular-nums mt-0.5">
                  {formatBRL(historyTarget.amount)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Liquidado</div>
                <div className="font-bold text-[#16A34A] tabular-nums mt-0.5">
                  {formatBRL(getTransactionPaidAmount(historyTarget))}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Pendente</div>
                <div className="font-bold text-amber-700 tabular-nums mt-0.5">
                  {formatBRL(getTransactionRemainingAmount(historyTarget))}
                </div>
              </div>
            </div>

            {(() => {
              const settlements = getTransactionSettlements(historyTarget);
              const reversedIds = new Set(
                settlements
                  .filter((s) => s.isReversal && s.reversedSettlementId)
                  .map((s) => s.reversedSettlementId as string)
              );

              return (
                <ul className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {settlements.map((s) => {
                    const isReversed = reversedIds.has(s.id);
                    return (
                      <li
                        key={s.id}
                        className="p-3 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            {s.isReversal
                              ? 'Estorno registrado'
                              : isRevenue
                                ? 'Recebimento registrado'
                                : 'Pagamento registrado'}
                            {' · '}
                            <span className="tabular-nums">{formatDateBR(s.date)}</span>
                          </div>
                          <div className="text-slate-500 mt-0.5">
                            {s.paymentMethod}
                            {s.notes ? ` · ${s.notes}` : ''}
                            {s.reason ? ` · Justificativa: ${s.reason}` : ''}
                          </div>
                          {isReversed && (
                            <div className="text-amber-700 font-medium mt-0.5">
                              Baixa já estornada
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`font-bold tabular-nums ${
                              s.isReversal ? 'text-[#DC2626]' : 'text-[#16A34A]'
                            }`}
                          >
                            {s.isReversal ? '-' : '+'} {formatBRL(s.amount)}
                          </span>
                          {!s.isReversal && !isReversed && historyTarget.status !== 'cancelado' && (
                            <button
                              type="button"
                              onClick={() => {
                                reversalSubmit.reset();
                                setReversalPrompt({
                                  txId: historyTarget.id,
                                  settlementId: s.id,
                                  amount: s.amount,
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-slate-600 hover:border-[#DC2626] hover:text-[#DC2626]"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Estornar
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              );
            })()}
          </div>
        )}
      </Modal>

      {/* Confirmação de Estorno com Justificativa Obrigatória */}
      <ConfirmModal
        open={Boolean(reversalPrompt)}
        title="Confirmar estorno de baixa"
        description={
          reversalPrompt
            ? `Você está estornando ${formatBRL(reversalPrompt.amount)}. O valor será abatido do caixa e o saldo pendente do lançamento será reaberto automaticamente.`
            : ''
        }
        confirmLabel="Confirmar estorno"
        requireReason
        reasonLabel="Justificativa do estorno *"
        reasonPlaceholder="Ex.: Transferência devolvida, lançamento em duplicidade ou erro no valor..."
        onCancel={() => {
          if (reversalSubmit.isSubmitting) return;
          reversalSubmit.reset();
          setReversalPrompt(null);
        }}
        onConfirm={async (reason) => {
          if (!reversalPrompt || !reason) return;
          const result = await reversalSubmit.submit(
            {
              txId: reversalPrompt.txId,
              settlementId: reversalPrompt.settlementId,
              reason: reason.trim(),
              reversalDate: todayIso,
            },
            async (idempotencyKey) => {
              const ok = await reverseTransactionSettlement(
                reversalPrompt.txId,
                reversalPrompt.settlementId,
                reason,
                {
                  reversalDate: todayIso,
                  idempotencyKey,
                }
              );
              if (!ok) {
                throw new Error('Não foi possível estornar a baixa. Tente novamente.');
              }
            },
            {
              reconcile: (key) => reconcileIdempotentOperation('reverse_settlement', key),
            }
          );
          if (!result.skipped) {
            setReversalPrompt(null);
          }
        }}
      />

      {/* Confirmação de Cancelamento */}
      <ConfirmModal
        open={Boolean(cancelTarget)}
        title="Cancelar lançamento"
        description={
          cancelTarget
            ? `O lançamento "${cancelTarget.description}" (${formatBRL(cancelTarget.amount)}) será marcado como cancelado e excluído dos indicadores, fluxo de caixa e faturamento anual.`
            : ''
        }
        confirmLabel="Cancelar lançamento"
        requireReason
        reasonLabel="Motivo do cancelamento *"
        reasonPlaceholder="Ex.: Venda cancelada pelo cliente, pedido desistido..."
        onCancel={() => {
          if (cancelSubmit.isSubmitting) return;
          cancelSubmit.reset();
          setCancelTarget(null);
        }}
        onConfirm={async (reason) => {
          if (!cancelTarget) return;
          const result = await cancelSubmit.submit(
            { txId: cancelTarget.id, reason: (reason ?? '').trim() },
            async (idempotencyKey) => {
              await cancelTransaction(cancelTarget.id, { reason, idempotencyKey });
            },
            {
              reconcile: (key) => reconcileIdempotentOperation('cancel_transaction', key),
            }
          );
          if (!result.skipped) {
            setCancelTarget(null);
          }
        }}
      />

      {/* Confirmação de Exclusão */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Excluir lançamento permanentemente"
        description={
          deleteTarget
            ? `Deseja remover permanentemente "${deleteTarget.description}"? Se preferir manter histórico auditável, utilize a opção Cancelar.`
            : ''
        }
        confirmLabel="Excluir registro"
        onCancel={() => {
          if (deleteSubmit.isSubmitting) return;
          deleteSubmit.reset();
          setDeleteTarget(null);
        }}
        onConfirm={async () => {
          if (!deleteTarget) return;
          const result = await deleteSubmit.submit(
            { txId: deleteTarget.id },
            async (idempotencyKey) => {
              await deleteTransaction(deleteTarget.id, idempotencyKey);
            },
            {
              reconcile: (key) => reconcileIdempotentOperation('delete_transaction', key),
            }
          );
          if (!result.skipped) {
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
};

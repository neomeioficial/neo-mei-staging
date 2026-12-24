import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import { calculateCustomerFinancialProfile } from '../../services/financial/financialCalculationService';
import { exportRowsToCsv } from '../../services/export/exportService';
import { formatCpfCnpjMask, formatDateBR } from '../../domain/formatters';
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
import { Customer } from '../../types/domain';

const PAGE_SIZE = 10;

export const ClientsPage: React.FC = () => {
  const { workspace, addCustomer, updateCustomer, deleteCustomer, notify } = useApp();
  const { money } = useCurrencyDisplay();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'ativo' | 'inativo' | 'inadimplente'>('todos');
  const [page, setPage] = useState(1);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [name, setName] = useState('');
  const [docType, setDocType] = useState<'CPF' | 'CNPJ'>('CNPJ');
  const [docNumber, setDocNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [status, setStatus] = useState<'ativo' | 'inativo'>('ativo');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [dossierCustomerId, setDossierCustomerId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);

  const company = workspace?.company;
  const customers = workspace?.customers ?? [];
  const transactions = workspace?.transactions ?? [];
  const todayIso = new Date().toISOString().slice(0, 10);

  const customerProfiles = useMemo(
    () =>
      customers.map((customer) =>
        calculateCustomerFinancialProfile(customer, transactions, todayIso)
      ),
    [customers, todayIso, transactions]
  );

  const totals = useMemo(() => {
    const activeCount = customerProfiles.filter((p) => p.customer.status === 'ativo').length;
    const delinquentCount = customerProfiles.filter((p) => p.isDelinquent).length;
    const totalPending = customerProfiles.reduce((s, p) => s + p.pendingBalance, 0);
    const totalBilled = customerProfiles.reduce((s, p) => s + p.totalPurchased, 0);
    return { activeCount, delinquentCount, totalPending, totalBilled };
  }, [customerProfiles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customerProfiles.filter((p) => {
      if (statusFilter === 'ativo' && p.customer.status !== 'ativo') return false;
      if (statusFilter === 'inativo' && p.customer.status !== 'inativo') return false;
      if (statusFilter === 'inadimplente' && !p.isDelinquent) return false;
      if (q) {
        const hay = [
          p.customer.name,
          p.customer.documentNumber,
          p.customer.email,
          p.customer.phone,
          p.customer.city,
          p.customer.address,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [customerProfiles, search, statusFilter]);

  const paginated = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  const dossierProfile = useMemo(
    () => customerProfiles.find((p) => p.customer.id === dossierCustomerId) ?? null,
    [customerProfiles, dossierCustomerId]
  );

  if (!company) return null;

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setName('');
    setDocType('CNPJ');
    setDocNumber('');
    setPhone('');
    setEmail('');
    setAddress('');
    setCity(company.city ? `${company.city}${company.state ? ` - ${company.state}` : ''}` : '');
    setStatus('ativo');
    setNotes('');
    setFormOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditing(c);
    setFormError(null);
    setName(c.name);
    setDocType(c.documentType);
    setDocNumber(c.documentNumber === 'Não informado' ? '' : c.documentNumber);
    setPhone(c.phone);
    setEmail(c.email);
    setAddress(c.address ?? '');
    setCity(c.city);
    setStatus(c.status);
    setNotes(c.notes ?? '');
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Informe o nome completo ou razão social do cliente.');
      return;
    }

    const payload = {
      name: name.trim(),
      documentType: docType,
      documentNumber: docNumber.trim() || 'Não informado',
      email: email.trim(),
      phone: phone.trim(),
      address: address.trim() || undefined,
      city: city.trim(),
      status,
      notes: notes.trim() || undefined,
    };

    if (editing) {
      await updateCustomer(editing.id, payload);
    } else {
      await addCustomer({
        ...payload,
        totalBilled: 0,
        isDemoData: company.isDemoData,
      });
    }
    setFormOpen(false);
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) {
      notify('Nenhum cliente para exportar', 'info');
      return;
    }
    exportRowsToCsv(
      `neo-mei-clientes-${todayIso}.csv`,
      [
        'Nome',
        'Documento',
        'Telefone',
        'E-mail',
        'Cidade',
        'Status',
        'Total Comprado (R$)',
        'Total Recebido (R$)',
        'Saldo Pendente (R$)',
        'Inadimplente',
      ],
      filtered.map((p) => [
        p.customer.name,
        p.customer.documentNumber,
        p.customer.phone,
        p.customer.email,
        p.customer.city,
        p.customer.status,
        p.totalPurchased.toFixed(2).replace('.', ','),
        p.totalReceived.toFixed(2).replace('.', ','),
        p.pendingBalance.toFixed(2).replace('.', ','),
        p.isDelinquent ? 'Sim' : 'Não',
      ])
    );
    notify('Lista de clientes exportada em CSV', 'success');
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Clientes"
        description="Cadastro completo sem limites artificiais, com ficha financeira individual e controle de inadimplência."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </Button>
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Novo cliente
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          label="Total de clientes"
          value={String(customers.length)}
          subtext={`${totals.activeCount} ativo(s)`}
        />
        <KpiCard
          label="Total comprado"
          value={money(totals.totalBilled)}
          subtext="Receitas vinculadas ativas"
          tone="revenue"
        />
        <KpiCard
          label="Saldo pendente"
          value={money(totals.totalPending)}
          subtext="A receber dos clientes"
          tone={totals.totalPending > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="Clientes inadimplentes"
          value={String(totals.delinquentCount)}
          subtext={
            totals.delinquentCount > 0 ? 'Possuem parcelas vencidas' : 'Carteira adimplente'
          }
          tone={totals.delinquentCount > 0 ? 'expense' : 'default'}
        />
      </div>

      {/* Busca e filtros */}
      <Panel padding="sm">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar por nome, CPF/CNPJ, telefone, e-mail ou cidade..."
              className={`${inputClassName} pl-9`}
            />
          </div>
          <select
            aria-label="Filtrar status de clientes"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'todos' | 'ativo' | 'inativo' | 'inadimplente');
              setPage(1);
            }}
            className={inputClassName}
          >
            <option value="todos">Todos os clientes</option>
            <option value="ativo">Somente ativos</option>
            <option value="inativo">Somente inativos</option>
            <option value="inadimplente">Com parcelas vencidas</option>
          </select>
        </div>
      </Panel>

      {/* Tabela */}
      <Panel padding="none">
        {paginated.length === 0 ? (
          <EmptyState
            title="Nenhum cliente encontrado"
            description="Cadastre seus clientes para acompanhar histórico de compras, recebimentos e pendências."
            actionLabel="Cadastrar cliente"
            onAction={openCreate}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[780px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Cliente</th>
                    <th className="py-2.5 px-3">Contato</th>
                    <th className="py-2.5 px-3 text-right">Total comprado</th>
                    <th className="py-2.5 px-3 text-right">Saldo pendente</th>
                    <th className="py-2.5 px-3">Última compra</th>
                    <th className="py-2.5 px-3">Situação</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {paginated.map((p) => (
                    <tr key={p.customer.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 max-w-[240px]">
                        <div className="font-medium text-slate-900 truncate flex items-center gap-1.5">
                          <span className="truncate">{p.customer.name}</span>
                          {p.isDelinquent && (
                            <AlertTriangle
                              className="h-3.5 w-3.5 text-[#DC2626] shrink-0"
                              aria-label="Cliente inadimplente"
                            />
                          )}
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums truncate">
                          {p.customer.documentNumber}
                          {p.customer.city ? ` · ${p.customer.city}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600">
                        <div className="tabular-nums">{p.customer.phone || '—'}</div>
                        <div className="text-slate-400 truncate max-w-[180px]">
                          {p.customer.email || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {money(p.totalPurchased)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-semibold tabular-nums whitespace-nowrap ${
                          p.isDelinquent
                            ? 'text-[#DC2626]'
                            : p.pendingBalance > 0
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {money(p.pendingBalance)}
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {p.lastPurchaseDate ? formatDateBR(p.lastPurchaseDate) : 'Sem compras'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <StatusLabel status={p.customer.status} />
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setDossierCustomerId(p.customer.id)}
                            title="Abrir ficha individual"
                            className="h-8 px-2.5 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-[var(--color-brand-primary)] hover:text-[var(--color-brand-primary)]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Ficha</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(p.customer)}
                            aria-label="Editar cliente"
                            className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(p.customer)}
                            aria-label="Excluir cliente"
                            className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-[#DC2626]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar
              page={page}
              pageSize={PAGE_SIZE}
              totalItems={filtered.length}
              onPageChange={setPage}
            />
          </>
        )}
      </Panel>

      {/* Modal Cadastro / Edição */}
      <Modal
        open={formOpen}
        title={editing ? 'Editar cliente' : 'Novo cliente'}
        description="Preencha os dados cadastrais. CPF/CNPJ e endereço são opcionais."
        onClose={() => setFormOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
              {formError}
            </div>
          )}

          <FieldLabel htmlFor="cust-name" label="Nome completo ou razão social *">
            <input
              id="cust-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Studio Bela Forma Ltda"
              className={inputClassName}
            />
          </FieldLabel>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FieldLabel htmlFor="cust-doctype" label="Documento">
              <select
                id="cust-doctype"
                value={docType}
                onChange={(e) => {
                  const next = e.target.value as 'CPF' | 'CNPJ';
                  setDocType(next);
                  setDocNumber(formatCpfCnpjMask(docNumber, next));
                }}
                className={inputClassName}
              >
                <option value="CNPJ">CNPJ</option>
                <option value="CPF">CPF</option>
              </select>
            </FieldLabel>
            <div className="sm:col-span-2">
              <FieldLabel htmlFor="cust-doc" label="CPF / CNPJ (opcional)">
                <input
                  id="cust-doc"
                  type="text"
                  value={docNumber}
                  onChange={(e) => setDocNumber(formatCpfCnpjMask(e.target.value, docType))}
                  placeholder={docType === 'CNPJ' ? '00.000.000/0001-00' : '000.000.000-00'}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="cust-phone" label="Telefone / WhatsApp">
              <input
                id="cust-phone"
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(11) 99999-0000"
                className={inputClassName}
              />
            </FieldLabel>
            <FieldLabel htmlFor="cust-email" label="E-mail">
              <input
                id="cust-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="contato@cliente.com.br"
                className={inputClassName}
              />
            </FieldLabel>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="cust-address" label="Endereço (opcional)">
              <input
                id="cust-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Rua, número, bairro"
                className={inputClassName}
              />
            </FieldLabel>
            <FieldLabel htmlFor="cust-city" label="Cidade / UF">
              <input
                id="cust-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="São Paulo - SP"
                className={inputClassName}
              />
            </FieldLabel>
          </div>

          <FieldLabel htmlFor="cust-status" label="Situação cadastral">
            <select
              id="cust-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'ativo' | 'inativo')}
              className={inputClassName}
            >
              <option value="ativo">Ativo</option>
              <option value="inativo">Inativo</option>
            </select>
          </FieldLabel>

          <FieldLabel htmlFor="cust-notes" label="Observações">
            <textarea
              id="cust-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Condições de pagamento, preferências ou anotações..."
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
            />
          </FieldLabel>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit">{editing ? 'Salvar alterações' : 'Cadastrar cliente'}</Button>
          </div>
        </form>
      </Modal>

      {/* Ficha Individual do Cliente */}
      <Modal
        open={Boolean(dossierProfile)}
        title={dossierProfile ? dossierProfile.customer.name : 'Ficha do cliente'}
        description={
          dossierProfile
            ? `${dossierProfile.customer.documentNumber}${dossierProfile.customer.phone ? ` · ${dossierProfile.customer.phone}` : ''}${dossierProfile.customer.email ? ` · ${dossierProfile.customer.email}` : ''}`
            : undefined
        }
        onClose={() => setDossierCustomerId(null)}
        maxWidthClass="max-w-2xl"
      >
        {dossierProfile && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Total comprado</div>
                <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                  {money(dossierProfile.totalPurchased)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Total recebido</div>
                <div className="mt-1 text-sm font-bold text-[#16A34A] tabular-nums">
                  {money(dossierProfile.totalReceived)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Saldo pendente</div>
                <div className="mt-1 text-sm font-bold text-amber-700 tabular-nums">
                  {money(dossierProfile.pendingBalance)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Inadimplência</div>
                <div
                  className={`mt-1 text-sm font-bold tabular-nums ${
                    dossierProfile.isDelinquent ? 'text-[#DC2626]' : 'text-[#16A34A]'
                  }`}
                >
                  {dossierProfile.isDelinquent
                    ? money(dossierProfile.overdueBalance)
                    : 'Em dia'}
                </div>
              </div>
            </div>

            {(dossierProfile.customer.address || dossierProfile.customer.notes) && (
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                {dossierProfile.customer.address && (
                  <div>
                    <strong className="text-slate-800">Endereço:</strong>{' '}
                    {dossierProfile.customer.address}
                    {dossierProfile.customer.city ? ` · ${dossierProfile.customer.city}` : ''}
                  </div>
                )}
                {dossierProfile.customer.notes && (
                  <div>
                    <strong className="text-slate-800">Observações:</strong>{' '}
                    {dossierProfile.customer.notes}
                  </div>
                )}
              </div>
            )}

            <div>
              <h3 className="text-xs font-bold text-slate-900 mb-2">
                Histórico de compras ({dossierProfile.purchaseHistory.length})
              </h3>
              {dossierProfile.purchaseHistory.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500 border border-slate-200 rounded-lg">
                  Nenhuma receita vinculada a este cliente até o momento.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 px-3">Data</th>
                        <th className="py-2 px-3">Descrição</th>
                        <th className="py-2 px-3 text-right">Valor</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {dossierProfile.purchaseHistory.map((tx) => (
                        <tr key={tx.id}>
                          <td className="py-2 px-3 tabular-nums text-slate-600">
                            {formatDateBR(tx.date)}
                          </td>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {tx.description}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold text-[#16A34A] tabular-nums">
                            {money(tx.amount)}
                          </td>
                          <td className="py-2 px-3">
                            <StatusLabel status={tx.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Excluir cliente"
        description={
          deleteTarget
            ? `Deseja remover "${deleteTarget.name}" do cadastro de clientes? Os lançamentos financeiros já registrados permanecem preservados.`
            : ''
        }
        confirmLabel="Excluir cliente"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          void deleteCustomer(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Download,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import { calculateCatalogItemPerformance } from '../../services/financial/financialCalculationService';
import { exportRowsToCsv } from '../../services/export/exportService';
import { formatDateBR, formatPercent } from '../../domain/formatters';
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
import { CatalogItem, CatalogItemType } from '../../types/domain';

const PAGE_SIZE = 10;

export const CatalogPage: React.FC = () => {
  const { workspace, addCatalogItem, updateCatalogItem, deleteCatalogItem, notify } = useApp();
  const { money } = useCurrencyDisplay();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'todos' | CatalogItemType>('todos');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'ativos' | 'inativos'>('todos');
  const [page, setPage] = useState(1);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [itemType, setItemType] = useState<CatalogItemType>('servico');
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('un');
  const [unitCost, setUnitCost] = useState('0');
  const [salePrice, setSalePrice] = useState('');
  const [trackStock, setTrackStock] = useState(false);
  const [stockQuantity, setStockQuantity] = useState('0');
  const [minStock, setMinStock] = useState('0');
  const [active, setActive] = useState(true);
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [perfItemId, setPerfItemId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CatalogItem | null>(null);

  const company = workspace?.company;
  const catalog = workspace?.catalog ?? [];
  const transactions = workspace?.transactions ?? [];
  const todayIso = new Date().toISOString().slice(0, 10);

  const performances = useMemo(
    () => catalog.map((item) => calculateCatalogItemPerformance(item, transactions)),
    [catalog, transactions]
  );

  const totals = useMemo(() => {
    const activeItems = performances.filter((p) => p.item.active);
    const productsCount = catalog.filter((i) => i.type === 'produto').length;
    const servicesCount = catalog.filter((i) => i.type === 'servico').length;
    const avgMargin =
      activeItems.length > 0
        ? activeItems.reduce((s, p) => s + p.grossMarginPercent, 0) / activeItems.length
        : 0;
    const lowStockCount = catalog.filter(
      (i) =>
        i.type === 'produto' &&
        i.trackStock &&
        (i.stockQuantity ?? 0) <= (i.minStock ?? 0)
    ).length;
    return { productsCount, servicesCount, avgMargin, lowStockCount };
  }, [catalog, performances]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return performances.filter((p) => {
      if (typeFilter !== 'todos' && p.item.type !== typeFilter) return false;
      if (statusFilter === 'ativos' && !p.item.active) return false;
      if (statusFilter === 'inativos' && p.item.active) return false;
      if (q) {
        const hay = [p.item.name, p.item.sku, p.item.category, p.item.description]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [performances, search, statusFilter, typeFilter]);

  const paginated = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, page]);

  const selectedPerf = useMemo(
    () => performances.find((p) => p.item.id === perfItemId) ?? null,
    [perfItemId, performances]
  );

  if (!company) return null;

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setItemType(company.activityType === 'comercio' ? 'produto' : 'servico');
    setSku('');
    setName('');
    setCategory('');
    setUnit('un');
    setUnitCost('0');
    setSalePrice('');
    setTrackStock(false);
    setStockQuantity('0');
    setMinStock('0');
    setActive(true);
    setDescription('');
    setFormOpen(true);
  };

  const openEdit = (item: CatalogItem) => {
    setEditing(item);
    setFormError(null);
    setItemType(item.type);
    setSku(item.sku);
    setName(item.name);
    setCategory(item.category);
    setUnit(item.unit);
    setUnitCost(String(item.unitCost));
    setSalePrice(String(item.salePrice));
    setTrackStock(item.type === 'produto' && Boolean(item.trackStock));
    setStockQuantity(String(item.stockQuantity ?? 0));
    setMinStock(String(item.minStock ?? 0));
    setActive(item.active);
    setDescription(item.description ?? '');
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const costVal = Math.max(0, Number(unitCost) || 0);
    const priceVal = Number(salePrice) || 0;

    if (!name.trim()) {
      setFormError('Informe o nome do produto ou serviço.');
      return;
    }
    if (priceVal <= 0) {
      setFormError('Informe um preço de venda maior que zero.');
      return;
    }

    const isProduct = itemType === 'produto';
    const payload: Omit<CatalogItem, 'id' | 'companyId'> = {
      type: itemType,
      sku: sku.trim() || `${isProduct ? 'PRD' : 'SRV'}-${Date.now().toString().slice(-4)}`,
      name: name.trim(),
      category: category.trim() || (isProduct ? 'Produtos' : 'Serviços'),
      unit: unit.trim() || 'un',
      unitCost: costVal,
      salePrice: priceVal,
      trackStock: isProduct ? trackStock : false,
      stockQuantity: isProduct && trackStock ? Math.max(0, Number(stockQuantity) || 0) : undefined,
      minStock: isProduct && trackStock ? Math.max(0, Number(minStock) || 0) : undefined,
      active,
      description: description.trim() || undefined,
      isDemoData: company.isDemoData,
    };

    if (editing) {
      await updateCatalogItem(editing.id, payload);
    } else {
      await addCatalogItem(payload);
    }
    setFormOpen(false);
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) {
      notify('Nenhum item para exportar', 'info');
      return;
    }
    exportRowsToCsv(
      `neo-mei-catalogo-${todayIso}.csv`,
      [
        'Código',
        'Nome',
        'Tipo',
        'Categoria',
        'Custo (R$)',
        'Preço Venda (R$)',
        'Margem Estimada (%)',
        'Estoque',
        'Vendas (Qtd)',
        'Receita Gerada (R$)',
        'Status',
      ],
      filtered.map((p) => [
        p.item.sku,
        p.item.name,
        p.item.type === 'produto' ? 'Produto' : 'Serviço',
        p.item.category,
        p.item.unitCost.toFixed(2).replace('.', ','),
        p.item.salePrice.toFixed(2).replace('.', ','),
        p.grossMarginPercent.toFixed(1).replace('.', ','),
        p.item.type === 'produto' && p.item.trackStock ? String(p.item.stockQuantity ?? 0) : 'N/A',
        String(p.unitsSold),
        p.grossRevenue.toFixed(2).replace('.', ','),
        p.item.active ? 'Ativo' : 'Inativo',
      ])
    );
    notify('Catálogo exportado em CSV', 'success');
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Produtos e serviços"
        description="Gerencie catálogo, margem estimada, histórico de vendas e controle opcional de estoque para produtos."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </Button>
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Novo item
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          label="Itens cadastrados"
          value={String(catalog.length)}
          subtext={`${totals.productsCount} produto(s) · ${totals.servicesCount} serviço(s)`}
        />
        <KpiCard
          label="Margem média estimada"
          value={formatPercent(totals.avgMargin)}
          subtext="Sobre preço de venda dos ativos"
          tone="primary"
        />
        <KpiCard
          label="Receita vinculada"
          value={money(performances.reduce((s, p) => s + p.grossRevenue, 0))}
          subtext="Soma das vendas do catálogo"
          tone="revenue"
        />
        <KpiCard
          label="Alertas de estoque"
          value={String(totals.lowStockCount)}
          subtext={
            totals.lowStockCount > 0
              ? 'Produto(s) no estoque mínimo'
              : 'Sem rupturas nos itens monitorados'
          }
          tone={totals.lowStockCount > 0 ? 'warning' : 'default'}
        />
      </div>

      {/* Filtros */}
      <Panel padding="sm">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar por nome, código SKU ou categoria..."
              className={`${inputClassName} pl-9`}
            />
          </div>
          <select
            aria-label="Filtrar tipo de item"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value as 'todos' | CatalogItemType);
              setPage(1);
            }}
            className={inputClassName}
          >
            <option value="todos">Produtos e serviços</option>
            <option value="produto">Somente produtos</option>
            <option value="servico">Somente serviços</option>
          </select>
          <select
            aria-label="Filtrar status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'todos' | 'ativos' | 'inativos');
              setPage(1);
            }}
            className={inputClassName}
          >
            <option value="todos">Ativos e inativos</option>
            <option value="ativos">Somente ativos</option>
            <option value="inativos">Somente inativos</option>
          </select>
        </div>
      </Panel>

      {/* Tabela */}
      <Panel padding="none">
        {paginated.length === 0 ? (
          <EmptyState
            title="Catálogo vazio"
            description="Cadastre produtos ou serviços para agilizar lançamentos de receitas e analisar margens."
            actionLabel="Cadastrar item"
            onAction={openCreate}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Item / Código</th>
                    <th className="py-2.5 px-3">Tipo / Categoria</th>
                    <th className="py-2.5 px-3 text-right">Custo</th>
                    <th className="py-2.5 px-3 text-right">Preço de venda</th>
                    <th className="py-2.5 px-3 text-right">Margem</th>
                    <th className="py-2.5 px-3">Estoque</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {paginated.map((p) => {
                    const isLowStock =
                      p.item.type === 'produto' &&
                      p.item.trackStock &&
                      (p.item.stockQuantity ?? 0) <= (p.item.minStock ?? 0);

                    return (
                      <tr key={p.item.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 max-w-[240px]">
                          <div className="font-medium text-slate-900 truncate">{p.item.name}</div>
                          <div className="text-xs text-slate-500 tabular-nums">
                            {p.item.sku} · {p.unitsSold} venda(s)
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                          <div>{p.item.type === 'produto' ? 'Produto' : 'Serviço'}</div>
                          <div className="text-slate-400">{p.item.category}</div>
                        </td>
                        <td className="py-3 px-3 text-right text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {money(p.item.unitCost)}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {money(p.item.salePrice)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right text-xs font-semibold tabular-nums whitespace-nowrap ${
                            p.grossMarginPercent >= 30
                              ? 'text-[#16A34A]'
                              : p.grossMarginPercent > 0
                                ? 'text-amber-700'
                                : 'text-[#DC2626]'
                          }`}
                        >
                          {formatPercent(p.grossMarginPercent)}
                        </td>
                        <td className="py-3 px-3 text-xs whitespace-nowrap">
                          {p.item.type === 'produto' && p.item.trackStock ? (
                            <span
                              className={`inline-flex items-center gap-1 tabular-nums font-medium ${
                                isLowStock ? 'text-[#DC2626]' : 'text-slate-700'
                              }`}
                            >
                              {isLowStock && <AlertTriangle className="h-3.5 w-3.5" />}
                              {p.item.stockQuantity ?? 0} {p.item.unit}
                            </span>
                          ) : (
                            <span className="text-slate-400">Não controlado</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <StatusLabel status={p.item.active ? 'ativo' : 'inativo'} />
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setPerfItemId(p.item.id)}
                              title="Desempenho e vendas"
                              className="h-8 px-2.5 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-[var(--color-brand-primary)] hover:text-[var(--color-brand-primary)]"
                            >
                              <BarChart3 className="h-3.5 w-3.5" />
                              <span>Vendas</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEdit(p.item)}
                              aria-label="Editar item"
                              className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(p.item)}
                              aria-label="Excluir item"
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
              totalItems={filtered.length}
              onPageChange={setPage}
            />
          </>
        )}
      </Panel>

      {/* Modal Criar / Editar */}
      <Modal
        open={formOpen}
        title={editing ? 'Editar item do catálogo' : 'Novo produto ou serviço'}
        description="Serviços permanecem simplificados; produtos podem ativar controle de estoque opcional."
        onClose={() => setFormOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {formError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="cat-type" label="Tipo *">
              <select
                id="cat-type"
                value={itemType}
                onChange={(e) => {
                  const next = e.target.value as CatalogItemType;
                  setItemType(next);
                  if (next === 'servico') setTrackStock(false);
                }}
                className={inputClassName}
              >
                <option value="servico">Serviço</option>
                <option value="produto">Produto</option>
              </select>
            </FieldLabel>
            <FieldLabel htmlFor="cat-sku" label="Código / SKU (opcional)">
              <input
                id="cat-sku"
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="Ex.: SRV-01 ou PRD-01"
                className={inputClassName}
              />
            </FieldLabel>
          </div>

          <FieldLabel htmlFor="cat-name" label="Nome *">
            <input
              id="cat-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={itemType === 'produto' ? 'Ex.: Kit Café Especial 500g' : 'Ex.: Consultoria Mensal'}
              className={inputClassName}
            />
          </FieldLabel>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="cat-category" label="Categoria">
              <input
                id="cat-category"
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Ex.: Design, Alimentos, Manutenção"
                className={inputClassName}
              />
            </FieldLabel>
            <FieldLabel htmlFor="cat-unit" label="Unidade">
              <input
                id="cat-unit"
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="un, h, m², kg, serviço"
                className={inputClassName}
              />
            </FieldLabel>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="cat-cost" label="Custo unitário (R$)">
              <input
                id="cat-cost"
                type="number"
                step="0.01"
                min="0"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
            <FieldLabel htmlFor="cat-price" label="Preço de venda (R$) *">
              <input
                id="cat-price"
                type="number"
                step="0.01"
                min="0.01"
                value={salePrice}
                onChange={(e) => setSalePrice(e.target.value)}
                placeholder="0,00"
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
          </div>

          {/* Controle de estoque opcional SOMENTE para produtos */}
          {itemType === 'produto' && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={trackStock}
                  onChange={(e) => setTrackStock(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                <span>Ativar controle simples de estoque (baixa automática ao registrar venda)</span>
              </label>

              {trackStock && (
                <div className="grid grid-cols-2 gap-3">
                  <FieldLabel htmlFor="cat-stock-qty" label="Estoque atual">
                    <input
                      id="cat-stock-qty"
                      type="number"
                      min="0"
                      value={stockQuantity}
                      onChange={(e) => setStockQuantity(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                  <FieldLabel htmlFor="cat-stock-min" label="Estoque mínimo (alerta)">
                    <input
                      id="cat-stock-min"
                      type="number"
                      min="0"
                      value={minStock}
                      onChange={(e) => setMinStock(e.target.value)}
                      className={`${inputClassName} tabular-nums`}
                    />
                  </FieldLabel>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="cat-active" label="Situação">
              <select
                id="cat-active"
                value={active ? 'ativo' : 'inativo'}
                onChange={(e) => setActive(e.target.value === 'ativo')}
                className={inputClassName}
              >
                <option value="ativo">Ativo no catálogo</option>
                <option value="inativo">Inativo</option>
              </select>
            </FieldLabel>
          </div>

          <FieldLabel htmlFor="cat-desc" label="Descrição complementar (opcional)">
            <textarea
              id="cat-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Detalhes do escopo ou especificações..."
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20"
            />
          </FieldLabel>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit">{editing ? 'Salvar alterações' : 'Adicionar ao catálogo'}</Button>
          </div>
        </form>
      </Modal>

      {/* Modal Histórico de Vendas e Desempenho */}
      <Modal
        open={Boolean(selectedPerf)}
        title={selectedPerf ? `Desempenho — ${selectedPerf.item.name}` : 'Desempenho'}
        description={
          selectedPerf
            ? `${selectedPerf.item.sku} · ${selectedPerf.item.type === 'produto' ? 'Produto' : 'Serviço'}`
            : undefined
        }
        onClose={() => setPerfItemId(null)}
        maxWidthClass="max-w-2xl"
      >
        {selectedPerf && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Unidades vendidas</div>
                <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                  {selectedPerf.unitsSold} {selectedPerf.item.unit}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Receita gerada</div>
                <div className="mt-1 text-sm font-bold text-[#16A34A] tabular-nums">
                  {money(selectedPerf.grossRevenue)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Lucro estimado</div>
                <div className="mt-1 text-sm font-bold text-[var(--color-brand-primary)] tabular-nums">
                  {money(selectedPerf.estimatedProfit)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Margem de venda</div>
                <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                  {formatPercent(selectedPerf.grossMarginPercent)}
                </div>
              </div>
            </div>

            {selectedPerf.salesHistory.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500 border border-slate-200 rounded-lg">
                Nenhuma venda vinculada a este item ainda. Ao lançar uma receita, selecione este item no campo de produto/serviço.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Data</th>
                      <th className="py-2 px-3">Cliente / Descrição</th>
                      <th className="py-2 px-3 text-right">Qtd</th>
                      <th className="py-2 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {selectedPerf.salesHistory.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-2 px-3 tabular-nums text-slate-600">
                          {formatDateBR(tx.date)}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-900">
                          {tx.customerName ? `${tx.customerName} · ` : ''}
                          {tx.description}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-700">
                          {tx.quantity ?? 1}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-[#16A34A] tabular-nums">
                          {money(tx.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Excluir item do catálogo"
        description={
          deleteTarget
            ? `Deseja excluir "${deleteTarget.name}" do catálogo? Lançamentos anteriores já efetuados não serão afetados.`
            : ''
        }
        confirmLabel="Excluir item"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          void deleteCatalogItem(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
    </div>
  );
};

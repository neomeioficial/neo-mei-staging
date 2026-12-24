import React, { useMemo, useState } from 'react';
import { BookmarkPlus, Check, Info, Trash2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { useCurrencyDisplay } from '../../hooks/useCurrencyDisplay';
import { calculateAdvancedPricing } from '../../services/financial/financialCalculationService';
import { formatDateBR, formatPercent } from '../../domain/formatters';
import {
  Button,
  EmptyState,
  FieldLabel,
  inputClassName,
  KpiCard,
  PageHeader,
  Panel,
} from '../../components/ui/Primitives';

export const PricingPage: React.FC = () => {
  const {
    workspace,
    savePricingSimulation,
    deletePricingSimulation,
    applySimulationToCatalogItem,
    notify,
  } = useApp();
  const { money } = useCurrencyDisplay();

  const [selectedCatalogId, setSelectedCatalogId] = useState<string>('');
  const [simulationName, setSimulationName] = useState<string>('');
  const [unitCost, setUnitCost] = useState<string>('80');
  const [additionalCosts, setAdditionalCosts] = useState<string>('15');
  const [proportionalExpensesPercent, setProportionalExpensesPercent] = useState<string>('8');
  const [salesFeesPercent, setSalesFeesPercent] = useState<string>('4.5');
  const [commissionPercent, setCommissionPercent] = useState<string>('0');
  const [desiredProfitMarginPercent, setDesiredProfitMarginPercent] = useState<string>('30');

  const catalog = workspace?.catalog ?? [];
  const savedSimulations = workspace?.pricingSimulations ?? [];

  const result = useMemo(
    () =>
      calculateAdvancedPricing({
        unitCost: Number(unitCost) || 0,
        additionalCosts: Number(additionalCosts) || 0,
        proportionalExpensesPercent: Number(proportionalExpensesPercent) || 0,
        salesFeesPercent: Number(salesFeesPercent) || 0,
        commissionPercent: Number(commissionPercent) || 0,
        desiredProfitMarginPercent: Number(desiredProfitMarginPercent) || 0,
      }),
    [
      additionalCosts,
      commissionPercent,
      desiredProfitMarginPercent,
      proportionalExpensesPercent,
      salesFeesPercent,
      unitCost,
    ]
  );

  const handleLoadCatalogItem = (itemId: string) => {
    setSelectedCatalogId(itemId);
    const found = catalog.find((i) => i.id === itemId);
    if (!found) return;
    setSimulationName(`Precificação — ${found.name}`);
    setUnitCost(String(found.unitCost));
  };

  const handleSaveSimulation = async () => {
    if (!result.isValid || result.suggestedPrice <= 0) {
      notify('Preencha custos e percentuais válidos antes de salvar.', 'warning');
      return;
    }
    const name =
      simulationName.trim() ||
      `Simulação (${formatPercent(result.effectiveProfitMarginPercent)} margem)`;
    await savePricingSimulation({
      name,
      catalogItemId: selectedCatalogId || undefined,
      unitCost: Number(unitCost) || 0,
      additionalCosts: Number(additionalCosts) || 0,
      proportionalExpensesPercent: Number(proportionalExpensesPercent) || 0,
      salesFeesPercent: Number(salesFeesPercent) || 0,
      commissionPercent: Number(commissionPercent) || 0,
      desiredProfitMarginPercent: Number(desiredProfitMarginPercent) || 0,
      suggestedPrice: result.suggestedPrice,
      estimatedUnitProfit: result.estimatedUnitProfit,
      markupPercent: result.markupPercent,
    });
    setSimulationName('');
  };

  const handleApplyToCatalog = async () => {
    if (!selectedCatalogId) {
      notify('Selecione um produto ou serviço cadastrado para aplicar o preço.', 'warning');
      return;
    }
    if (!result.isValid || result.suggestedPrice <= 0) {
      notify('Calcule um preço sugerido válido primeiro.', 'warning');
      return;
    }
    await applySimulationToCatalogItem(
      selectedCatalogId,
      result.suggestedPrice,
      result.baseCost
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Precificação"
        description="Calcule o preço de venda ideal, compare cenários e diferencie corretamente Margem de Lucro vs Markup."
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Coluna de entradas */}
        <Panel className="xl:col-span-5 space-y-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Parâmetros de formação de preço</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Carregue um item do catálogo ou simule livremente um novo produto ou serviço.
            </p>
          </div>

          <FieldLabel htmlFor="prc-catalog" label="Vincular a produto ou serviço cadastrado (opcional)">
            <select
              id="prc-catalog"
              value={selectedCatalogId}
              onChange={(e) => handleLoadCatalogItem(e.target.value)}
              className={inputClassName}
            >
              <option value="">Simulação avulsa</option>
              {catalog.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} (atual: {money(item.salePrice)})
                </option>
              ))}
            </select>
          </FieldLabel>

          <FieldLabel htmlFor="prc-name" label="Nome da simulação (para salvar)">
            <input
              id="prc-name"
              type="text"
              value={simulationName}
              onChange={(e) => setSimulationName(e.target.value)}
              placeholder="Ex.: Consultoria padrão 2027"
              className={inputClassName}
            />
          </FieldLabel>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="prc-cost" label="Custo unitário (R$)">
              <input
                id="prc-cost"
                type="number"
                step="0.01"
                min="0"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
            <FieldLabel htmlFor="prc-add" label="Custos adicionais (R$)" hint="Embalagem, frete, insumos extras">
              <input
                id="prc-add"
                type="number"
                step="0.01"
                min="0"
                value={additionalCosts}
                onChange={(e) => setAdditionalCosts(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="prc-exp" label="Despesas proporcionais (%)">
              <input
                id="prc-exp"
                type="number"
                step="0.1"
                min="0"
                max="90"
                value={proportionalExpensesPercent}
                onChange={(e) => setProportionalExpensesPercent(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
            <FieldLabel htmlFor="prc-fees" label="Taxas de venda / cartão (%)">
              <input
                id="prc-fees"
                type="number"
                step="0.1"
                min="0"
                max="90"
                value={salesFeesPercent}
                onChange={(e) => setSalesFeesPercent(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel htmlFor="prc-comm" label="Comissão (%)">
              <input
                id="prc-comm"
                type="number"
                step="0.1"
                min="0"
                max="90"
                value={commissionPercent}
                onChange={(e) => setCommissionPercent(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
            <FieldLabel htmlFor="prc-margin" label="Margem de lucro desejada (%)">
              <input
                id="prc-margin"
                type="number"
                step="0.5"
                min="0"
                max="90"
                value={desiredProfitMarginPercent}
                onChange={(e) => setDesiredProfitMarginPercent(e.target.value)}
                className={`${inputClassName} tabular-nums`}
              />
            </FieldLabel>
          </div>

          {!result.isValid && result.validationMessage && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
              {result.validationMessage}
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!result.isValid || result.suggestedPrice <= 0}
              onClick={() => void handleSaveSimulation()}
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              Salvar simulação
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!selectedCatalogId || !result.isValid || result.suggestedPrice <= 0}
              onClick={() => void handleApplyToCatalog()}
            >
              <Check className="h-3.5 w-3.5" />
              Aplicar preço ao item
            </Button>
          </div>
        </Panel>

        {/* Coluna de resultados e cenários */}
        <div className="xl:col-span-7 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label="Preço sugerido"
              value={money(result.suggestedPrice)}
              subtext={`Custo base: ${money(result.baseCost)}`}
              tone="primary"
            />
            <KpiCard
              label="Lucro unitário estimado"
              value={money(result.estimatedUnitProfit)}
              subtext="Livre de custos e taxas"
              tone={result.estimatedUnitProfit >= 0 ? 'revenue' : 'expense'}
            />
            <KpiCard
              label="Margem de lucro"
              value={formatPercent(result.effectiveProfitMarginPercent)}
              subtext="Lucro ÷ Preço de venda"
            />
            <KpiCard
              label="Markup aplicado"
              value={formatPercent(result.markupPercent)}
              subtext={`Multiplicador ${result.markupMultiplier.toFixed(2)}× sobre custo`}
            />
          </div>

          {/* Diferenciação clara entre Margem de Lucro e Markup */}
          <Panel padding="sm" className="bg-slate-50/70">
            <div className="flex items-start gap-2.5 text-xs text-slate-700 leading-relaxed">
              <Info className="h-4 w-4 text-[var(--color-brand-primary)] shrink-0 mt-0.5" />
              <div>
                <strong className="text-slate-900">Margem de lucro vs. Markup:</strong> a{' '}
                <strong className="text-slate-900">margem de lucro</strong> ({formatPercent(result.effectiveProfitMarginPercent)})
                indica qual parcela do <em>preço final de venda</em> sobra como lucro líquido. Já o{' '}
                <strong className="text-slate-900">markup</strong> ({formatPercent(result.markupPercent)} ou{' '}
                {result.markupMultiplier.toFixed(2)}×) indica o percentual somado sobre o <em>custo base</em> ({money(result.baseCost)})
                para cobrir despesas ({money(result.proportionalExpensesValue)}), taxas ({money(result.salesFeesValue)}),
                comissão ({money(result.commissionValue)}) e gerar o lucro desejado.
              </div>
            </div>
          </Panel>

          {/* Simulação de diferentes preços */}
          <Panel padding="none">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-bold text-slate-900">Simulação de cenários de preço</h2>
              <p className="text-xs text-slate-500">
                Compare o impacto no lucro e na margem ao conceder descontos ou aplicar acréscimos.
              </p>
            </div>
            {result.scenarios.length === 0 ? (
              <EmptyState
                title="Informe o custo para simular cenários"
                description="Os cenários comparativos são atualizados instantaneamente conforme os parâmetros."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[540px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-500">
                      <th className="py-2.5 px-4">Cenário</th>
                      <th className="py-2.5 px-3 text-right">Preço</th>
                      <th className="py-2.5 px-3 text-right">Taxas + Desp.</th>
                      <th className="py-2.5 px-3 text-right">Lucro líquido</th>
                      <th className="py-2.5 px-3 text-right">Margem</th>
                      <th className="py-2.5 px-4 text-right">Markup</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {result.scenarios.map((sc) => {
                      const isSuggested = sc.label === 'Preço sugerido';
                      return (
                        <tr
                          key={sc.label}
                          className={isSuggested ? 'bg-slate-50 font-semibold' : 'hover:bg-slate-50/60'}
                        >
                          <td className="py-2.5 px-4 text-slate-900">{sc.label}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-slate-900">
                            {money(sc.price)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                            {money(sc.totalDeductions)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right tabular-nums font-semibold ${
                              sc.netProfit >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'
                            }`}
                          >
                            {money(sc.netProfit)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-slate-800">
                            {formatPercent(sc.profitMarginPercent)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-slate-600">
                            {formatPercent(sc.markupPercent)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* Simulações salvas */}
      <Panel padding="none">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">
            Simulações salvas ({savedSimulations.length})
          </h2>
          <p className="text-xs text-slate-500">
            Recarregue simulações anteriores ou aplique diretamente a um item do catálogo.
          </p>
        </div>

        {savedSimulations.length === 0 ? (
          <EmptyState
            title="Nenhuma simulação salva"
            description="Clique em 'Salvar simulação' após ajustar seus custos e margens para registrar estudos de preço."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs min-w-[680px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Simulação</th>
                  <th className="py-2.5 px-3 text-right">Custo base</th>
                  <th className="py-2.5 px-3 text-right">Preço sugerido</th>
                  <th className="py-2.5 px-3 text-right">Lucro estimado</th>
                  <th className="py-2.5 px-3 text-right">Margem / Markup</th>
                  <th className="py-2.5 px-3">Data</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {savedSimulations.map((sim) => (
                  <tr key={sim.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{sim.name}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                      {money(sim.unitCost + sim.additionalCosts)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-[var(--color-brand-primary)]">
                      {money(sim.suggestedPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-[#16A34A]">
                      {money(sim.estimatedUnitProfit)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                      {formatPercent(sim.desiredProfitMarginPercent)} ·{' '}
                      {formatPercent(sim.markupPercent)}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-slate-500">
                      {formatDateBR(sim.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setSimulationName(sim.name);
                          setSelectedCatalogId(sim.catalogItemId ?? '');
                          setUnitCost(String(sim.unitCost));
                          setAdditionalCosts(String(sim.additionalCosts));
                          setProportionalExpensesPercent(String(sim.proportionalExpensesPercent));
                          setSalesFeesPercent(String(sim.salesFeesPercent));
                          setCommissionPercent(String(sim.commissionPercent));
                          setDesiredProfitMarginPercent(String(sim.desiredProfitMarginPercent));
                        }}
                        className="mr-2 font-medium text-[var(--color-brand-primary)] hover:underline"
                      >
                        Carregar
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePricingSimulation(sim.id)}
                        aria-label="Excluir simulação"
                        className="inline-flex items-center justify-center h-7 w-7 rounded text-slate-400 hover:bg-red-50 hover:text-[#DC2626]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
};

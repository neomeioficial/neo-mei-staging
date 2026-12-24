import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, HelpCircle, Mail, Search } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { PageHeader, Panel, inputClassName } from '../../components/ui/Primitives';

interface GuideItem {
  id: string;
  title: string;
  summary: string;
  steps: string[];
}

const HELP_GUIDES: GuideItem[] = [
  {
    id: 'primeiros-passos',
    title: 'Primeiros passos no NEO MEI',
    summary: 'Como começar com os dados reais da sua empresa sem misturar com demonstrações.',
    steps: [
      'Complete ou revise seus dados cadastrais em Configurações > Dados da empresa (CNPJ, CNAE, município e contatos).',
      'Confira o saldo financeiro inicial e a data de referência: ele compõe apenas o caixa disponível e nunca entra como receita.',
      'Personalize a cor principal em Configurações > Aparência e cadastre seus clientes e produtos/serviços.',
    ],
  },
  {
    id: 'receitas',
    title: 'Como lançar receitas corretamente',
    summary: 'Registre vendas e serviços vinculando clientes, itens do catálogo e condição de recebimento.',
    steps: [
      'Acesse Financeiro > Receitas e clique em Nova receita.',
      'Opcionalmente selecione o cliente e o produto/serviço para preenchimento automático de preço e natureza fiscal (Comércio ou Serviços).',
      'Escolha se o valor já foi recebido integralmente, parcialmente (informando a entrada) ou se ficará como conta a receber futura.',
    ],
  },
  {
    id: 'despesas',
    title: 'Como registrar despesas e recorrências',
    summary: 'Controle fornecedores, vencimentos e contas fixas mensais sem risco de duplicação.',
    steps: [
      'Acesse Financeiro > Despesas e clique em Nova despesa.',
      'Informe fornecedor, categoria, valor, competência e vencimento.',
      'Para custos fixos (aluguel, internet, softwares), marque "Despesa recorrente" e escolha a periodicidade; o sistema evita duplicar competências já lançadas.',
    ],
  },
  {
    id: 'baixas-estornos',
    title: 'Baixas parciais, totais e estornos',
    summary: 'Como liquidar títulos abertos e corrigir lançamentos mantendo rastreabilidade.',
    steps: [
      'Em Receitas, Despesas, Contas a Receber ou Contas a Pagar, clique em Receber/Pagar na linha desejada.',
      'Informe o valor integral ou parcial recebido/pago; o sistema bloqueia valores acima do saldo pendente.',
      'Para desfazer uma baixa, abra o ícone de histórico na linha e clique em Estornar informando a justificativa obrigatória.',
    ],
  },
  {
    id: 'indicadores',
    title: 'Entendendo os indicadores (Competência vs. Caixa)',
    summary: 'Por que o faturamento do período pode ser diferente do saldo disponível em caixa.',
    steps: [
      'Faturamento (Competência): soma receitas ativas pela data de venda/prestação, usado para acompanhar o teto anual do MEI.',
      'Fluxo de Caixa: considera apenas entradas e saídas efetivamente recebidas/pagas a partir da data do saldo inicial.',
      'Lançamentos cancelados e transferências internas nunca entram no faturamento ou no resultado.',
    ],
  },
  {
    id: 'relatorios',
    title: 'Exportação de relatórios em PDF e CSV',
    summary: 'Como gerar demonstrativos gerenciais e pacotes completos para o seu contador.',
    steps: [
      'Acesse Fiscal > Relatórios e escolha entre os 11 modelos disponíveis (incluindo Apoio ao IRPF e Resumo para contador).',
      'Ajuste exercício, período e status antes de exportar.',
      'Use Exportar CSV para planilhas Excel ou Exportar PDF para gerar documento formatado com os dados da sua empresa.',
    ],
  },
];

const FAQ_ITEMS = [
  {
    q: 'O saldo inicial informado no cadastro conta como faturamento do MEI?',
    a: 'Não. O saldo inicial representa apenas o dinheiro disponível na data de referência para iniciar o fluxo de caixa. Ele nunca é somado às receitas ou ao faturamento anual.',
  },
  {
    q: 'Os limites fiscais de 2027 já são definitivos no sistema?',
    a: 'Não. O NEO MEI não inventa regras oficiais futuras. Os parâmetros são versionados por exercício em Configurações > Parâmetros fiscais e permanecem configuráveis até validação oficial.',
  },
  {
    q: 'O módulo de IRPF transmite minha declaração para a Receita Federal?',
    a: 'Não. O módulo de IRPF é uma ferramenta de organização financeira para separar receitas do CNPJ, despesas, retiradas e documentos para você e seu contador.',
  },
  {
    q: 'Posso excluir ou cancelar uma venda feita por engano?',
    a: 'Sim. Recomendamos usar Cancelar (com motivo) para manter histórico auditável. Lançamentos cancelados são automaticamente removidos do faturamento, do caixa e dos relatórios ativos.',
  },
  {
    q: 'Como funciona o controle de estoque em Produtos e Serviços?',
    a: 'É totalmente opcional e aparece apenas para itens do tipo Produto. Serviços permanecem simplificados sem campos de estoque.',
  },
  {
    q: 'Posso ocultar os valores financeiros quando estiver atendendo um cliente?',
    a: 'Sim. Clique no ícone de olho no cabeçalho superior (ou em Configurações > Privacidade) para mascarar imediatamente todos os valores monetários.',
  },
];

export const HelpPage: React.FC = () => {
  const { platformSupportSettings } = useApp();
  const [search, setSearch] = useState('');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const supportLabel = platformSupportSettings.supportChannelLabel || 'Suporte NEO MEI';
  const supportEmail = platformSupportSettings.supportEmail || 'neomeioficial@gmail.com';
  const supportWhatsapp = platformSupportSettings.supportWhatsapp;
  const supportUrl = platformSupportSettings.supportUrl;
  const supportHours = platformSupportSettings.supportHours;

  const filteredFaq = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return FAQ_ITEMS;
    return FAQ_ITEMS.filter(
      (item) => item.q.toLowerCase().includes(q) || item.a.toLowerCase().includes(q)
    );
  }, [search]);

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Central de ajuda"
        description="Guias práticos sobre o funcionamento financeiro e fiscal do NEO MEI e perguntas frequentes."
      />

      {/* Guias rápidos */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {HELP_GUIDES.map((guide) => (
          <Panel key={guide.id} className="space-y-2.5">
            <div className="flex items-start gap-2">
              <BookOpen className="h-4 w-4 text-[var(--color-brand-primary)] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">{guide.title}</h2>
                <p className="text-xs text-slate-500 mt-0.5">{guide.summary}</p>
              </div>
            </div>
            <ol className="space-y-1.5 text-xs text-slate-700 list-decimal pl-4">
              {guide.steps.map((step, idx) => (
                <li key={idx} className="leading-relaxed">
                  {step}
                </li>
              ))}
            </ol>
          </Panel>
        ))}
      </section>

      {/* Perguntas frequentes com busca */}
      <Panel className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-[var(--color-brand-primary)]" />
            <h2 className="text-sm font-bold text-slate-900">Perguntas frequentes</h2>
          </div>
          <div className="relative w-full sm:w-80">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar dúvida..."
              className={`${inputClassName} pl-9`}
            />
          </div>
        </div>

        <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
          {filteredFaq.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 text-center">
              Nenhuma pergunta encontrada para "{search}".
            </div>
          ) : (
            filteredFaq.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <span className="text-xs sm:text-sm font-semibold text-slate-900">
                      {item.q}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 text-slate-400 shrink-0 transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-4 pb-3.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </Panel>

      {/* Canal institucional de suporte (gerenciado pela NeoDigital) */}
      <Panel padding="sm" className="bg-slate-50/70">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Mail className="h-4 w-4 text-[var(--color-brand-primary)] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-slate-900">{supportLabel}</div>
              <div className="text-slate-600">
                Canal oficial de atendimento NeoDigital:{' '}
                <strong className="text-slate-900">{supportEmail}</strong>
                {supportWhatsapp && (
                  <>
                    {' '}
                    · WhatsApp: <strong className="text-slate-900">{supportWhatsapp}</strong>
                  </>
                )}
              </div>
              {supportHours && (
                <div className="text-slate-500">Horário de atendimento: {supportHours}</div>
              )}
              {supportUrl && /^https:\/\//i.test(supportUrl) && (
                <div>
                  <a
                    href={supportUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[var(--color-brand-primary)] hover:underline"
                  >
                    Acessar canal oficial de suporte
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      </Panel>
    </div>
  );
};

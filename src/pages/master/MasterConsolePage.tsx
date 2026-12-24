import React, { useEffect, useState } from 'react';
import { CheckCircle2, Lock, Megaphone, Plus, Save, ShieldCheck } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import {
  SUPABASE_READINESS_CHECKLIST,
  SUPABASE_TABLE_BLUEPRINT,
} from '../../services/persistence/SupabaseArchitecture';
import { formatDateBR } from '../../domain/formatters';
import {
  Button,
  FieldLabel,
  inputClassName,
  KpiCard,
  PageHeader,
  Panel,
  StatusLabel,
} from '../../components/ui/Primitives';
import { Company, MasterAnnouncement, MasterPlatformUser } from '../../types/domain';

export const MasterConsolePage: React.FC = () => {
  const {
    activeMasterSection,
    companies,
    masterUsers,
    masterAnnouncements,
    platformStats,
    globalFiscalDefaults,
    platformSupportSettings,
    updateCompanyStatusFromMaster,
    updateGlobalFiscalDefaults,
    updatePlatformSupportSettings,
    updateMasterUserStatus,
    createMasterAnnouncement,
    toggleMasterAnnouncement,
    isSupabaseMode,
  } = useApp();

  // Form Comunicado
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annAudience, setAnnAudience] = useState<MasterAnnouncement['audience']>('todos');

  // Form Parâmetros Globais de Referência
  const [refLimit, setRefLimit] = useState(String(globalFiscalDefaults.annualRevenueLimitReference));
  const [refAlert, setRefAlert] = useState(String(globalFiscalDefaults.alertThresholdPercent));
  const [refDueDay, setRefDueDay] = useState(String(globalFiscalDefaults.defaultDasDueDay));
  const [refDasCom, setRefDasCom] = useState(String(globalFiscalDefaults.estimatedDasComercio));
  const [refDasSrv, setRefDasSrv] = useState(String(globalFiscalDefaults.estimatedDasServicos));
  const [refDasMisto, setRefDasMisto] = useState(String(globalFiscalDefaults.estimatedDasMisto));
  const [refDisclaimer, setRefDisclaimer] = useState(globalFiscalDefaults.disclaimer);

  // Form Suporte Institucional da Plataforma (exclusivo MASTER)
  const [supLabel, setSupLabel] = useState(platformSupportSettings.supportChannelLabel);
  const [supEmail, setSupEmail] = useState(platformSupportSettings.supportEmail);
  const [supWhatsapp, setSupWhatsapp] = useState(platformSupportSettings.supportWhatsapp);
  const [supUrl, setSupUrl] = useState(platformSupportSettings.supportUrl);
  const [supHours, setSupHours] = useState(platformSupportSettings.supportHours);
  const [supError, setSupError] = useState<string | null>(null);
  const [isSavingSupport, setIsSavingSupport] = useState(false);

  useEffect(() => {
    setRefLimit(String(globalFiscalDefaults.annualRevenueLimitReference));
    setRefAlert(String(globalFiscalDefaults.alertThresholdPercent));
    setRefDueDay(String(globalFiscalDefaults.defaultDasDueDay));
    setRefDasCom(String(globalFiscalDefaults.estimatedDasComercio));
    setRefDasSrv(String(globalFiscalDefaults.estimatedDasServicos));
    setRefDasMisto(String(globalFiscalDefaults.estimatedDasMisto));
    setRefDisclaimer(globalFiscalDefaults.disclaimer);
  }, [globalFiscalDefaults]);

  useEffect(() => {
    setSupLabel(platformSupportSettings.supportChannelLabel);
    setSupEmail(platformSupportSettings.supportEmail);
    setSupWhatsapp(platformSupportSettings.supportWhatsapp);
    setSupUrl(platformSupportSettings.supportUrl);
    setSupHours(platformSupportSettings.supportHours);
  }, [platformSupportSettings]);

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annMessage.trim()) return;
    await createMasterAnnouncement({
      title: annTitle.trim(),
      message: annMessage.trim(),
      audience: annAudience,
      active: true,
    });
    setAnnTitle('');
    setAnnMessage('');
  };

  const handleSaveGlobalDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateGlobalFiscalDefaults({
      annualRevenueLimitReference: Math.max(1, Number(refLimit) || 81000),
      alertThresholdPercent: Math.min(100, Math.max(50, Number(refAlert) || 80)),
      defaultDasDueDay: Math.min(28, Math.max(1, Number(refDueDay) || 20)),
      estimatedDasComercio: Math.max(0, Number(refDasCom) || 0),
      estimatedDasServicos: Math.max(0, Number(refDasSrv) || 0),
      estimatedDasMisto: Math.max(0, Number(refDasMisto) || 0),
      disclaimer: refDisclaimer.trim() || globalFiscalDefaults.disclaimer,
      updatedAt: new Date().toISOString().slice(0, 10),
    });
  };

  const handleSavePlatformSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingSupport) return;
    setSupError(null);

    const cleanLabel = supLabel.trim();
    const cleanEmail = supEmail.trim().toLowerCase();
    const cleanUrl = supUrl.trim();

    if (cleanLabel.length < 2) {
      setSupError('Informe um nome institucional com pelo menos 2 caracteres.');
      return;
    }
    if (!/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(cleanEmail)) {
      setSupError('Informe um endereço de e-mail institucional válido.');
      return;
    }
    if (cleanUrl && !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?(\/.*)?$/i.test(cleanUrl)) {
      setSupError('O link institucional deve iniciar com https://.');
      return;
    }

    setIsSavingSupport(true);
    try {
      await updatePlatformSupportSettings({
        supportChannelLabel: cleanLabel,
        supportEmail: cleanEmail,
        supportWhatsapp: supWhatsapp.trim(),
        supportUrl: cleanUrl,
        supportHours: supHours.trim(),
      });
    } catch (err) {
      setSupError(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar os canais institucionais.'
      );
    } finally {
      setIsSavingSupport(false);
    }
  };

  const securityNotice = (
    <Panel padding="sm" className="bg-slate-900 text-slate-200 border-slate-800">
      <div className="flex items-start gap-2.5 text-xs leading-relaxed">
        <Lock className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
        <div>
          {isSupabaseMode ? (
            <>
              <strong className="text-white">
                Console NEO MEI MASTER — NeoDigital (Conectado ao Supabase · Validação Live no
                Banco):
              </strong>{' '}
              acesso protegido por verificação viva de privilégio MASTER (
              <code className="font-mono text-slate-100">is_platform_master()</code>) e RLS no
              PostgreSQL, sem chaves secretas no front-end. O console exibe exclusivamente dados
              operacionais e agregados, preservando o sigilo financeiro dos clientes.
            </>
          ) : (
            <>
              <strong className="text-white">
                Console NEO MEI MASTER — NeoDigital (Modo Demonstrativo — Segregado do Menu
                Cliente):
              </strong>{' '}
              em produção, esta rota é protegida exclusivamente por verificação viva no servidor
              (PostgreSQL RLS / <code className="font-mono text-slate-100">is_platform_master()</code>)
              sem credenciais administrativas no front-end. Por diretriz de privacidade, o painel
              exibe apenas métricas operacionais e nunca acessa lançamentos ou saldos financeiros dos
              clientes.
            </>
          )}
        </div>
      </div>
    </Panel>
  );

  // 1. VISÃO GERAL OPERACIONAL
  if (activeMasterSection === 'overview') {
    return (
      <div className="space-y-4 sm:space-y-5">
        <PageHeader
          title="Indicadores operacionais NEO MEI · NeoDigital"
          description="Monitoramento macro de adoção, contas e comunicados sem exposição de dados financeiros dos clientes."
        />

        {securityNotice}

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <KpiCard
            label="Total de usuários"
            value={String(platformStats?.totalUsers ?? masterUsers.length)}
            subtext={`${platformStats?.activeUsers ?? 0} ativo(s) · ${platformStats?.suspendedUsers ?? 0} suspenso(s)`}
          />
          <KpiCard
            label="Novos cadastros (30d)"
            value={String(platformStats?.newSignups30d ?? 0)}
            subtext="Contas criadas recentemente"
            tone="primary"
          />
          <KpiCard
            label="Total de empresas"
            value={String(platformStats?.totalCompanies ?? companies.length)}
            subtext={`${platformStats?.activeCompanies ?? 0} ativa(s) na plataforma`}
            tone="revenue"
          />
          <KpiCard
            label="Comunicados ativos"
            value={String(platformStats?.activeAnnouncements ?? 0)}
            subtext="Mensagens operacionais publicadas"
          />
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Panel>
            <h2 className="text-sm font-bold text-slate-900">Governança de privacidade</h2>
            <ul className="mt-3 space-y-2 text-xs text-slate-600">
              <li className="flex items-start gap-2">
                <ShieldCheck className="h-4 w-4 text-[#16A34A] shrink-0 mt-0.5" />
                <span>
                  Acesso MASTER removido completamente do menu de clientes comuns (rota isolada{' '}
                  <code className="font-mono text-slate-900">#/master</code>).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="h-4 w-4 text-[#16A34A] shrink-0 mt-0.5" />
                <span>
                  Bloqueio de visualização indiscriminada de extratos, vendas, clientes ou saldos
                  bancários das empresas MEI.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="h-4 w-4 text-[#16A34A] shrink-0 mt-0.5" />
                <span>
                  Zero chaves <code className="font-mono text-slate-900">SERVICE_ROLE</code> ou
                  segredos administrativos embutidos no bundle cliente.
                </span>
              </li>
            </ul>
          </Panel>

          <Panel>
            <h2 className="text-sm font-bold text-slate-900">Comunicados recentes</h2>
            <ul className="mt-3 divide-y divide-slate-200 text-xs">
              {masterAnnouncements.slice(0, 4).map((ann) => (
                <li key={ann.id} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{ann.title}</div>
                    <div className="text-slate-500 mt-0.5 line-clamp-2">{ann.message}</div>
                  </div>
                  <StatusLabel status={ann.active ? 'ativo' : 'inativo'} />
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    );
  }

  // 2. GESTÃO DE USUÁRIOS
  if (activeMasterSection === 'users') {
    return (
      <div className="space-y-4 sm:space-y-5">
        <PageHeader
          title="Gestão de usuários"
          description="Controle operacional de status de acesso dos usuários da plataforma."
        />
        {securityNotice}

        <Panel padding="none">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm min-w-[680px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Usuário</th>
                  <th className="py-2.5 px-3">Empresas vinculadas</th>
                  <th className="py-2.5 px-3">Cadastro</th>
                  <th className="py-2.5 px-3">Último acesso</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Alterar acesso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {masterUsers.map((user) => (
                  <tr key={user.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{user.name}</div>
                      <div className="text-xs text-slate-500">{user.email}</div>
                    </td>
                    <td className="py-3 px-3 text-xs tabular-nums text-slate-700">
                      {user.companiesCount}
                    </td>
                    <td className="py-3 px-3 text-xs tabular-nums text-slate-600">
                      {formatDateBR(user.createdAt)}
                    </td>
                    <td className="py-3 px-3 text-xs tabular-nums text-slate-600">
                      {formatDateBR(user.lastActiveAt)}
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={user.accessStatus} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <select
                        aria-label={`Status de acesso de ${user.name}`}
                        value={user.accessStatus}
                        onChange={(e) =>
                          void updateMasterUserStatus(
                            user.id,
                            e.target.value as MasterPlatformUser['accessStatus']
                          )
                        }
                        className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                      >
                        <option value="ativo">Ativo</option>
                        <option value="convidado">Convidado</option>
                        <option value="suspenso">Suspenso</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    );
  }

  // 3. EMPRESAS (APENAS DADOS OPERACIONAIS — SEM DADOS FINANCEIROS)
  if (activeMasterSection === 'companies') {
    return (
      <div className="space-y-4 sm:space-y-5">
        <PageHeader
          title="Empresas cadastradas (Tenants)"
          description="Visão cadastral e de status operacional. Saldos e transações permanecem privados e isolados via RLS."
        />
        {securityNotice}

        <Panel padding="none">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm min-w-[700px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Empresa</th>
                  <th className="py-2.5 px-3">Segmento / UF</th>
                  <th className="py-2.5 px-3">Origem</th>
                  <th className="py-2.5 px-3">Criada em</th>
                  <th className="py-2.5 px-3">Situação</th>
                  <th className="py-2.5 px-4 text-right">Status operacional</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {companies.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{c.tradeName}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {c.cnpj || 'CNPJ não informado'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600">
                      <div>{c.businessSegment || c.activityType}</div>
                      <div className="text-slate-400">
                        {c.city ? `${c.city}/${c.state}` : '—'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600">
                      {c.isDemoData ? 'Base demonstrativa' : 'Cadastro usuário'}
                    </td>
                    <td className="py-3 px-3 text-xs tabular-nums text-slate-600">
                      {formatDateBR(c.createdAt)}
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={c.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <select
                        aria-label={`Status da empresa ${c.tradeName}`}
                        value={c.status}
                        onChange={(e) =>
                          void updateCompanyStatusFromMaster(
                            c.id,
                            e.target.value as Company['status']
                          )
                        }
                        className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                      >
                        <option value="ativa">Ativa</option>
                        <option value="em_implantacao">Em implantação</option>
                        <option value="inativa">Inativa</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    );
  }

  // 4. COMUNICADOS
  if (activeMasterSection === 'announcements') {
    return (
      <div className="space-y-4 sm:space-y-5">
        <PageHeader
          title="Comunicados da plataforma"
          description="Publique avisos operacionais, atualizações fiscais e novidades para os usuários."
        />
        {securityNotice}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Panel className="lg:col-span-5">
            <form onSubmit={(e) => void handlePublishAnnouncement(e)} className="space-y-3.5">
              <div className="flex items-center gap-2">
                <Megaphone className="h-4 w-4 text-[#7C3AED]" />
                <h2 className="text-sm font-bold text-slate-900">Novo comunicado</h2>
              </div>

              <FieldLabel htmlFor="ann-title" label="Título *">
                <input
                  id="ann-title"
                  type="text"
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Ex.: Atualização de parâmetros fiscais"
                  className={inputClassName}
                />
              </FieldLabel>

              <FieldLabel htmlFor="ann-aud" label="Público-alvo">
                <select
                  id="ann-aud"
                  value={annAudience}
                  onChange={(e) =>
                    setAnnAudience(e.target.value as MasterAnnouncement['audience'])
                  }
                  className={inputClassName}
                >
                  <option value="todos">Todos os usuários</option>
                  <option value="ativos">Usuários ativos</option>
                  <option value="novos_usuarios">Novos cadastros</option>
                </select>
              </FieldLabel>

              <FieldLabel htmlFor="ann-msg" label="Mensagem *">
                <textarea
                  id="ann-msg"
                  rows={3}
                  value={annMessage}
                  onChange={(e) => setAnnMessage(e.target.value)}
                  placeholder="Escreva a orientação operacional..."
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#7C3AED]"
                />
              </FieldLabel>

              <Button type="submit" size="sm">
                <Plus className="h-3.5 w-3.5" />
                Publicar comunicado
              </Button>
            </form>
          </Panel>

          <Panel padding="none" className="lg:col-span-7">
            <div className="px-4 py-3 border-b border-slate-200 text-sm font-bold text-slate-900">
              Comunicados publicados ({masterAnnouncements.length})
            </div>
            <ul className="divide-y divide-slate-200">
              {masterAnnouncements.map((ann) => (
                <li key={ann.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{ann.title}</div>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{ann.message}</p>
                    <div className="mt-1.5 text-[11px] text-slate-400 tabular-nums">
                      Publicado em {formatDateBR(ann.publishedAt)} · Público: {ann.audience}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <StatusLabel status={ann.active ? 'ativo' : 'inativo'} />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void toggleMasterAnnouncement(ann.id, !ann.active)}
                    >
                      {ann.active ? 'Arquivar' : 'Reativar'}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    );
  }

  // 5. PARÂMETROS GLOBAIS DE REFERÊNCIA
  if (activeMasterSection === 'fiscal-defaults') {
    return (
      <div className="space-y-4 sm:space-y-5">
        <PageHeader
          title="Parâmetros fiscais de referência"
          description="Valores sugeridos para novas empresas cadastradas. Cada empresa pode ajustar seus parâmetros por exercício."
        />
        {securityNotice}

        <Panel>
          <form onSubmit={(e) => void handleSaveGlobalDefaults(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <FieldLabel htmlFor="m-limit" label="Limite anual de referência (R$)">
                <input
                  id="m-limit"
                  type="number"
                  value={refLimit}
                  onChange={(e) => setRefLimit(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
              <FieldLabel htmlFor="m-alert" label="Alerta padrão (%)">
                <input
                  id="m-alert"
                  type="number"
                  value={refAlert}
                  onChange={(e) => setRefAlert(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
              <FieldLabel htmlFor="m-day" label="Dia vencimento DAS">
                <input
                  id="m-day"
                  type="number"
                  value={refDueDay}
                  onChange={(e) => setRefDueDay(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <FieldLabel htmlFor="m-das-com" label="DAS estimado Comércio (R$)">
                <input
                  id="m-das-com"
                  type="number"
                  step="0.01"
                  value={refDasCom}
                  onChange={(e) => setRefDasCom(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
              <FieldLabel htmlFor="m-das-srv" label="DAS estimado Serviços (R$)">
                <input
                  id="m-das-srv"
                  type="number"
                  step="0.01"
                  value={refDasSrv}
                  onChange={(e) => setRefDasSrv(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
              <FieldLabel htmlFor="m-das-mis" label="DAS estimado Misto (R$)">
                <input
                  id="m-das-mis"
                  type="number"
                  step="0.01"
                  value={refDasMisto}
                  onChange={(e) => setRefDasMisto(e.target.value)}
                  className={`${inputClassName} tabular-nums`}
                />
              </FieldLabel>
            </div>

            <FieldLabel htmlFor="m-disc" label="Nota legal exibida aos clientes">
              <textarea
                id="m-disc"
                rows={2}
                value={refDisclaimer}
                onChange={(e) => setRefDisclaimer(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg"
              />
            </FieldLabel>

            <div className="pt-2 border-t border-slate-200 flex justify-end">
              <Button type="submit" size="sm">
                <Save className="h-3.5 w-3.5" />
                Salvar referências globais
              </Button>
            </div>
          </form>
        </Panel>

        <Panel>
          <form onSubmit={(e) => void handleSavePlatformSupport(e)} className="space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Canais institucionais de suporte (NEO MEI)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Configuração global exibida em modo somente leitura na Central de Ajuda e nas
                Configurações de todos os clientes. Apenas administradores MASTER podem editar.
              </p>
            </div>

            {supError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]"
              >
                {supError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FieldLabel htmlFor="m-sup-label" label="Nome institucional do canal *">
                <input
                  id="m-sup-label"
                  type="text"
                  value={supLabel}
                  onChange={(e) => setSupLabel(e.target.value)}
                  placeholder="Suporte NEO MEI"
                  className={inputClassName}
                />
              </FieldLabel>
              <FieldLabel htmlFor="m-sup-email" label="E-mail oficial de suporte *">
                <input
                  id="m-sup-email"
                  type="email"
                  value={supEmail}
                  onChange={(e) => setSupEmail(e.target.value)}
                  placeholder="neomeioficial@gmail.com"
                  className={inputClassName}
                />
              </FieldLabel>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <FieldLabel htmlFor="m-sup-whatsapp" label="WhatsApp institucional (opcional)">
                <input
                  id="m-sup-whatsapp"
                  type="text"
                  value={supWhatsapp}
                  onChange={(e) => setSupWhatsapp(e.target.value)}
                  placeholder="+55 11 99999-0000"
                  className={inputClassName}
                />
              </FieldLabel>
              <FieldLabel htmlFor="m-sup-url" label="Link oficial HTTPS (opcional)">
                <input
                  id="m-sup-url"
                  type="url"
                  value={supUrl}
                  onChange={(e) => setSupUrl(e.target.value)}
                  placeholder="https://..."
                  className={inputClassName}
                />
              </FieldLabel>
              <FieldLabel htmlFor="m-sup-hours" label="Horário de atendimento (opcional)">
                <input
                  id="m-sup-hours"
                  type="text"
                  value={supHours}
                  onChange={(e) => setSupHours(e.target.value)}
                  placeholder="Seg a Sex, 09h às 18h"
                  className={inputClassName}
                />
              </FieldLabel>
            </div>

            <div className="pt-2 border-t border-slate-200 flex justify-end">
              <Button
                type="submit"
                size="sm"
                loading={isSavingSupport}
                loadingLabel="Salvando..."
              >
                <Save className="h-3.5 w-3.5" />
                Salvar canais institucionais
              </Button>
            </div>
          </form>
        </Panel>
      </div>
    );
  }

  // 6. ARQUITETURA SUPABASE & RLS
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Arquitetura Supabase, PostgreSQL e RLS"
        description="Mapa de tabelas multi-tenant, isolamento por company_id e requisitos de segurança para a fase de integração real."
      />
      {securityNotice}

      <Panel padding="none">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-bold text-slate-900">
          Checklist de prontidão para Supabase
        </div>
        <ul className="divide-y divide-slate-200">
          {SUPABASE_READINESS_CHECKLIST.map((item) => (
            <li key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs">
              <div>
                <div className="font-bold text-slate-900">
                  {item.area} · {item.requirement}
                </div>
                <p className="text-slate-600 mt-0.5 leading-relaxed">{item.details}</p>
              </div>
              <span
                className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap shrink-0 ${
                  item.status === 'preparado_arquitetura' ? 'text-[#16A34A]' : 'text-amber-700'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {item.status === 'preparado_arquitetura'
                  ? 'Preparado na arquitetura'
                  : 'Próxima etapa (Supabase)'}
              </span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel padding="none">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-bold text-slate-900">
          Blueprint de tabelas PostgreSQL ({SUPABASE_TABLE_BLUEPRINT.length} entidades)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[680px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-500">
                <th className="py-2.5 px-4">Tabela</th>
                <th className="py-2.5 px-3">Escopo de segurança</th>
                <th className="py-2.5 px-3">Finalidade</th>
                <th className="py-2.5 px-4">Colunas-chave</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {SUPABASE_TABLE_BLUEPRINT.map((tb) => (
                <tr key={tb.tableName} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                    {tb.tableName}
                  </td>
                  <td className="py-2.5 px-3 font-medium text-slate-700 whitespace-nowrap">
                    {tb.tenantScope}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600">{tb.purpose}</td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                    {tb.keyColumns.join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
};

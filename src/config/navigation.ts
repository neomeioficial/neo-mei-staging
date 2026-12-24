import {
  ArrowDownCircle,
  ArrowUpCircle,
  BarChart3,
  Building2,
  Calculator,
  CalendarClock,
  CreditCard,
  FileSpreadsheet,
  HelpCircle,
  LayoutDashboard,
  LucideIcon,
  Megaphone,
  Package,
  Scale,
  Server,
  Settings,
  ShieldCheck,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
} from 'lucide-react';
import { ClientModuleId, MasterSectionId } from '../types/domain';

export interface NavItemConfig {
  id: ClientModuleId;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
}

export interface NavGroupConfig {
  groupLabel: string;
  items: NavItemConfig[];
}

export const CLIENT_NAV_GROUPS: NavGroupConfig[] = [
  {
    groupLabel: 'Visão geral',
    items: [
      { id: 'dashboard', label: 'Dashboard', shortLabel: 'Início', icon: LayoutDashboard },
    ],
  },
  {
    groupLabel: 'Financeiro',
    items: [
      { id: 'receitas', label: 'Receitas', icon: ArrowUpCircle },
      { id: 'despesas', label: 'Despesas', icon: ArrowDownCircle },
      { id: 'fluxo-caixa', label: 'Fluxo de caixa', shortLabel: 'Caixa', icon: Wallet },
      { id: 'contas-receber', label: 'Contas a receber', shortLabel: 'Receber', icon: CalendarClock },
      { id: 'contas-pagar', label: 'Contas a pagar', shortLabel: 'Pagar', icon: CreditCard },
    ],
  },
  {
    groupLabel: 'Comercial',
    items: [
      { id: 'clientes', label: 'Clientes', icon: Users },
      { id: 'produtos-servicos', label: 'Produtos e serviços', shortLabel: 'Catálogo', icon: Package },
      { id: 'precificacao', label: 'Precificação', icon: Calculator },
    ],
  },
  {
    groupLabel: 'Fiscal',
    items: [
      { id: 'faturamento-anual', label: 'Faturamento anual', shortLabel: 'Anual', icon: TrendingUp },
      { id: 'fiscal-tributario', label: 'Fiscal e tributário', shortLabel: 'Fiscal', icon: Scale },
      { id: 'relatorios', label: 'Relatórios', icon: FileSpreadsheet },
    ],
  },
  {
    groupLabel: 'Sistema',
    items: [
      { id: 'configuracoes', label: 'Configurações', icon: Settings },
      { id: 'ajuda', label: 'Ajuda', icon: HelpCircle },
    ],
  },
];

export const CLIENT_MODULE_META: Record<
  ClientModuleId,
  { group: string; label: string }
> = CLIENT_NAV_GROUPS.reduce((acc, group) => {
  for (const item of group.items) {
    acc[item.id] = { group: group.groupLabel, label: item.label };
  }
  return acc;
}, {} as Record<ClientModuleId, { group: string; label: string }>);

export interface MasterNavItemConfig {
  id: MasterSectionId;
  label: string;
  icon: LucideIcon;
}

export const MASTER_NAV_ITEMS: MasterNavItemConfig[] = [
  { id: 'overview', label: 'Visão geral', icon: BarChart3 },
  { id: 'users', label: 'Usuários', icon: UserCog },
  { id: 'companies', label: 'Empresas', icon: Building2 },
  { id: 'announcements', label: 'Comunicados', icon: Megaphone },
  { id: 'fiscal-defaults', label: 'Parâmetros de referência', icon: Scale },
  { id: 'architecture', label: 'Arquitetura e RLS', icon: Server },
];

export const MASTER_SECTION_LABELS: Record<MasterSectionId, string> = {
  overview: 'Indicadores operacionais',
  users: 'Gestão de usuários',
  companies: 'Gestão de empresas',
  announcements: 'Comunicados da plataforma',
  'fiscal-defaults': 'Parâmetros fiscais de referência',
  architecture: 'Arquitetura Supabase e RLS',
};

export const MASTER_SECURITY_ICON = ShieldCheck;

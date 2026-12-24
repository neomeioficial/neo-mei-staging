import { MeiActivityType } from '../types/domain';

export interface SystemColorOption {
  id: string;
  name: string;
  hex: string;
  hoverHex: string;
}

export const DEFAULT_PRIMARY_COLOR = '#7C3AED';
export const DEFAULT_PRIMARY_HOVER = '#6D28D9';

export const SYSTEM_PRIMARY_COLORS: SystemColorOption[] = [
  { id: 'roxo', name: 'Roxo', hex: '#7C3AED', hoverHex: '#6D28D9' },
  { id: 'azul', name: 'Azul', hex: '#2563EB', hoverHex: '#1D4ED8' },
  { id: 'indigo', name: 'Índigo', hex: '#4F46E5', hoverHex: '#4338CA' },
  { id: 'esmeralda', name: 'Esmeralda', hex: '#059669', hoverHex: '#047857' },
  { id: 'petroleo', name: 'Petróleo', hex: '#0D9488', hoverHex: '#0F766E' },
  { id: 'ambar', name: 'Âmbar', hex: '#D97706', hoverHex: '#B45309' },
  { id: 'grafite', name: 'Grafite', hex: '#334155', hoverHex: '#1E293B' },
];

export function resolveSystemColor(hex?: string): SystemColorOption {
  return (
    SYSTEM_PRIMARY_COLORS.find((c) => c.hex.toLowerCase() === hex?.toLowerCase()) ??
    SYSTEM_PRIMARY_COLORS[0]
  );
}

export interface BusinessSegmentOption {
  value: string;
  label: string;
  defaultActivityType: MeiActivityType;
}

export const BUSINESS_SEGMENTS: BusinessSegmentOption[] = [
  {
    value: 'Prestação de serviços',
    label: 'Prestação de serviços',
    defaultActivityType: 'servicos',
  },
  {
    value: 'Comércio e varejo',
    label: 'Comércio e varejo',
    defaultActivityType: 'comercio',
  },
  {
    value: 'Comércio e serviços',
    label: 'Comércio e serviços',
    defaultActivityType: 'comercio_servicos',
  },
  {
    value: 'Design, marketing e tecnologia',
    label: 'Design, marketing e tecnologia',
    defaultActivityType: 'servicos',
  },
  {
    value: 'Beleza, estética e bem-estar',
    label: 'Beleza, estética e bem-estar',
    defaultActivityType: 'servicos',
  },
  {
    value: 'Alimentação e gastronomia',
    label: 'Alimentação e gastronomia',
    defaultActivityType: 'comercio_servicos',
  },
  {
    value: 'Manutenção, reparos e obras',
    label: 'Manutenção, reparos e obras',
    defaultActivityType: 'servicos',
  },
  {
    value: 'Produção artesanal e indústria',
    label: 'Produção artesanal e indústria',
    defaultActivityType: 'comercio',
  },
  {
    value: 'Consultoria e educação',
    label: 'Consultoria e educação',
    defaultActivityType: 'servicos',
  },
  {
    value: 'Outros segmentos',
    label: 'Outros segmentos',
    defaultActivityType: 'servicos',
  },
];

export const BRAZILIAN_STATES = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

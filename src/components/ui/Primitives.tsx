import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';

export const BrandLogo: React.FC<{ dark?: boolean; compact?: boolean; master?: boolean }> = ({
  dark = false,
  compact = false,
  master = false,
}) => {
  return (
    <div className="flex items-center gap-2.5 shrink-0 select-none">
      <div
        className={`flex h-8 w-8 items-center justify-center rounded-lg font-bold text-sm tracking-tight shrink-0 ${
          master
            ? 'bg-slate-800 text-white border border-slate-600'
            : 'bg-[var(--color-brand-primary)] text-white'
        }`}
        aria-hidden="true"
      >
        NM
      </div>
      {!compact && (
        <div className="leading-tight">
          <div
            className={`text-sm font-bold tracking-tight whitespace-nowrap ${
              dark ? 'text-white' : 'text-slate-900'
            }`}
          >
            {master ? 'NEO MEI MASTER' : 'NEO MEI'}
          </div>
          <div
            className={`text-[11px] font-medium whitespace-nowrap ${
              dark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            NeoDigital
          </div>
        </div>
      )}
    </div>
  );
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
  loadingLabel?: string;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  loadingLabel,
  disabled,
  className = '',
  children,
  ...props
}) => {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-primary)] focus-visible:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0';

  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-[var(--color-brand-primary)] text-white hover:bg-[var(--color-brand-hover)]',
    secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 hover:text-slate-900',
    ghost: 'bg-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900',
    danger: 'bg-[#DC2626] text-white hover:bg-red-700',
  };

  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'h-9 px-3 text-xs',
    md: 'h-10 sm:h-10 min-h-[40px] px-4 text-sm',
  };

  return (
    <button
      disabled={Boolean(disabled || loading)}
      aria-busy={loading || undefined}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
};

export const Panel: React.FC<{
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md';
}> = ({ children, className = '', padding = 'md' }) => {
  const padMap = {
    none: '',
    sm: 'p-4',
    md: 'p-4 sm:p-5',
  };
  return (
    <div className={`bg-white border border-slate-200 rounded-lg ${padMap[padding]} ${className}`}>
      {children}
    </div>
  );
};

export const PageHeader: React.FC<{
  title: string;
  description?: string;
  actions?: React.ReactNode;
}> = ({ title, description, actions }) => (
  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-4 border-b border-slate-200">
    <div className="min-w-0">
      <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
        {title}
      </h1>
      {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

export const KpiCard: React.FC<{
  label: string;
  value: string;
  subtext?: string;
  tone?: 'default' | 'revenue' | 'expense' | 'primary' | 'warning';
}> = ({ label, value, subtext, tone = 'default' }) => {
  const valueToneMap = {
    default: 'text-slate-900',
    revenue: 'text-[#16A34A]',
    expense: 'text-[#DC2626]',
    primary: 'text-[var(--color-brand-primary)]',
    warning: 'text-amber-700',
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 min-w-0">
      <div className="text-xs font-medium text-slate-500 truncate">{label}</div>
      <div
        className={`mt-1.5 text-lg sm:text-xl xl:text-2xl font-bold tabular-nums tracking-tight truncate ${valueToneMap[tone]}`}
      >
        {value}
      </div>
      {subtext && <div className="mt-1 text-xs text-slate-500 truncate">{subtext}</div>}
    </div>
  );
};

export const SegmentedControl: React.FC<{
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}> = ({ options, value, onChange, className = '' }) => (
  <div
    className={`inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full ${className}`}
    role="tablist"
  >
    {options.map((opt) => {
      const active = opt.value === value;
      return (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={active}
          onClick={() => onChange(opt.value)}
          className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            active
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          {opt.label}
        </button>
      );
    })}
  </div>
);

export const StatusLabel: React.FC<{
  status:
    | 'pago'
    | 'parcial'
    | 'pendente'
    | 'atrasado'
    | 'cancelado'
    | 'ativo'
    | 'inativo'
    | 'ativa'
    | 'em_implantacao'
    | 'inativa'
    | 'suspenso'
    | 'convidado';
  customText?: string;
}> = ({ status, customText }) => {
  const styles: Record<string, { text: string; label: string }> = {
    pago: { text: 'text-[#16A34A]', label: 'Liquidado' },
    parcial: { text: 'text-blue-700', label: 'Parcial' },
    pendente: { text: 'text-amber-700', label: 'Pendente' },
    atrasado: { text: 'text-[#DC2626]', label: 'Vencido' },
    cancelado: { text: 'text-slate-400 line-through', label: 'Cancelado' },
    ativo: { text: 'text-[#16A34A]', label: 'Ativo' },
    inativo: { text: 'text-slate-500', label: 'Inativo' },
    ativa: { text: 'text-[#16A34A]', label: 'Ativa' },
    em_implantacao: { text: 'text-[var(--color-brand-primary)]', label: 'Em implantação' },
    inativa: { text: 'text-slate-500', label: 'Inativa' },
    suspenso: { text: 'text-[#DC2626]', label: 'Suspenso' },
    convidado: { text: 'text-amber-700', label: 'Convidado' },
  };

  const resolved = styles[status] ?? { text: 'text-slate-600', label: status };

  return (
    <span className={`text-xs font-medium whitespace-nowrap ${resolved.text}`}>
      {customText ?? resolved.label}
    </span>
  );
};

export const DemoContextStrip: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <div className="bg-slate-100 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs text-slate-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
    <span>
      <strong className="font-semibold text-slate-900">Ambiente demonstrativo</strong>
      {' · '}
      {compact
        ? 'Dados salvos apenas neste navegador.'
        : 'Dados mantidos localmente para avaliação funcional. Integração com Supabase e autenticação real previstas para a próxima etapa.'}
    </span>
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="py-10 px-4 text-center">
    <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
    <p className="mt-1 text-sm text-slate-500 max-w-md mx-auto">{description}</p>
    {actionLabel && onAction && (
      <div className="mt-4">
        <Button onClick={onAction}>{actionLabel}</Button>
      </div>
    )}
  </div>
);

export const Modal: React.FC<{
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}> = ({ open, title, description, onClose, children, maxWidthClass = 'max-w-lg' }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div
        className={`w-full ${maxWidthClass} bg-white sm:rounded-lg rounded-t-xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden`}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2 id="modal-title" className="text-base font-bold text-slate-900">
              {title}
            </h2>
            {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

export const ConfirmModal: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  onCancel: () => void;
  onConfirm: (reason?: string) => void | boolean | Promise<void | boolean>;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Voltar',
  danger = true,
  requireReason = false,
  reasonLabel = 'Justificativa *',
  reasonPlaceholder = 'Descreva o motivo desta operação...',
  onCancel,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (open) {
      setReason('');
      setErr(null);
      setIsSubmitting(false);
      inFlightRef.current = false;
    }
  }, [open]);

  if (!open) return null;

  const handleClose = () => {
    if (inFlightRef.current) return;
    onCancel();
  };

  const handleConfirm = async () => {
    if (inFlightRef.current) return;
    const cleanReason = reason.trim();
    if (requireReason && cleanReason.length < 3) {
      setErr('Informe uma justificativa de pelo menos 3 caracteres para prosseguir.');
      return;
    }
    setErr(null);
    inFlightRef.current = true;
    setIsSubmitting(true);
    try {
      await onConfirm(cleanReason || undefined);
    } catch (caught) {
      setErr(
        caught instanceof Error
          ? caught.message
          : 'Não foi possível concluir a operação. Tente novamente.'
      );
    } finally {
      inFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Modal open={open} title={title} onClose={handleClose} maxWidthClass="max-w-md">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 leading-relaxed">{description}</p>
        {requireReason && (
          <FieldLabel htmlFor="confirm-reason" label={reasonLabel}>
            <textarea
              id="confirm-reason"
              rows={3}
              disabled={isSubmitting}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (err) setErr(null);
              }}
              placeholder={reasonPlaceholder}
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20 disabled:bg-slate-50"
            />
          </FieldLabel>
        )}
        {err && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]"
          >
            {err}
          </div>
        )}
        <div className="pt-2 border-t border-slate-200 flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={isSubmitting} onClick={handleClose}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={danger ? 'danger' : 'primary'}
            loading={isSubmitting}
            loadingLabel="Processando..."
            onClick={() => void handleConfirm()}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export const PaginationBar: React.FC<{
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (nextPage: number) => void;
}> = ({ page, pageSize, totalItems, onPageChange }) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems <= pageSize) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);

  return (
    <div className="px-4 py-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600">
      <span className="tabular-nums">
        Exibindo <strong className="text-slate-900">{start}–{end}</strong> de{' '}
        <strong className="text-slate-900">{totalItems}</strong> registros
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Anterior
        </Button>
        <span className="px-2 tabular-nums text-slate-700 font-medium">
          Página {page} de {totalPages}
        </span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Próxima
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
};

export const FieldLabel: React.FC<{
  htmlFor?: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}> = ({ htmlFor, label, hint, children }) => (
  <div className="space-y-1.5">
    <label htmlFor={htmlFor} className="block text-xs font-medium text-slate-700">
      {label}
    </label>
    {children}
    {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
  </div>
);

export const inputClassName =
  'w-full h-11 sm:h-10 px-3 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-[var(--color-brand-primary)] focus:ring-2 focus:ring-[var(--color-brand-primary)]/20 transition-colors';

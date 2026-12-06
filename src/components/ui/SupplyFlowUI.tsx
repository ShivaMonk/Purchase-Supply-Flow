import React from 'react';
import { AlertTriangle, CheckCircle2, Info, Search, X, XCircle } from 'lucide-react';

export type SFTone = 'blue' | 'emerald' | 'amber' | 'rose' | 'slate';

const ICON_TILE_TONES: Record<SFTone, string> = {
  blue: 'bg-[#EFF6FF] text-[#1660F6]',
  emerald: 'bg-[#ECFDF5] text-[#15803D]',
  amber: 'bg-[#FEFCE8] text-[#CA8A04]',
  rose: 'bg-[#FEF2F2] text-[#DC2626]',
  slate: 'bg-[#F1F5F9] text-[#475569]',
};

const BADGE_TONES: Record<SFTone, string> = {
  blue: 'bg-[#DBEAFE] text-[#1D4ED8]',
  emerald: 'bg-[#DCFCE7] text-[#15803D]',
  amber: 'bg-[#FEF3C7] text-[#A16207]',
  rose: 'bg-[#FEE2E2] text-[#B91C1C]',
  slate: 'bg-[#F1F5F9] text-[#475569]',
};

/**
 * Maps any SupplyFlow domain status string to a consistent accessible text+tint tone.
 */
export function resolveStatusTone(rawStatus?: string | null): SFTone {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (
    [
      'paid',
      'partially paid',
      'part paid',
      'approved',
      'confirmed',
      'completed',
      'delivered',
      'ready to ship',
      'active',
      'resolved',
      'attached',
      'accepted',
      'finalised',
      'finalized',
      'identity confirmed',
      'supplier confirmed',
      'reconciled',
      'applied',
    ].includes(s)
  ) {
    return 'emerald';
  }
  if (
    [
      'overdue',
      'overpaid',
      'overpaid — reconcile',
      'rejected',
      'declined',
      'cancelled',
      'canceled',
      'reversed',
      'corrections requested',
      'disputed',
      'at risk',
      'high',
      'urgent',
      'mismatch',
    ].includes(s)
  ) {
    return 'rose';
  }
  if (
    [
      'due',
      'pending',
      'pending review',
      'pending approval',
      'pending confirmation',
      'awaiting approval',
      'awaiting quotation',
      'awaiting confirmation',
      'under review',
      'uploaded',
      'open',
      'needs review',
      'partially allocated',
      'negotiating',
      'unconfirmed',
    ].includes(s)
  ) {
    return 'amber';
  }
  if (
    [
      'in production',
      'in transit',
      'booked',
      'customs',
      'customs clearance',
      'quoted',
      'quotation submitted',
      'converted',
      'dispatched',
      'processing',
      'planning',
      'credit issued',
      'replacement allocated',
    ].includes(s)
  ) {
    return 'blue';
  }
  return 'slate';
}

export const StatusBadge: React.FC<{
  status: string;
  tone?: SFTone;
  className?: string;
}> = ({ status, tone, className = '' }) => {
  const resolved = tone || resolveStatusTone(status);
  return (
    <span
      className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap ${BADGE_TONES[resolved]} ${className}`}
    >
      {status}
    </span>
  );
};

export type SFButtonVariant =
  | 'primary'
  | 'outlineBlue'
  | 'secondary'
  | 'success'
  | 'ghost'
  | 'danger'
  | 'subtleDanger';

const BUTTON_VARIANTS: Record<SFButtonVariant, string> = {
  primary:
    'bg-[#1660F6] text-white border border-transparent hover:bg-[#1250D4] shadow-[0_1px_2px_rgba(22,96,246,0.2)]',
  outlineBlue:
    'bg-white text-[#1660F6] border border-[#CBD5E1] hover:bg-[#EFF6FF] hover:border-[#93C5FD]',
  secondary:
    'bg-white text-[#334155] border border-[#CBD5E1] hover:bg-[#F8FAFC] hover:border-[#94A3B8]',
  success:
    'bg-[#15803D] text-white border border-transparent hover:bg-[#166534] shadow-[0_1px_2px_rgba(21,128,61,0.2)]',
  ghost:
    'bg-transparent text-[#475569] border border-transparent hover:bg-[#F1F5F9] hover:text-[#0F172A]',
  danger:
    'bg-[#DC2626] text-white border border-transparent hover:bg-[#B91C1C]',
  subtleDanger:
    'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100',
};

export interface SFButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: SFButtonVariant;
  size?: 'sm' | 'md';
}

export const SFButton: React.FC<SFButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}) => {
  const sizeClass = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-xs';
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
};

export const PageHeader: React.FC<{
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, actions, className = '' }) => (
  <div className={`flex flex-wrap items-start sm:items-center justify-between gap-4 ${className}`}>
    <div className="min-w-0">
      <h1 className="text-[26px] leading-tight font-bold tracking-tight text-[#0F172A]">
        {title}
      </h1>
      {subtitle && <p className="mt-1 text-sm text-[#64748B]">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
  </div>
);

export const SummaryCard: React.FC<{
  label: string;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  icon: React.ReactNode;
  tone?: SFTone;
  onClick?: () => void;
  className?: string;
}> = ({ label, value, sublabel, icon, tone = 'blue', onClick, className = '' }) => {
  const content = (
    <>
      <div
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${ICON_TILE_TONES[tone]}`}
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-[#64748B] truncate">{label}</div>
        <div className="mt-0.5 text-[21px] leading-snug font-bold font-mono-tabular text-[#0F172A] tracking-tight">
          {value}
        </div>
        {sublabel && <div className="mt-1 text-[11px] text-[#64748B]">{sublabel}</div>}
      </div>
    </>
  );

  const baseClass = `sf-card flex items-center gap-4 px-5 py-4 text-left ${className}`;
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`${baseClass} w-full hover:border-[#93C5FD] hover:bg-[#FCFDFF] transition-colors cursor-pointer`}
      >
        {content}
      </button>
    );
  }
  return <div className={baseClass}>{content}</div>;
};

export interface UnderlineTabItem<T extends string> {
  key: T;
  label: string;
  count?: number;
  badgeText?: string;
  badgeTone?: SFTone;
  icon?: React.ReactNode;
}

export function UnderlineTabs<T extends string>({
  tabs,
  activeKey,
  onChange,
  rightSlot,
  className = '',
}: {
  tabs: Array<UnderlineTabItem<T>>;
  activeKey: T;
  onChange: (key: T) => void;
  rightSlot?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE4F0] ${className}`}
    >
      <div className="flex items-center gap-1 overflow-x-auto -mb-px">
        {tabs.map((tab) => {
          const isActive = tab.key === activeKey;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onChange(tab.key)}
              className={`inline-flex items-center gap-2 border-b-[2.5px] px-4 py-2.5 text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'border-[#1660F6] text-[#1660F6] font-semibold'
                  : 'border-transparent text-[#475569] font-medium hover:text-[#0F172A] hover:border-[#CBD5E1]'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[11px] font-mono-tabular font-semibold ${
                    isActive
                      ? 'bg-[#EFF6FF] text-[#1660F6]'
                      : 'bg-[#E2E8F0]/70 text-[#475569]'
                  }`}
                >
                  {tab.count}
                </span>
              )}
              {tab.badgeText && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                    BADGE_TONES[tab.badgeTone || 'amber']
                  }`}
                >
                  {tab.badgeText}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {rightSlot && <div className="pb-2 shrink-0">{rightSlot}</div>}
    </div>
  );
}

export const SurfaceCard: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div className={`sf-card ${className}`}>{children}</div>
);

export const TableToolbar: React.FC<{
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  children?: React.ReactNode;
  className?: string;
}> = ({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Search...',
  children,
  className = '',
}) => (
  <div
    className={`flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#EEF2F6] bg-white ${className}`}
  >
    {onSearchChange !== undefined && (
      <div className="relative flex-1 min-w-[220px] max-w-md">
        <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-[#94A3B8]" />
        <input
          value={searchValue ?? ''}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          className="w-full rounded-xl border border-[#D5DFEC] bg-white pl-10 pr-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1660F6]"
        />
      </div>
    )}
    {children && <div className="flex flex-wrap items-center gap-2.5">{children}</div>}
  </div>
);

export const SFBanner: React.FC<{
  tone: 'info' | 'warning' | 'error' | 'success';
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}> = ({ tone, title, children, action, onDismiss, className = '' }) => {
  const styles = {
    info: 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A]',
    warning: 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]',
    error: 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]',
    success: 'border-[#BBF7D0] bg-[#ECFDF5] text-[#166534]',
  }[tone];
  const Icon =
    tone === 'error'
      ? XCircle
      : tone === 'warning'
      ? AlertTriangle
      : tone === 'success'
      ? CheckCircle2
      : Info;

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${styles} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="h-4 w-4 shrink-0 mt-0.5" />
        <div className="min-w-0 space-y-0.5">
          {title && <div className="font-semibold">{title}</div>}
          <div>{children}</div>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {action}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-md p-1 hover:bg-black/5 cursor-pointer"
            aria-label="Dismiss message"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}> = ({ title, description, icon, action }) => (
  <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
    {icon && (
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#64748B]">
        {icon}
      </div>
    )}
    <div className="text-sm font-semibold text-[#0F172A]">{title}</div>
    {description && <p className="mt-1 max-w-md text-xs text-[#64748B]">{description}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const ModalDialog: React.FC<{
  open: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  maxWidthClass?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({
  open,
  title,
  subtitle,
  onClose,
  maxWidthClass = 'max-w-lg',
  footer,
  children,
}) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A33]/55 backdrop-blur-[1px] p-4">
      <div
        className={`w-full ${maxWidthClass} max-h-[90vh] flex flex-col rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl overflow-hidden`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#EEF2F6] px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[#0F172A]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-[#64748B]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#EEF2F6] bg-[#F8FAFC] px-6 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

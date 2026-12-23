import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { THEME_COLORS } from '../types.ts';

/** Shared building blocks, so every screen looks and behaves the same. */
export const inputCls =
  'w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm text-slate-800 placeholder:text-slate-500 focus:border-primary-500 focus:ring-2 focus:ring-primary-200 outline-none transition disabled:bg-slate-100 disabled:text-slate-500';
export const labelCls = 'text-sm font-semibold text-slate-700';

/** A labelled control. The label wraps its control, so clicking it focuses the field. */
export const Field: React.FC<{ label: React.ReactNode; hint?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ label, hint, className = '', children }) => (
  <div className={`space-y-1.5 ${className}`}>
    <label className="block space-y-1.5"><span className={labelCls}>{label}</span>{children}</label>
    {hint && <p className="text-xs text-slate-500">{hint}</p>}
  </div>
);
/** The same look for a group of controls (colour swatches, day buttons…). */
export const FieldGroup: React.FC<{ label: string; hint?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ label, hint, className = '', children }) => (
  <fieldset className={`space-y-1.5 min-w-0 ${className}`}>
    <legend className={labelCls}>{label}</legend>
    {children}
    {hint && <p className="text-xs text-slate-500">{hint}</p>}
  </fieldset>
);

const TONES = {
  primary: 'bg-primary-600 text-white hover:bg-primary-700 border border-transparent',
  secondary: 'bg-white text-slate-700 hover:bg-slate-50 border border-slate-300',
  success: 'bg-emerald-700 text-white hover:bg-emerald-800 border border-transparent',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 border border-transparent'
};
export type Tone = keyof typeof TONES;

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { tone?: Tone; icon?: string; busy?: boolean; size?: 'sm' | 'md' }
export const Button: React.FC<ButtonProps> = ({ tone = 'primary', icon, busy, size = 'md', children, className = '', disabled, type = 'button', ...rest }) => (
  <button
    type={type} disabled={disabled || busy} {...rest}
    className={`inline-flex items-center justify-center gap-2 rounded-xl font-semibold whitespace-nowrap transition disabled:opacity-50 disabled:cursor-not-allowed ${size === 'sm' ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-sm'} ${TONES[tone]} ${className}`}
  >
    {(busy || icon) && <i className={`fas ${busy ? 'fa-spinner animate-spin' : icon}`} aria-hidden="true"></i>}
    {children}
  </button>
);

const ICON_TONES = {
  neutral: 'bg-slate-100 text-slate-600 hover:bg-slate-200', primary: 'bg-primary-50 text-primary-700 hover:bg-primary-100',
  success: 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100', warning: 'bg-amber-50 text-amber-700 hover:bg-amber-100',
  danger: 'bg-rose-50 text-rose-700 hover:bg-rose-100'
};
/** Icon-only button; `label` is required because it is the only name it has. */
export const IconButton: React.FC<{ icon: string; label: string; tone?: keyof typeof ICON_TONES; onClick?: () => void; disabled?: boolean }> = ({ icon, label, tone = 'neutral', onClick, disabled }) => (
  <button type="button" title={label} aria-label={label} onClick={onClick} disabled={disabled} className={`w-9 h-9 shrink-0 rounded-lg flex items-center justify-center transition disabled:opacity-40 ${ICON_TONES[tone]}`}>
    <i className={`fas ${icon} text-xs`} aria-hidden="true"></i>
  </button>
);

/** Full-width submit button that disables itself and shows a spinner while saving. */
export const SubmitButton: React.FC<{ busy?: boolean; icon?: string; children: React.ReactNode; tone?: 'primary' | 'danger'; disabled?: boolean }> = ({ busy, icon = 'fa-save', children, tone = 'primary', disabled }) => (
  <Button type="submit" tone={tone} busy={busy} icon={icon} disabled={disabled} className="w-full py-3">{busy ? 'Saving…' : children}</Button>
);

export const Card: React.FC<{ title?: React.ReactNode; icon?: string; actions?: React.ReactNode; className?: string; flush?: boolean; children: React.ReactNode }> = ({ title, icon, actions, className = '', flush, children }) => (
  <section className={`bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden ${className}`}>
    {title && (
      <header className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-bold text-slate-800 flex items-center gap-2.5">{icon && <i className={`fas ${icon} text-primary-600`} aria-hidden="true"></i>}{title}</h2>
        {actions}
      </header>
    )}
    <div className={flush ? '' : 'p-5'}>{children}</div>
  </section>
);

export const EmptyState: React.FC<{ icon?: string; title: string; hint?: React.ReactNode; action?: React.ReactNode }> = ({ icon = 'fa-folder-open', title, hint, action }) => (
  <div className="py-12 px-6 text-center">
    <i className={`fas ${icon} text-3xl text-slate-300 mb-3`} aria-hidden="true"></i>
    <p className="font-semibold text-slate-700">{title}</p>
    {hint && <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">{hint}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
/** Empty state inside a table body. */
export const EmptyRow: React.FC<{ span: number; title: string; icon?: string; hint?: React.ReactNode }> = ({ span, ...p }) => (
  <tr><td colSpan={span} data-full><EmptyState {...p} /></td></tr>
);

/** Buttons shown at the top right of the page, next to its title. */
export const PageActions: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost(document.getElementById('page-actions')); }, []);
  return host ? createPortal(children, host) : null;
};

/**
 * Wrapper for every table. It scrolls sideways with a shadow showing that more
 * follows, and with `stack` turns each row into a labelled card on phones.
 */
export const TableWrap: React.FC<{ stack?: boolean; className?: string; label?: string; children: React.ReactNode }> = ({ stack = true, className = '', label = 'Table', children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const table = ref.current?.querySelector('table');
    if (!stack || !table) return;
    const heads = Array.from(table.querySelectorAll('thead th'), th => th.textContent?.trim() || '');
    table.querySelectorAll('tbody tr').forEach(tr => Array.from(tr.children).forEach((td, i) => {
      if ((td as HTMLTableCellElement).colSpan > 1) td.setAttribute('data-full', '');           // messages that span the table
      else if (!td.hasAttribute('data-full') && td.getAttribute('data-label') !== (heads[i] || '')) td.setAttribute('data-label', heads[i] || '');
    }));
  });
  return <div ref={ref} className={`table-wrap ${stack ? 'table-stack' : ''} ${className}`} tabIndex={0} role="region" aria-label={label}>{children}</div>;
};

export const Pager: React.FC<{ page: number; pageSize: number; total: number; onPage: (p: number) => void }> = ({ page, pageSize, total, onPage }) => {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-sm text-slate-600">
      <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total.toLocaleString()}</span>
      <div className="flex gap-2">
        <Button size="sm" tone="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" tone="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
};

/** Show a long list in pages. A list that gets shorter (search, filter) falls back to its last page. */
export const usePaged = <T,>(all: T[], pageSize = 50) => {
  const [wanted, setPage] = useState(1);
  const page = Math.min(wanted, Math.max(1, Math.ceil(all.length / pageSize)));
  return { rows: all.slice((page - 1) * pageSize, page * pageSize), pager: <Pager page={page} pageSize={pageSize} total={all.length} onPage={setPage} /> };
};

/** Tabs / segmented choice. */
interface TabsProps<T extends string> { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: string }[]; label: string }
export const Tabs = <T extends string>({ value, onChange, options, label }: TabsProps<T>) => (
  <div className="flex gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto max-w-full w-fit" role="group" aria-label={label}>
    {options.map(o => (
      <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} className={`px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition ${value === o.value ? 'bg-white text-primary-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
        {o.icon && <i className={`fas ${o.icon} mr-2`} aria-hidden="true"></i>}{o.label}
      </button>
    ))}
  </div>
);

export const ColorPicker: React.FC<{ value?: string; onChange: (c: string) => void; label?: string }> = ({ value, onChange, label = 'Colour' }) => (
  <FieldGroup label={label}>
    <div className="flex flex-wrap gap-2">
      {THEME_COLORS.map(c => (
        <button key={c} type="button" title={c} aria-label={c} aria-pressed={value === c} onClick={() => onChange(c)} className={`w-9 h-9 rounded-xl bg-${c}-500 flex items-center justify-center transition ${value === c ? 'ring-2 ring-offset-2 ring-slate-500' : 'opacity-70 hover:opacity-100'}`}>
          {value === c && <i className="fas fa-check text-white text-xs" aria-hidden="true"></i>}
        </button>
      ))}
    </div>
  </FieldGroup>
);

/** Day numbers as the server uses them: 0 = Sunday … 6 = Saturday. */
const WEEK: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const daysOf = (csv?: string | null) => new Set(String(csv || '').split(',').filter(Boolean).map(n => Number(n) % 7));
export const dayNames = (csv?: string | null) => WEEK.filter(([n]) => daysOf(csv).has(n)).map(([, l]) => l).join(' ');
export const DaysPicker: React.FC<{ value: string; onChange: (csv: string) => void; label: string; hint?: string; className?: string }> = ({ value, onChange, label, hint, className }) => {
  const on = daysOf(value);
  const toggle = (n: number) => { const next = new Set(on); if (next.has(n)) next.delete(n); else next.add(n); if (next.size) onChange(Array.from(next).sort().join(',')); };
  return (
    <FieldGroup label={label} hint={hint} className={className}>
      <div className="flex flex-wrap gap-2">
        {WEEK.map(([n, l]) => <button key={n} type="button" aria-pressed={on.has(n)} onClick={() => toggle(n)} className={`px-3.5 py-2 rounded-xl text-sm font-semibold border transition ${on.has(n) ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}>{l}</button>)}
      </div>
    </FieldGroup>
  );
};

export const money = (n: unknown, symbol = 'Rs.') => `${symbol} ${(Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const G = 'bg-emerald-50 text-emerald-700 border-emerald-200', A = 'bg-amber-50 text-amber-800 border-amber-200', R = 'bg-rose-50 text-rose-700 border-rose-200';
const B = 'bg-blue-50 text-blue-700 border-blue-200', V = 'bg-violet-50 text-violet-700 border-violet-200', S = 'bg-slate-100 text-slate-600 border-slate-200', P = 'bg-primary-50 text-primary-700 border-primary-200';
const STATUS_TONE: Record<string, string> = {
  'IN-USE': G, ASSIGNED: B, AVAILABLE: P, BACKUP: A, FAULTY: R, PURCHASED: S, SOLD: V, SCRAPPED: S,
  OPEN: R, PENDING: A, FIXED: G, CLOSED: S, APPROVED: G, REJECTED: R, CANCELLED: S,
  PRESENT: G, LATE: A, 'HALF-DAY': V, ABSENT: R, 'ON-LEAVE': B, ACTIVE: G, DISABLED: S, INACTIVE: S,
  RECEIVED: G, RETURNED: G, REPAIRED: G, ADDED: G, ORDERED: S, 'GATE-OUT': A, 'GATE-IN': G, 'RETURNED-FAULTY': R,
  'OVER BUDGET': R, 'NEAR LIMIT': A, 'ON TRACK': G, OUT: A, IN: G
};
const STATUS_TEXT: Record<string, string> = { PURCHASED: 'On order', AVAILABLE: 'In stock' };
export const statusText = (s?: string | null) => {
  if (!s) return 'Unknown';
  return STATUS_TEXT[s] || s.replace(/[-_]/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase());
};
export const StatusBadge: React.FC<{ status?: string | null }> = ({ status }) => (
  <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${STATUS_TONE[String(status)] || S}`}>{statusText(status)}</span>
);

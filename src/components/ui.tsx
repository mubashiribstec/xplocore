import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { THEME_COLORS } from '../types.ts';
import { settingsNow } from '../lib/settings.ts';
import { statusText } from '../lib/text.ts';

export { statusText };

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
  <button type="button" title={label} aria-label={label} onClick={onClick} disabled={disabled} className={`w-9 h-9 shrink-0 rounded-lg inline-flex align-middle items-center justify-center transition disabled:opacity-40 ${ICON_TONES[tone]}`}>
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
        <h2 className="font-bold text-slate-800 flex items-center gap-2.5 flex-1 basis-44 min-w-0">{icon && <i className={`fas ${icon} text-primary-600`} aria-hidden="true"></i>}{title}</h2>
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
 * follows, and with `stack` turns each row into a labelled card on phones. The
 * first column is the title of the card, or the one marked with data-main.
 */
export const TableWrap: React.FC<{ stack?: boolean; className?: string; label?: string; children: React.ReactNode }> = ({ stack = true, className = '', label = 'Table', children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const table = ref.current?.querySelector('table');
    if (!stack || !table) return;
    const heads = Array.from(table.querySelectorAll('thead th'), th => (th.querySelector('input') ? '' : th.textContent?.trim() || '')), main = Array.from(table.querySelectorAll('thead th')).findIndex(th => th.hasAttribute('data-main')), first = main >= 0 ? main : heads.findIndex(Boolean);
    const mark = (td: Element, name: string, on: boolean) => { if (td.hasAttribute(name) !== on) td.toggleAttribute(name, on); };
    table.querySelectorAll('tbody tr').forEach(tr => Array.from(tr.children).forEach((td, i) => {
      if ((td as HTMLTableCellElement).colSpan > 1) { td.setAttribute('data-full', ''); return; }           // messages that span the table
      if (td.hasAttribute('data-full')) return;
      if (td.getAttribute('data-label') !== (heads[i] || '')) td.setAttribute('data-label', heads[i] || '');
      mark(td, 'data-title', i === first); mark(td, 'data-pick', i < first && !!td.querySelector('input[type=checkbox]')); mark(td, 'data-actions', heads[i] === 'Actions'); mark(td, 'data-none', i !== first && td.textContent === '—');
    }));
  });
  return <div ref={ref} className={`table-wrap ${stack ? 'table-stack' : ''} ${className}`} tabIndex={0} role="region" aria-label={label}>{children}</div>;
};

/** Name and value of several details side by side. Empty ones are shown as a dash. */
export const Facts: React.FC<{ rows: [string, React.ReactNode][] }> = ({ rows }) => (
  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">{rows.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-slate-500">{k}</dt><dd className="text-sm font-medium text-slate-800 break-words whitespace-pre-line">{v || '—'}</dd></div>)}</dl>
);
/** A line in a list: what it is, a detail below it, and buttons. */
export const Row: React.FC<{ title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode }> = ({ title, sub, children }) => (
  <li className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
    <div className="min-w-0"><p className="text-sm font-semibold text-slate-800">{title}</p>{sub && <p className="text-xs text-slate-500 mt-0.5">{sub}</p>}</div>
    {children && <div className="flex gap-2 shrink-0">{children}</div>}
  </li>
);
export const RowList: React.FC<{ children: React.ReactNode }> = ({ children }) => <ul className="divide-y divide-slate-100">{children}</ul>;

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

const empty = (v: unknown) => v === null || v === undefined || v === '';
const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;      // made once: far faster than localeCompare in long lists
const compare = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? a - b : byText(String(a), String(b)));
/**
 * Sort a table by pressing a column title. `value` gives what a column is sorted
 * by; `th` draws the title. Empty values always come last.
 */
export const useSorted = <T,>(rows: T[], value: (row: T, key: string) => unknown, start = '', startDown = false) => {
  const [by, setBy] = useState({ key: start, down: startDown });
  const latest = useRef(value);
  latest.current = value;
  const sorted = useMemo(() => (!by.key ? rows : rows.map(r => ({ r, v: latest.current(r, by.key) })).sort((a, b) => (empty(a.v) || empty(b.v) ? Number(empty(a.v)) - Number(empty(b.v)) : compare(a.v, b.v) * (by.down ? -1 : 1))).map(x => x.r)), [rows, by]);
  const th = (key: string, label: string, className = '') => (
    <th key={key} className={className} aria-sort={by.key === key ? (by.down ? 'descending' : 'ascending') : undefined}>
      <button type="button" onClick={() => setBy(b => ({ key, down: b.key === key && !b.down }))} className="inline-flex items-center gap-1.5 hover:text-slate-900">{label}<i className={`fas text-[10px] ${by.key === key ? (by.down ? 'fa-arrow-down' : 'fa-arrow-up') : 'fa-sort text-slate-400'}`} aria-hidden="true"></i></button>
    </th>
  );
  return { rows: sorted, th };
};

/** A month with arrows. Works in every browser, unlike <input type="month">. */
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MonthPicker: React.FC<{ value: string; onChange: (ym: string) => void; label?: string; max?: string; ahead?: number }> = ({ value, onChange, label = 'Month', max, ahead = 1 }) => {
  const [y, m] = value.split('-').map(Number), now = new Date().getFullYear();
  const years = Array.from(new Set([...Array.from({ length: 7 + ahead }, (_, i) => now - 6 + i), y])).filter(n => !max || n <= Number(max.slice(0, 4))).sort((a, b) => a - b);
  const set = (year: number, month: number) => { const ym = `${year}-${String(month).padStart(2, '0')}`; onChange(max && ym > max ? max : ym); };
  const move = (n: number) => { const d = new Date(y, m - 1 + n, 1); set(d.getFullYear(), d.getMonth() + 1); };
  const cls = `${inputCls} !w-auto !px-3`;
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={label}>
      <IconButton icon="fa-chevron-left" label="Month before" onClick={() => move(-1)} />
      <select aria-label="Month" className={cls} value={m} onChange={e => set(y, Number(e.target.value))}>{MONTH_NAMES.map((n, i) => <option key={n} value={i + 1} disabled={!!max && `${y}-${String(i + 1).padStart(2, '0')}` > max}>{n}</option>)}</select>
      <select aria-label="Year" className={cls} value={y} onChange={e => set(Number(e.target.value), m)}>{years.map(n => <option key={n} value={n}>{n}</option>)}</select>
      <IconButton icon="fa-chevron-right" label="Month after" disabled={!!max && value >= max} onClick={() => move(1)} />
    </div>
  );
};

/** Tabs / segmented choice. */
interface TabsProps<T extends string> { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: string; /** Number of things that wait there. */ count?: number }[]; label: string }
export const Tabs = <T extends string>({ value, onChange, options, label }: TabsProps<T>) => (
  <div className="flex gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto max-w-full w-fit" role="group" aria-label={label}>
    {options.map(o => (
      <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} className={`px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition ${value === o.value ? 'bg-white text-primary-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
        {o.icon && <i className={`fas ${o.icon} mr-2`} aria-hidden="true"></i>}{o.label}{!!o.count && <span className="ml-2 px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-bold">{o.count}</span>}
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

export const money = (n: unknown, symbol = settingsNow().currency_symbol || 'Rs.') => `${Number(n) < 0 ? '−' : ''}${symbol} ${Math.abs(Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** On / off. The label next to it must be tied to `id`. */
export const Switch: React.FC<{ checked: boolean; onChange: (v: boolean) => void; id?: string; label?: string; disabled?: boolean }> = ({ checked, onChange, id, label, disabled }) => (
  <button type="button" role="switch" id={id} aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
    className={`relative inline-flex w-11 h-6 shrink-0 rounded-full border transition disabled:opacity-50 ${checked ? 'bg-primary-600 border-primary-600' : 'bg-slate-300 border-slate-400'}`}>
    <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-[#fff] shadow transition-[left] ${checked ? 'left-[1.35rem]' : 'left-0.5'}`} aria-hidden="true"></span>
  </button>
);

/** A line of explanation with a colour that says how important it is. */
const NOTICE = { info: 'bg-primary-50 border-primary-200 text-slate-700', warning: 'bg-amber-50 border-amber-200 text-amber-800', danger: 'bg-rose-50 border-rose-200 text-rose-700', success: 'bg-emerald-50 border-emerald-200 text-emerald-800' };
const NOTICE_ICON = { info: 'fa-circle-info', warning: 'fa-triangle-exclamation', danger: 'fa-circle-exclamation', success: 'fa-circle-check' };
export const Notice: React.FC<{ tone?: keyof typeof NOTICE; action?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ tone = 'info', action, className = '', children }) => (
  <div role={tone === 'danger' ? 'alert' : undefined} className={`flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3 rounded-xl border text-sm ${NOTICE[tone]} ${className}`}>
    <div className="flex gap-3 flex-1 min-w-0"><i className={`fas ${NOTICE_ICON[tone]} mt-0.5`} aria-hidden="true"></i><div className="min-w-0">{children}</div></div>
    {action && <div className="flex flex-wrap gap-2 shrink-0">{action}</div>}
  </div>
);

/** One number with its name; several stand side by side. Pressing it can filter the list below. */
export const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: React.ReactNode; onClick?: () => void; active?: boolean }> = ({ label, value, hint, onClick, active }) => {
  const body = <><span className="block text-sm text-slate-600">{label}</span><span className="block text-xl sm:text-2xl font-semibold text-slate-900 mt-0.5 break-words">{value}</span>{hint && <span className="block text-xs text-slate-500 mt-0.5">{hint}</span>}</>;
  const cls = 'block text-left rounded-xl border px-4 py-3';
  return onClick ? <button type="button" aria-pressed={active} onClick={onClick} className={`${cls} transition ${active ? 'border-primary-500 bg-primary-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>{body}</button> : <div className={`${cls} border-slate-200 bg-white`}>{body}</div>;
};

/** Round picture with the initials of a person. */
const AVATAR = ['bg-indigo-100 text-indigo-700', 'bg-emerald-100 text-emerald-700', 'bg-amber-100 text-amber-800', 'bg-rose-100 text-rose-700', 'bg-blue-100 text-blue-700', 'bg-violet-100 text-violet-700', 'bg-teal-100 text-teal-700'];
export const Avatar: React.FC<{ name?: string | null; size?: 'sm' | 'md' | 'lg' }> = ({ name, size = 'md' }) => {
  const words = String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/);
  const text = ((words[0]?.[0] || '?') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
  const n = Array.from(String(name || '')).reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return <span aria-hidden="true" className={`inline-flex items-center justify-center shrink-0 rounded-full font-bold ${size === 'sm' ? 'w-8 h-8 text-xs' : size === 'lg' ? 'w-16 h-16 text-xl' : 'w-9 h-9 text-xs'} ${AVATAR[n % AVATAR.length]}`}>{text}</span>;
};

/** Search field with a clear button. */
export const SearchBox: React.FC<{ value: string; onChange: (v: string) => void; label?: string; placeholder?: string; className?: string }> = ({ value, onChange, label = 'Search', placeholder = 'Search…', className = 'w-full sm:w-64' }) => (
  <div className={`relative ${className}`}>
    <i className="fas fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 text-xs pointer-events-none" aria-hidden="true"></i>
    <input type="text" role="searchbox" aria-label={label} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); } }}
      className={`${inputCls} pl-9 ${value ? 'pr-9' : ''}`} />
    {value && <button type="button" aria-label="Clear search" onClick={() => onChange('')} className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 text-slate-500 hover:text-slate-800"><i className="fas fa-xmark" aria-hidden="true"></i></button>}
  </div>
);

export interface MenuItem { label: string; icon?: string; onClick: () => void; tone?: 'danger'; hidden?: boolean; checked?: boolean; divider?: boolean }
/** A button that opens a small menu. Arrow keys move, Escape closes. */
export const Menu: React.FC<{ label: string; items: MenuItem[]; children?: React.ReactNode; header?: React.ReactNode; className?: string }> = ({ label, items, children, header, className }) => {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; right: number; up: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const shown = items.filter(i => !i.hidden);
  const close = (focus = true) => { setOpen(false); if (focus) button.current?.focus(); };
  const toggle = () => {
    const r = button.current!.getBoundingClientRect(), up = r.bottom + 56 + shown.length * 40 > window.innerHeight && r.top > window.innerHeight / 2;
    setAt({ top: up ? r.top - 6 : r.bottom + 6, right: Math.max(8, window.innerWidth - r.right), up });
    setOpen(o => !o);
  };
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    const outside = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false); };
    const away = () => setOpen(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('scroll', away, true); window.addEventListener('resize', away);
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away); };
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const els = Array.from(panel.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') || []), i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.stopPropagation(); close(); } else if (e.key === 'Tab') close(false);
    else if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
  };
  if (!shown.length) return null;
  return (
    <>
      <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={toggle}
        className={className || 'w-9 h-9 shrink-0 rounded-lg inline-flex align-middle items-center justify-center transition bg-slate-100 text-slate-600 hover:bg-slate-200'}>
        {children || <i className="fas fa-ellipsis-vertical text-xs" aria-hidden="true"></i>}
      </button>
      {open && at && createPortal(
        <div ref={panel} role="menu" aria-label={label} onKeyDown={onKey} style={{ right: at.right, ...(at.up ? { bottom: window.innerHeight - at.top } : { top: at.top }) }}
          className="fixed z-50 min-w-52 max-w-[calc(100vw-1rem)] py-1.5 bg-white border border-slate-200 rounded-xl shadow-xl animate-fadeIn">
          {header && <div className="px-4 py-2.5 mb-1.5 border-b border-slate-100">{header}</div>}
          {shown.map(i => (
            <React.Fragment key={i.label}>
              {i.divider && <div role="separator" className="my-1.5 border-t border-slate-100"></div>}
              <button type="button" role={i.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={i.checked} onClick={() => { close(); i.onClick(); }}
                className={`w-full px-4 py-2.5 flex items-center gap-3 text-sm text-left transition ${i.tone === 'danger' ? 'text-rose-700 hover:bg-rose-50 focus:bg-rose-50' : 'text-slate-700 hover:bg-slate-100 focus:bg-slate-100'}`}>
                {i.icon && <i className={`fas ${i.icon} w-4 text-center text-xs`} aria-hidden="true"></i>}<span className="flex-1">{i.label}</span>{i.checked && <i className="fas fa-check text-xs" aria-hidden="true"></i>}
              </button>
            </React.Fragment>
          ))}
        </div>, document.body)}
    </>
  );
};

const G = 'bg-emerald-50 text-emerald-700 border-emerald-200', A = 'bg-amber-50 text-amber-800 border-amber-200', R = 'bg-rose-50 text-rose-700 border-rose-200';
const B = 'bg-blue-50 text-blue-700 border-blue-200', V = 'bg-violet-50 text-violet-700 border-violet-200', S = 'bg-slate-100 text-slate-600 border-slate-200', P = 'bg-primary-50 text-primary-700 border-primary-200';
const STATUS_TONE: Record<string, string> = {
  'IN-USE': G, ASSIGNED: B, AVAILABLE: P, BACKUP: A, FAULTY: R, PURCHASED: S, SOLD: V, SCRAPPED: S,
  BLOCKED: R, OFF: S, OPEN: R, PENDING: A, FIXED: G, CLOSED: S, APPROVED: G, REJECTED: R, CANCELLED: S,
  PRESENT: G, LATE: A, 'HALF-DAY': V, ABSENT: R, 'ON-LEAVE': B, ACTIVE: G, DISABLED: S, INACTIVE: S,
  RECEIVED: G, RETURNED: G, REPAIRED: G, ADDED: G, ORDERED: S, 'GATE-OUT': A, 'GATE-IN': G, 'RETURNED-FAULTY': R,
  ACCEPTED: B, 'HANDED-OVER': B, CONFIRMED: G, CHECKED: G, FOUND: G, RESTORED: P, MISSING: R, EXTRA: V,
  OUT: A, IN: G, PAID: G, 'WRITTEN-OFF': S, WRITTEN_OFF: S, DONE: G, LOST: R
};
/** `label` replaces the usual words, `tone` borrows the colour of another status. */
export const StatusBadge: React.FC<{ status?: string | null; label?: string; tone?: string }> = ({ status, label, tone }) => (
  <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${STATUS_TONE[tone || String(status)] || S}`}>{label || statusText(status)}</span>
);

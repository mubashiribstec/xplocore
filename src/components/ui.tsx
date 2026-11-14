import React from 'react';

/** Shared form building blocks so every form looks and behaves the same. */
export const inputCls =
  'w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-primary-500 outline-none transition text-sm disabled:opacity-60';
export const labelCls = 'text-xs font-bold text-slate-500 uppercase tracking-wider ml-1';

export const Field: React.FC<{ label: string; hint?: string; className?: string; children: React.ReactNode }> = ({ label, hint, className = '', children }) => (
  <label className={`block space-y-2 ${className}`}>
    <span className={labelCls}>{label}</span>
    {children}
    {hint && <span className="block text-[11px] text-slate-400 ml-1">{hint}</span>}
  </label>
);

/** Submit button that disables itself and shows a spinner while saving. */
export const SubmitButton: React.FC<{ busy?: boolean; icon?: string; children: React.ReactNode; tone?: 'primary' | 'danger'; disabled?: boolean }> = ({ busy, icon = 'fa-save', children, tone = 'primary', disabled }) => (
  <button
    type="submit" disabled={busy || disabled}
    className={`w-full py-4 text-white rounded-2xl font-bold transition shadow-lg flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed ${tone === 'danger' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-primary-600 hover:bg-primary-700'}`}
  >
    <i className={`fas ${busy ? 'fa-spinner animate-spin' : icon}`}></i>
    <span>{busy ? 'Saving…' : children}</span>
  </button>
);

export const money = (n: unknown, symbol = 'Rs.') => `${symbol} ${(Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const STATUS_TONE: Record<string, string> = {
  'IN-USE': 'bg-emerald-50 text-emerald-600 border-emerald-100', ASSIGNED: 'bg-blue-50 text-blue-600 border-blue-100',
  AVAILABLE: 'bg-primary-50 text-primary-600 border-primary-100', BACKUP: 'bg-amber-50 text-amber-600 border-amber-100',
  FAULTY: 'bg-rose-50 text-rose-600 border-rose-100', PURCHASED: 'bg-slate-50 text-slate-600 border-slate-200',
  SOLD: 'bg-violet-50 text-violet-600 border-violet-100', SCRAPPED: 'bg-slate-100 text-slate-500 border-slate-200',
  OPEN: 'bg-rose-50 text-rose-600 border-rose-100', PENDING: 'bg-amber-50 text-amber-600 border-amber-100',
  FIXED: 'bg-emerald-50 text-emerald-600 border-emerald-100', CLOSED: 'bg-slate-100 text-slate-500 border-slate-200',
  APPROVED: 'bg-emerald-50 text-emerald-600 border-emerald-100', REJECTED: 'bg-rose-50 text-rose-600 border-rose-100',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
  PRESENT: 'bg-emerald-50 text-emerald-600 border-emerald-100', LATE: 'bg-amber-50 text-amber-600 border-amber-100',
  'HALF-DAY': 'bg-violet-50 text-violet-600 border-violet-100', ABSENT: 'bg-rose-50 text-rose-600 border-rose-100',
  'ON-LEAVE': 'bg-blue-50 text-blue-600 border-blue-100'
};
export const StatusBadge: React.FC<{ status?: string | null }> = ({ status }) => (
  <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border whitespace-nowrap ${STATUS_TONE[String(status)] || 'bg-slate-50 text-slate-500 border-slate-200'}`}>
    {String(status || 'unknown').replace(/-/g, ' ')}
  </span>
);

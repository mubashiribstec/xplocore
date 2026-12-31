import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { SalaryOverview } from '../types.ts';
import { apiService } from '../api.ts';
import { monthKey, monthLabel } from '../lib/dates.ts';
import { can } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { go } from '../lib/route.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import Modal from './Modal.tsx';
import { Field, MonthPicker, Notice, SubmitButton, Switch, inputCls, labelCls, money } from './ui.tsx';

/** Months that were already paid with the old salary cannot change by themselves. */
const paidBefore = (months: string[]) => {
  if (months.length) toast(`${months.map(monthLabel).join(', ')} ${months.length === 1 ? 'is' : 'are'} already paid with the old salary. Undo the payslip and pay again, or add the difference as a bonus.`, { duration: 9000, icon: 'ℹ️' });
};

/** The salary of one person: amount, from when, allowances and deductions, and what it was before. */
export const SalaryForm: React.FC<{ employeeId: string; name: string; onClose: () => void; onSaved: () => void }> = ({ employeeId, name, onClose, onSaved }) => {
  const edit = can('hr.salaries.edit');
  const [data, setData] = useState<SalaryOverview | null>(null);
  const [f, setF] = useState({ base: '', from: monthKey(), reason: '' });
  const [parts, setParts] = useState<Record<string, { applies: boolean; amount: string }>>({});
  useEffect(() => {
    apiService.getSalary(employeeId).then(d => {
      setData(d); setF(x => ({ ...x, base: d.base_salary ? String(d.base_salary) : '' }));
      setParts(Object.fromEntries(d.parts.map(p => [p.id, { applies: p.applies, amount: p.own_amount === null || !p.applies ? '' : String(p.own_amount) }])));
    }).catch(e => { toast.error(e.message || 'Could not load the salary'); onClose(); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId]);
  const newBase = !!data && Number(f.base || 0) !== data.base_salary;
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const changed = data!.parts.filter(p => { const n = parts[p.id]; return n.applies !== p.applies || (n.applies && (n.amount === '' ? null : Number(n.amount)) !== p.own_amount); });
    if (!newBase && !changed.length) { onClose(); return; }
    try {
      const r = await apiService.saveSalary(employeeId, {
        ...(newBase ? { base_salary: Number(f.base) || 0, from_month: f.from, reason: f.reason.trim() } : {}),
        ...(changed.length ? { parts: changed.map(p => ({ id: p.id, applies: parts[p.id].applies, amount: parts[p.id].amount === '' ? null : Number(parts[p.id].amount) })) } : {})
      });
      toast.success('Salary saved');
      paidBefore(r.paid_months || []);
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save the salary', { duration: 7000 }); }
  });
  const shown = (p: SalaryOverview['parts'][number], n: number) => (p.method === 'PERCENT' ? `${n} %` : money(n));
  return (
    <Modal title={`Salary of ${name}`} onClose={onClose}>
      {!data ? <p className="py-10 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-2xl" aria-label="Loading"></i></p> : (
        <form onSubmit={save} className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <Field label="Monthly salary"><input type="number" min={0} step="0.01" disabled={!edit} className={`${inputCls} text-lg font-semibold`} value={f.base} onChange={e => setF({ ...f, base: e.target.value })} /></Field>
            {newBase && <div className="space-y-1.5"><span className={labelCls}>Valid from</span><MonthPicker label="Valid from" value={f.from} ahead={2} onChange={v => setF({ ...f, from: v })} /></div>}
            {newBase && data.base_salary > 0 && <Field label="Reason" className="sm:col-span-2" hint={f.from > monthKey() ? `Until then the salary stays ${money(data.base_salary)}.` : undefined}><input maxLength={255} className={inputCls} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></Field>}
          </div>
          {data.parts.length > 0 ? (
            <fieldset className="space-y-2">
              <legend className={labelCls}>Every month on top or taken off</legend>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {data.parts.map(p => {
                  const n = parts[p.id];
                  return (
                    <li key={p.id} className="px-4 py-3 flex flex-wrap items-center gap-3">
                      <Switch id={`part-${p.id}`} checked={!!n?.applies} disabled={!edit} onChange={v => setParts({ ...parts, [p.id]: { ...n, applies: v } })} />
                      <label htmlFor={`part-${p.id}`} className="flex-1 min-w-40 text-sm"><span className="font-semibold text-slate-800">{p.label}</span><span className="block text-xs text-slate-500">{p.kind === 'EARNING' ? 'Added' : 'Taken off'}, usually {shown(p, p.default_amount)}</span></label>
                      {n?.applies && <input type="number" min={0} max={p.method === 'PERCENT' ? 100 : undefined} step="0.01" disabled={!edit} aria-label={`${p.label}, ${p.method === 'PERCENT' ? 'percent' : 'amount'} for this person`} placeholder={String(p.default_amount)} className={`${inputCls} !w-32`} value={n.amount} onChange={e => setParts({ ...parts, [p.id]: { ...n, amount: e.target.value } })} />}
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ) : can('hr.salaries.edit') && <Notice action={<button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => { onClose(); go('lists', 'salary-parts'); }}>Set them up</button>}>Allowances such as house rent, and deductions such as tax, can be added to every salary.</Notice>}
          {data.rates.length > 1 && (
            <div>
              <p className={labelCls}>Salary so far</p>
              <ul className="mt-2 text-sm divide-y divide-slate-100 border-y border-slate-100">
                {data.rates.map((r, i) => <li key={i} className="py-2 flex items-baseline justify-between gap-3"><span className="text-slate-600">{r.from_month ? `From ${monthLabel(r.from_month)}` : 'At the start'}{r.reason && <span className="block text-xs text-slate-500">{r.reason}</span>}</span><b className="font-semibold text-slate-800 tabular-nums">{money(r.base_salary)}</b></li>)}
              </ul>
            </div>
          )}
          {edit && <SubmitButton busy={busy} icon="fa-check">Save salary</SubmitButton>}
        </form>
      )}
    </Modal>
  );
};

/** The yearly raise. */
export const IncrementForm: React.FC<{ employeeId: string; name: string; base: number; onClose: () => void; onSaved: () => void }> = ({ employeeId, name, base, onClose, onSaved }) => {
  const [percent, setPercent] = useState(String(settingsNow().annual_increment_percent ?? 10));
  const [from, setFrom] = useState(monthKey());
  const next = Math.round(base * (1 + (Number(percent) || 0) / 100));
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await apiService.applyIncrement(employeeId, { percent: Number(percent), from_month: from });
      toast.success(`${name} now earns ${money(r.base_salary)}`);
      paidBefore(r.paid_months || []);
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save the raise', { duration: 7000 }); }
  });
  return (
    <Modal size="sm" title={`Yearly raise for ${name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <Field label="Raise in percent"><input required type="number" min={0.01} max={100} step="0.01" className={inputCls} value={percent} onChange={e => setPercent(e.target.value)} /></Field>
        <div className="space-y-1.5"><span className={labelCls}>Valid from</span><MonthPicker label="Valid from" value={from} onChange={setFrom} /></div>
        <p className="text-sm text-slate-700">{money(base)} becomes <b className="font-semibold">{money(next)}</b> a month.</p>
        <SubmitButton busy={busy} icon="fa-arrow-trend-up">Save raise</SubmitButton>
      </form>
    </Modal>
  );
};

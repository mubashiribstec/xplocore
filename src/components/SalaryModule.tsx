import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { SalaryHistory, User, SystemSettings, PayrollPreview, PayrollRow } from '../types.ts';
import { apiService } from '../api.ts';
import { html, printDocument } from '../lib/html.ts';
import { formatDate, formatDateTime, monthKey, monthLabel } from '../lib/dates.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import Modal from './Modal.tsx';
import { Field, SubmitButton, inputCls, money } from './ui.tsx';

interface SalaryModuleProps {
  currentUser: User;
  settings: SystemSettings;
  /** Called after a base salary changes so the staff directory refreshes. */
  onRefresh: () => void;
}

interface Adjust { bonus: string; deduction: string }

/**
 * Payroll. The server computes base, PF, probation, unpaid days and the
 * suggested deduction; HR may change the bonus / deduction before paying, and
 * the server computes and stores the final amounts.
 */
const SalaryModule: React.FC<SalaryModuleProps> = ({ currentUser, settings, onRefresh }) => {
  const currency = settings.currency_symbol || 'Rs.';
  const fmt = (n: unknown) => money(n, currency);
  const [tab, setTab] = useState<'payouts' | 'history'>('payouts');
  const [month, setMonth] = useState(monthKey());
  const [preview, setPreview] = useState<PayrollPreview | null>(null);
  const [history, setHistory] = useState<SalaryHistory[]>([]);
  const [adjust, setAdjust] = useState<Record<string, Adjust>>({});
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState<string | null>(null);
  const [editBase, setEditBase] = useState<PayrollRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, h] = await Promise.all([apiService.getPayrollPreview(month), apiService.get<SalaryHistory>('salary_history')]);
      setPreview(p);
      setHistory(h);
      // Pre-fill each unpaid row with the server's suggested deduction; HR can change or clear it.
      setAdjust(prev => {
        const next: Record<string, Adjust> = {};
        for (const r of p.rows) next[r.employee_id] = prev[`${month}:${r.employee_id}`] || { bonus: '', deduction: r.suggested_deduction > 0 ? String(r.suggested_deduction) : '' };
        return next;
      });
    } catch (err: any) {
      toast.error(err.message || 'Could not load payroll');
    } finally { setLoading(false); }
  }, [month]);
  useEffect(() => { load(); }, [load]);

  const adj = (id: string): Adjust => adjust[id] || { bonus: '', deduction: '' };
  const setAdj = (id: string, patch: Partial<Adjust>) => setAdjust(prev => ({ ...prev, [id]: { ...adj(id), ...patch } }));
  const netOf = (r: PayrollRow) => r.earned_base - r.pf_deduction + (Number(adj(r.employee_id).bonus) || 0) - (Number(adj(r.employee_id).deduction) || 0);
  const payable = (r: PayrollRow) => !r.paid && !r.salary_missing && netOf(r) >= 0;

  const payOne = async (r: PayrollRow) => apiService.paySalary({
    employee_id: r.employee_id, month, bonus: Number(adj(r.employee_id).bonus) || 0,
    deduction: Number(adj(r.employee_id).deduction) || 0, unpaid_days: r.unpaid_days
  });

  const pay = async (r: PayrollRow) => {
    if (processing) return;
    if (!window.confirm(`Pay ${r.name} ${fmt(netOf(r))} for ${monthLabel(month)}?`)) return;
    setProcessing(r.employee_id);
    try {
      const res = await payOne(r);
      toast.success(`${r.name}: ${fmt(res.amount_paid)} recorded`);
      await load();
    } catch (err: any) { toast.error(err.message || 'Payment failed'); }
    finally { setProcessing(null); }
  };

  const [payAll, bulkBusy] = useAsyncAction(async () => {
    const targets = (preview?.rows || []).filter(payable);
    if (!targets.length) { toast('Nobody left to pay for this month'); return; }
    const total = targets.reduce((a, r) => a + netOf(r), 0);
    const cut = targets.reduce((a, r) => a + (Number(adj(r.employee_id).deduction) || 0), 0);
    if (!window.confirm(`Pay ${targets.length} staff member(s) a total of ${fmt(total)} for ${monthLabel(month)}?${cut > 0 ? `\n\nThis includes ${fmt(cut)} of deductions.` : ''}`)) return;
    let ok = 0;
    const errors: string[] = [];
    for (const r of targets) {
      try { await payOne(r); ok++; } catch (err: any) { errors.push(`${r.name}: ${err.message}`); }
    }
    await load();
    if (errors.length) toast.error(`${ok} paid, ${errors.length} failed. ${errors[0]}`, { duration: 9000 });
    else toast.success(`${ok} payment(s) recorded`);
  });

  const increment = async (r: PayrollRow) => {
    const pct = Number(settings.annual_increment_percent ?? 10);
    if (!window.confirm(`Apply the yearly increment of ${pct}% to ${r.name}? ${fmt(r.base_salary)} → ${fmt(Math.round(r.base_salary * (1 + pct / 100)))}`)) return;
    try {
      const res = await apiService.applyIncrement(r.employee_id);
      toast.success(`${r.name}: new base salary ${fmt(res.base_salary)}`);
      onRefresh();
      await load();
    } catch (err: any) { toast.error(err.message || 'Could not apply the increment'); }
  };

  const undo = async (h: SalaryHistory) => {
    if (!window.confirm(`Delete the payslip of ${h.employee_name} for ${h.month_year}? Use this only to correct a mistake.`)) return;
    try { await apiService.del('salary_history', h.id); toast.success('Payslip deleted'); await load(); }
    catch (err: any) { toast.error(err.message || 'Could not delete the payslip'); }
  };

  // Every value is escaped by the html`` tag; the print window contains no script.
  const printSlip = async (h: SalaryHistory) => {
    const bonus = Number(h.bonus) || 0, pf = Number(h.pf_deduction) || 0, ded = Number(h.deduction) || 0, net = Number(h.amount_paid) || 0;
    const base = h.base_salary != null ? Number(h.base_salary) : net + pf + ded - bonus;
    const ok = await printDocument({
      title: `Payslip ${h.employee_name} ${h.month_year}`,
      styles: 'td{border:none;border-bottom:1px solid #e2e8f0;padding:10px 12px;font-size:14px} td.v{text-align:right;font-weight:600} .total td{border-top:2px solid #0f172a;font-size:16px}',
      body: html`<h1>${settings.software_name || 'Payslip'}</h1><p class="muted">Payslip — ${h.month_year}</p>
        <table>
          <tr><td>Employee</td><td class="v">${h.employee_name}</td></tr>
          <tr><td>Employee ID</td><td class="v">${h.employee_id || ''}</td></tr>
          <tr><td>Payment date</td><td class="v">${formatDate(h.payment_date)}</td></tr>
          <tr><td>${h.earned_base != null && Number(h.earned_base) !== base ? `Salary for days employed (monthly ${fmt(base)})` : 'Base salary'}</td><td class="v">${fmt(h.earned_base ?? base)}</td></tr>
          <tr><td>Bonus</td><td class="v">${fmt(bonus)}</td></tr>
          <tr><td>Provident fund</td><td class="v">- ${fmt(pf)}</td></tr>
          <tr><td>Deduction${h.unpaid_days ? ` (${h.unpaid_days} unpaid day(s))` : ''}</td><td class="v">- ${fmt(ded)}</td></tr>
          <tr class="total"><td>Net paid</td><td class="v">${fmt(net)}</td></tr>
        </table>
        <p class="muted" style="margin-top:32px;text-align:center">Printed ${formatDateTime(new Date())} by ${currentUser.full_name}</p>`
    });
    if (!ok) toast.error('Allow pop-ups to print the payslip');
  };

  const rows = useMemo(() => preview?.rows || [], [preview]);
  const totals = useMemo(() => ({
    unpaid: rows.filter(r => !r.paid).length,
    paid: rows.filter(r => r.paid).reduce((a, r) => a + Number(r.paid!.amount_paid || 0), 0)
  }), [rows]);
  const pfPct = Number(settings.pf_percent_of_base || 0);

  return (
    <div className="space-y-8 animate-fadeIn">
      <div className="flex justify-center">
        <div className="bg-white p-1 rounded-2xl border border-slate-200 shadow-sm flex">
          {(['payouts', 'history'] as const).map(t => (
            <button key={t} type="button" onClick={() => setTab(t)} className={`px-6 sm:px-8 py-3 rounded-xl font-bold text-sm transition ${tab === t ? 'bg-primary-600 text-white' : 'text-slate-500 hover:bg-slate-50'}`}>
              <i className={`fas ${t === 'payouts' ? 'fa-hand-holding-usd' : 'fa-history'} mr-2`}></i>{t === 'payouts' ? 'Monthly payroll' : 'Payslip history'}
            </button>
          ))}
        </div>
      </div>

      {tab === 'payouts' ? (
        <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-6 sm:p-8 border-b border-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="text-xl font-bold text-slate-800 poppins">Payroll — {monthLabel(month)}</h3>
              <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest mt-1">
                PF after {settings.pf_eligible_after_months ?? 3} month(s) and probation · {pfPct > 0 ? `${pfPct}% of base` : `${fmt(settings.pf_amount ?? 0)} flat`} · {totals.unpaid} unpaid · {fmt(totals.paid)} paid
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input type="month" aria-label="Payroll month" max={monthKey()} value={month} onChange={e => e.target.value && setMonth(e.target.value)} className="px-4 py-2.5 bg-slate-50 border border-slate-100 rounded-xl text-sm font-bold text-slate-700" />
              <button type="button" onClick={payAll} disabled={bulkBusy || loading} className="px-4 py-2.5 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition disabled:opacity-50">
                {bulkBusy ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-bolt mr-2"></i>Pay everyone unpaid</>}
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
                  <th className="px-6 py-5">Employee</th><th className="px-6 py-5">Attendance</th><th className="px-6 py-5 text-right">Base</th>
                  <th className="px-6 py-5 text-right">PF</th><th className="px-6 py-5 text-center">Bonus / Deduction</th>
                  <th className="px-6 py-5 text-right">Net</th><th className="px-6 py-5 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {rows.map(r => {
                  const a = r.attendance;
                  const net = r.paid ? Number(r.paid.amount_paid) : netOf(r);
                  return (
                    <tr key={r.employee_id} className="hover:bg-slate-50/50 transition">
                      <td className="px-6 py-4">
                        <p className="text-sm font-bold text-slate-800 flex flex-wrap items-center gap-2">
                          {r.name}
                          {r.paid && <span className="bg-emerald-50 text-emerald-600 text-[8px] font-black uppercase px-1.5 py-0.5 rounded-md border border-emerald-200">Paid</span>}
                          {r.on_probation && <span className="bg-slate-100 text-slate-500 text-[8px] font-black uppercase px-1.5 py-0.5 rounded-md">Probation</span>}
                          {r.increment_due && <span className="bg-amber-50 text-amber-600 text-[8px] font-black uppercase px-1.5 py-0.5 rounded-md border border-amber-200">Increment due</span>}
                        </p>
                        <p className="text-[10px] text-slate-400">{r.department || '—'} · joined {formatDate(r.joining_date, 'n/a')}</p>
                      </td>
                      <td className="px-6 py-4 text-[11px] text-slate-500 whitespace-nowrap">
                        {a.present}/{a.working_days} days{a.late ? ` · ${a.late} late` : ''}
                        {r.no_attendance && <span className="block font-bold text-amber-700">No attendance recorded</span>}
                        {r.earned_base !== r.base_salary && <span className="block font-bold text-primary-700">Employed {r.employed_days} of {a.working_days} days</span>}
                        {r.unpaid_days > 0 && <span className="block font-bold text-rose-600">{r.unpaid_days} unpaid day(s){a.absent ? ` (${a.absent} absent)` : ''}</span>}
                      </td>
                      <td className="px-6 py-4 text-sm font-bold text-right whitespace-nowrap">
                        {r.salary_missing ? <span className="text-rose-600 text-xs">Not set</span> : <span className="text-slate-600">{fmt(r.earned_base)}{r.earned_base !== r.base_salary && <span className="block text-xs font-medium text-slate-500">of {fmt(r.base_salary)}</span>}</span>}
                      </td>
                      <td className="px-6 py-4 text-sm font-bold text-rose-500 text-right whitespace-nowrap">{(r.paid ? Number(r.paid.pf_deduction) : r.pf_deduction) > 0 ? `- ${fmt(r.paid ? r.paid.pf_deduction : r.pf_deduction)}` : '—'}</td>
                      <td className="px-6 py-3">
                        {r.paid ? (
                          <p className="text-[11px] text-center text-slate-500">+{fmt(r.paid.bonus)} / -{fmt(r.paid.deduction || 0)}</p>
                        ) : (
                          <div className="flex items-center justify-center gap-2">
                            <input type="number" min={0} step="0.01" placeholder="bonus" aria-label={`Bonus for ${r.name}`} value={adj(r.employee_id).bonus} onChange={e => setAdj(r.employee_id, { bonus: e.target.value })} className="w-24 px-2 py-1.5 bg-emerald-50/40 border border-emerald-100 rounded text-xs text-emerald-700 font-bold outline-none focus:ring-1 focus:ring-emerald-400" />
                            <input type="number" min={0} step="0.01" placeholder="deduct" aria-label={`Deduction for ${r.name}`} title={r.suggested_deduction > 0 ? `Suggested: ${fmt(r.suggested_deduction)} for ${r.unpaid_days} unpaid day(s)` : undefined} value={adj(r.employee_id).deduction} onChange={e => setAdj(r.employee_id, { deduction: e.target.value })} className="w-24 px-2 py-1.5 bg-rose-50/40 border border-rose-100 rounded text-xs text-rose-700 font-bold outline-none focus:ring-1 focus:ring-rose-400" />
                          </div>
                        )}
                      </td>
                      <td className={`px-6 py-4 text-sm font-black text-right whitespace-nowrap ${net < 0 ? 'text-rose-600' : 'text-primary-600'}`}>{r.salary_missing && !r.paid ? '—' : fmt(net)}</td>
                      <td className="px-6 py-4">
                        <div className="flex justify-center gap-2">
                          {r.paid ? (
                            <button type="button" onClick={() => printSlip(r.paid!)} className="px-3 py-1.5 bg-slate-50 text-slate-600 rounded-lg text-[10px] font-bold border border-slate-200 hover:bg-slate-100"><i className="fas fa-print mr-1"></i>Slip</button>
                          ) : (
                            <button type="button" onClick={() => pay(r)} disabled={!payable(r) || processing === r.employee_id} className="px-3 py-1.5 bg-primary-50 text-primary-600 rounded-lg text-[10px] font-bold border border-primary-100 hover:bg-primary-600 hover:text-white transition disabled:opacity-40 disabled:hover:bg-primary-50 disabled:hover:text-primary-600">
                              {processing === r.employee_id ? <i className="fas fa-spinner animate-spin"></i> : 'Pay'}
                            </button>
                          )}
                          {r.increment_due && !r.salary_missing && Number(settings.annual_increment_percent ?? 0) > 0 && (
                            <button type="button" onClick={() => increment(r)} title={`Apply ${settings.annual_increment_percent}% yearly increment`} className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-500 hover:text-white flex items-center justify-center transition"><i className="fas fa-arrow-trend-up text-[10px]"></i></button>
                          )}
                          <button type="button" onClick={() => setEditBase(r)} title="Change base salary" className="w-8 h-8 rounded-lg bg-slate-50 text-slate-400 hover:bg-emerald-500 hover:text-white flex items-center justify-center transition"><i className="fas fa-pen text-[10px]"></i></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!loading && rows.length === 0 && <tr><td colSpan={7} className="py-16 text-center text-slate-300 font-bold uppercase tracking-widest text-xs">No active staff records</td></tr>}
                {loading && rows.length === 0 && <tr><td colSpan={7} className="py-16 text-center text-slate-300"><i className="fas fa-spinner animate-spin text-xl"></i></td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-6 sm:p-8 border-b border-slate-50 flex items-center justify-between">
            <h3 className="text-xl font-bold text-slate-800 poppins">Payslip history</h3>
            <button type="button" onClick={() => apiService.exportCsv('salary_history').catch(e => toast.error(e.message))} className="px-4 py-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white border border-emerald-200 rounded-xl text-xs font-bold transition"><i className="fas fa-file-csv mr-2"></i>Export CSV</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-400">
                <tr><th className="px-6 py-5">Paid on</th><th className="px-6 py-5">Employee</th><th className="px-6 py-5">Month</th><th className="px-6 py-5 text-right">Bonus</th><th className="px-6 py-5 text-right">PF</th><th className="px-6 py-5 text-right">Deduction</th><th className="px-6 py-5 text-right">Net</th><th className="px-6 py-5 text-center">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {history.map(h => (
                  <tr key={h.id} className="hover:bg-slate-50 transition text-xs">
                    <td className="px-6 py-4 font-bold">{formatDate(h.payment_date)}</td>
                    <td className="px-6 py-4">{h.employee_name}</td>
                    <td className="px-6 py-4 text-slate-500">{h.month_year}</td>
                    <td className="px-6 py-4 text-right">{fmt(h.bonus)}</td>
                    <td className="px-6 py-4 text-right">{fmt(h.pf_deduction)}</td>
                    <td className="px-6 py-4 text-right">{fmt(h.deduction || 0)}</td>
                    <td className="px-6 py-4 text-right font-bold text-emerald-600">{fmt(h.amount_paid)}</td>
                    <td className="px-6 py-4">
                      <div className="flex justify-center gap-2">
                        <button type="button" onClick={() => printSlip(h)} title="Print payslip" className="w-8 h-8 rounded-lg bg-primary-50 text-primary-600 hover:bg-primary-100 flex items-center justify-center"><i className="fas fa-print text-[10px]"></i></button>
                        <button type="button" onClick={() => undo(h)} title="Delete payslip" className="w-8 h-8 rounded-lg bg-slate-50 text-slate-400 hover:bg-rose-50 hover:text-rose-500 flex items-center justify-center"><i className="fas fa-trash-alt text-[10px]"></i></button>
                      </div>
                    </td>
                  </tr>
                ))}
                {history.length === 0 && <tr><td colSpan={8} className="py-16 text-center text-slate-300 font-bold uppercase tracking-widest text-xs">No payslips yet</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editBase && <BaseSalaryModal row={editBase} currency={currency} onClose={() => setEditBase(null)} onSaved={async () => { setEditBase(null); onRefresh(); await load(); }} />}
    </div>
  );
};

const BaseSalaryModal: React.FC<{ row: PayrollRow; currency: string; onClose: () => void; onSaved: () => void }> = ({ row, currency, onClose, onSaved }) => {
  const [value, setValue] = useState(String(row.base_salary || ''));
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiService.update('employees', row.employee_id, { base_salary: Number(value) || 0 });
      toast.success('Base salary updated');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not update the salary'); }
  });
  return (
    <Modal title={`Base salary — ${row.name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <Field label={`Monthly base salary (${currency})`} hint="Applies to payslips recorded from now on; existing payslips do not change.">
          <input required type="number" min={0} step="0.01" autoFocus className={`${inputCls} text-xl font-bold`} value={value} onChange={e => setValue(e.target.value)} />
        </Field>
        <SubmitButton busy={busy}>Save salary</SubmitButton>
      </form>
    </Modal>
  );
};

export default SalaryModule;


import React, { useMemo, useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { Employee, User, SalaryHistory, SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import Modal from './Modal.tsx';

interface SalaryModuleProps {
  employees: Employee[];
  currentUser: User;
  settings: SystemSettings;
  onRefresh?: () => void;
}

const SalaryModule: React.FC<SalaryModuleProps> = ({ employees, currentUser, settings, onRefresh }) => {
  const [activeTab, setActiveTab] = useState<'payouts' | 'history'>('payouts');
  const [history, setHistory] = useState<SalaryHistory[]>([]);
  const [adjustingEmp, setAdjustingEmp] = useState<Employee | null>(null);
  const [loading, setLoading] = useState(false);
  const [processing, setProcessing] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [slipFor, setSlipFor] = useState<SalaryHistory | null>(null);
  // Per-row bonus / deduction inputs, keyed by employee id (string for editing fluidity).
  const [adj, setAdj] = useState<Record<string, { bonus: string; deduction: string }>>({});
  const getAdj = (id: string) => adj[id] || { bonus: '', deduction: '' };
  const setRow = (id: string, patch: Partial<{ bonus: string; deduction: string }>) =>
    setAdj(prev => ({ ...prev, [id]: { ...getAdj(id), ...patch } }));

  const currency = settings.currency_symbol || 'Rs.';
  const fmt = (n: number) => `${currency} ${Number(n || 0).toLocaleString()}`;

  const fetchHistory = async () => {
    try {
      const data = await apiService.get<SalaryHistory>('salary_history');
      setHistory(data || []);
    } catch (e) {
      // The endpoint exists; only surface real errors, not empty results.
      console.warn('salary_history fetch failed', e);
    }
  };

  useEffect(() => { fetchHistory(); }, []);

  const monthKey = (d: Date) =>
    new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(d);

  const calculateTotalPF = (empId: string) =>
    history
      .filter(h => h.employee_id === empId)
      .reduce((acc, c) => acc + (Number(c.pf_deduction) || 0), 0);

  // Read payroll rules from settings, fall back to legacy defaults so the
  // module behaves the same on an old DB that hasn't migrated yet.
  const pfFlat   = Number(settings.pf_amount ?? 2000);
  const pfPct    = Number(settings.pf_percent_of_base ?? 0);
  const pfAfter  = Number(settings.pf_eligible_after_months ?? 3);
  const probDef  = Number(settings.default_probation_months ?? 3);

  const getSalaryInfo = (emp: Employee) => {
    const base = Number(emp.base_salary) || 30000;
    const joining = emp.joining_date ? new Date(emp.joining_date) : null;
    const now = new Date();

    let isAnniversaryAlert = false;
    let pfDeduction = 0;
    let isProbation = true;

    if (joining) {
      const monthsDiff =
        (now.getFullYear() - joining.getFullYear()) * 12 +
        (now.getMonth() - joining.getMonth());
      const yearsDiff = monthsDiff / 12;
      if (yearsDiff >= 1) isAnniversaryAlert = true;
      if (monthsDiff >= pfAfter) {
        // Percent-of-base overrides flat amount when configured.
        pfDeduction = pfPct > 0 ? Math.round((base * pfPct) / 100) : pfFlat;
      }
      isProbation = monthsDiff < (emp.probation_months || probDef);
    }

    const totalPF = calculateTotalPF(emp.id);
    const thisMonth = monthKey(now);
    const alreadyPaidThisMonth = history.some(
      h => h.employee_id === emp.id && h.month_year === thisMonth
    );

    return {
      base,
      pfDeduction,
      net: base - pfDeduction,
      isProbation,
      isAnniversaryAlert,
      totalPF,
      alreadyPaidThisMonth
    };
  };

  // Local-date YYYY-MM-DD (avoids UTC drift dropping evening payouts onto the
  // previous calendar day).
  const todayYmd = (() => {
    const d = new Date();
    const p = (n: number) => n.toString().padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  })();

  const buildPayout = (emp: Employee, info: ReturnType<typeof getSalaryInfo>) => {
    const a = getAdj(emp.id);
    const bonus = Number(a.bonus) || 0;
    const deduction = Number(a.deduction) || 0;
    const net = info.net + bonus - deduction;
    const payload: SalaryHistory & { paid_by?: string } = {
      id: `PAY-${Date.now()}-${emp.id}`,
      employee_id: emp.id,
      employee_name: emp.name,
      amount_paid: net,
      pf_deduction: info.pfDeduction,
      bonus,
      payment_date: todayYmd,
      month_year: monthKey(new Date()),
      paid_by: currentUser.id
    };
    return { net, bonus, deduction, payload };
  };

  const handleProcessPayout = async (emp: Employee) => {
    const info = getSalaryInfo(emp);
    if (info.alreadyPaidThisMonth) {
      toast.error(`${emp.name} has already been paid for ${monthKey(new Date())}.`);
      return;
    }
    const { net, payload } = buildPayout(emp, info);
    if (!window.confirm(`Confirm payout of ${fmt(net)} for ${emp.name}?`)) return;

    setProcessing(emp.id);
    try {
      await apiService.genericSave('salary_history', payload);
      await fetchHistory();
      setRow(emp.id, { bonus: '', deduction: '' });
      toast.success(`Payout recorded for ${emp.name}`);
    } catch (err: any) {
      toast.error(err.message || 'Payout failed');
    } finally {
      setProcessing(null);
    }
  };

  const handleProcessAll = async () => {
    // Refetch latest history to avoid acting on a stale snapshot
    // (another admin might have already paid someone). The server also
    // has a UNIQUE(employee_id, month_year) constraint that backstops
    // this check.
    let freshHistory: SalaryHistory[] = history;
    try {
      freshHistory = await apiService.get<SalaryHistory>('salary_history');
      setHistory(freshHistory);
    } catch (_) { /* fall through with stale snapshot */ }

    const thisMonth = monthKey(new Date());
    const alreadyPaid = new Set(
      freshHistory.filter(h => h.month_year === thisMonth).map(h => h.employee_id)
    );

    const pending = employees
      .map(e => ({ emp: e, info: getSalaryInfo(e) }))
      .filter(({ emp, info }) => !alreadyPaid.has(emp.id) && !info.isProbation);
    if (pending.length === 0) {
      toast('Nothing to pay — everyone is either paid or in probation.', { icon: '✅' });
      return;
    }
    const totalNet = pending.reduce((acc, { emp, info }) => acc + buildPayout(emp, info).net, 0);
    if (!window.confirm(`Process ${pending.length} payout(s), total ${fmt(totalNet)}?`)) return;
    setBulkBusy(true);
    let failed = 0;
    let skipped = 0;
    for (const { emp, info } of pending) {
      // Re-check inside the loop: a parallel run could have inserted between
      // our refetch and this iteration.
      if (alreadyPaid.has(emp.id)) { skipped++; continue; }
      const { payload } = buildPayout(emp, info);
      try {
        await apiService.genericSave('salary_history', payload);
        alreadyPaid.add(emp.id);
        setRow(emp.id, { bonus: '', deduction: '' });
      } catch (e: any) {
        // The server's UNIQUE constraint surfaces here on a race.
        if (String(e?.message || '').toLowerCase().includes('duplicate')) {
          skipped++;
          alreadyPaid.add(emp.id);
        } else {
          failed++;
        }
      }
    }
    setBulkBusy(false);
    await fetchHistory();
    const ok = pending.length - failed - skipped;
    if (failed === 0 && skipped === 0) toast.success(`Processed ${ok} payouts.`);
    else if (failed === 0) toast(`Processed ${ok}, skipped ${skipped} already paid`, { icon: '⚠️' });
    else toast.error(`Processed ${ok} of ${pending.length} · ${failed} failed · ${skipped} skipped`);
  };

  // One-click annual increment using the org-wide percentage from settings.
  // Updates the employee's base_salary in place; the modal flow remains for
  // anything custom.
  const handleApplyIncrement = async (emp: Employee) => {
    const pct = Number(settings.annual_increment_percent ?? 0);
    if (!pct || pct <= 0) {
      toast.error('Set "Annual increment %" in Settings → Payroll rules first.');
      return;
    }
    const base = Number(emp.base_salary) || 30000;
    const newBase = Math.round(base * (1 + pct / 100));
    if (!window.confirm(`Apply ${pct}% increment to ${emp.name}?\n${fmt(base)} → ${fmt(newBase)}`)) return;
    try {
      await apiService.genericSave('employees', { ...emp, base_salary: newBase });
      toast.success(`${emp.name} now on ${fmt(newBase)}`);
      onRefresh?.();
    } catch (err: any) {
      toast.error(err.message || 'Increment failed');
    }
  };

  const handleUpdateBase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingEmp) return;
    const formData = new FormData(e.currentTarget as HTMLFormElement);
    const newVal = Number(formData.get('base'));

    if (!Number.isFinite(newVal) || newVal < 0) {
      toast.error('Invalid salary value.');
      return;
    }

    setLoading(true);
    try {
      const updatedEmp = { ...adjustingEmp, base_salary: newVal };
      await apiService.genericSave('employees', updatedEmp);
      setAdjustingEmp(null);
      toast.success('Manual increment applied.');
      onRefresh?.();
    } catch (err: any) {
      toast.error('Failed to update salary: ' + (err.message || err));
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async () => {
    try {
      await apiService.exportCsv('salary_history');
      toast.success('Salary history exported');
    } catch (err: any) {
      toast.error(err.message || 'Export failed');
    }
  };

  const printSlip = (h: SalaryHistory) => {
    const win = window.open('', '_blank', 'width=700,height=900');
    if (!win) return toast.error('Popup blocked');
    const css = `
      body { font-family: 'Segoe UI', Arial, sans-serif; padding: 40px; color: #1e293b; }
      h1 { margin: 0 0 4px; font-size: 22px; }
      .sub { color: #64748b; font-size: 13px; margin-bottom: 28px; }
      table { width: 100%; border-collapse: collapse; margin-top: 8px; }
      td { padding: 10px 12px; border-bottom: 1px solid #e2e8f0; font-size: 14px; }
      td.k { color: #64748b; }
      td.v { text-align: right; font-weight: 600; }
      .total td { border-top: 2px solid #0f172a; padding-top: 16px; font-size: 16px; }
      .footer { margin-top: 40px; font-size: 11px; color: #94a3b8; text-align: center; }
    `;
    const bonus = Number(h.bonus) || 0;
    const pf = Number(h.pf_deduction) || 0;
    const amount = Number(h.amount_paid) || 0;
    win.document.write(`<!doctype html><html><head><title>Salary Slip</title><style>${css}</style></head><body>
      <h1>${settings.software_name || 'Salary Slip'}</h1>
      <div class="sub">Payslip — ${h.month_year}</div>
      <table>
        <tr><td class="k">Employee</td><td class="v">${h.employee_name}</td></tr>
        <tr><td class="k">Employee ID</td><td class="v">${h.employee_id}</td></tr>
        <tr><td class="k">Payment date</td><td class="v">${h.payment_date}</td></tr>
        <tr><td class="k">Gross (base + bonus)</td><td class="v">${fmt(amount + pf)}</td></tr>
        <tr><td class="k">Bonus</td><td class="v">${fmt(bonus)}</td></tr>
        <tr><td class="k">PF deduction</td><td class="v">- ${fmt(pf)}</td></tr>
        <tr class="total"><td class="k">Net paid</td><td class="v">${fmt(amount)}</td></tr>
      </table>
      <div class="footer">Generated ${new Date().toLocaleString()} by ${currentUser.full_name}</div>
      <script>window.onload = () => window.print();</script>
    </body></html>`);
    win.document.close();
  };

  const enrichedHistory = useMemo(
    () => [...history].sort((a, b) => (b.payment_date || '').localeCompare(a.payment_date || '')),
    [history]
  );

  return (
    <div className="space-y-8 animate-fadeIn">
      <div className="flex justify-center mb-6">
        <div className="bg-white p-1 rounded-2xl border border-slate-200 shadow-sm flex">
          <button onClick={() => setActiveTab('payouts')} className={`px-8 py-3 rounded-xl font-bold text-sm transition ${activeTab === 'payouts' ? 'bg-primary-600 text-white shadow-lg shadow-primary-100' : 'text-slate-400 hover:text-slate-600'}`}>
            <i className="fas fa-hand-holding-usd mr-2"></i> Monthly Payouts
          </button>
          <button onClick={() => setActiveTab('history')} className={`px-8 py-3 rounded-xl font-bold text-sm transition ${activeTab === 'history' ? 'bg-primary-600 text-white shadow-lg shadow-primary-100' : 'text-slate-400 hover:text-slate-600'}`}>
            <i className="fas fa-history mr-2"></i> Salary History
          </button>
        </div>
      </div>

      {activeTab === 'payouts' ? (
        <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-50 flex items-center justify-between gap-3">
             <div>
               <h3 className="text-xl font-bold text-slate-800 poppins">Enterprise Payroll Projection</h3>
               <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest mt-1">
                 PF eligibility: after {pfAfter} month(s) · {pfPct > 0 ? `${pfPct}% of base` : `${fmt(pfFlat)} flat`}
               </p>
             </div>
             <button
               onClick={handleProcessAll}
               disabled={bulkBusy}
               className="px-4 py-2.5 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition disabled:opacity-50"
               title="Pay every eligible employee who hasn't been paid this month"
             >
               {bulkBusy ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-bolt mr-2"></i>Process all eligible</>}
             </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
                  <th className="px-8 py-5">Employee & Status</th>
                  <th className="px-8 py-5 text-right">Base Salary</th>
                  <th className="px-8 py-5 text-right">PF</th>
                  <th className="px-6 py-5 text-center">Bonus / Deduction</th>
                  <th className="px-8 py-5 text-right font-black">Net Payable</th>
                  <th className="px-8 py-5 text-right">Total PF Fund</th>
                  <th className="px-8 py-5 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {employees.map(emp => {
                  const info = getSalaryInfo(emp);
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/50 transition">
                      <td className="px-8 py-4">
                        <div className="flex items-center gap-3">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white shadow-sm ${info.isAnniversaryAlert ? 'bg-amber-500' : 'bg-primary-500'}`}>
                             {info.isAnniversaryAlert ? <i className="fas fa-gift"></i> : emp.name.charAt(0)}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                               <p className="text-sm font-bold text-slate-800">{emp.name}</p>
                               {info.isAnniversaryAlert && <span className="bg-amber-50 text-amber-600 text-[8px] font-black uppercase px-1.5 py-0.5 rounded-md border border-amber-200">Anniversary!</span>}
                               {info.alreadyPaidThisMonth && <span className="bg-emerald-50 text-emerald-600 text-[8px] font-black uppercase px-1.5 py-0.5 rounded-md border border-emerald-200">Paid</span>}
                            </div>
                            <p className="text-[10px] text-slate-400">{emp.joining_date || 'N/A'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-8 py-4 text-sm font-bold text-slate-600 text-right">{fmt(info.base)}</td>
                      <td className="px-8 py-4 text-sm font-bold text-rose-500 text-right">{info.pfDeduction > 0 ? `- ${fmt(info.pfDeduction)}` : (info.isProbation ? 'Probation' : 'New')}</td>
                      <td className="px-6 py-3">
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            placeholder="bonus"
                            value={getAdj(emp.id).bonus}
                            onChange={e => setRow(emp.id, { bonus: e.target.value })}
                            disabled={info.alreadyPaidThisMonth}
                            className="w-20 px-2 py-1.5 bg-emerald-50/40 border border-emerald-100 rounded text-xs text-emerald-700 font-bold focus:ring-1 focus:ring-emerald-400 outline-none"
                          />
                          <input
                            type="number"
                            placeholder="deduct"
                            value={getAdj(emp.id).deduction}
                            onChange={e => setRow(emp.id, { deduction: e.target.value })}
                            disabled={info.alreadyPaidThisMonth}
                            className="w-20 px-2 py-1.5 bg-rose-50/40 border border-rose-100 rounded text-xs text-rose-700 font-bold focus:ring-1 focus:ring-rose-400 outline-none"
                          />
                        </div>
                      </td>
                      <td className="px-8 py-4 text-sm font-black text-primary-600 text-right">
                        {fmt(info.net + (Number(getAdj(emp.id).bonus) || 0) - (Number(getAdj(emp.id).deduction) || 0))}
                      </td>
                      <td className="px-8 py-4 text-sm font-bold text-emerald-600 text-right">{fmt(info.totalPF)}</td>
                      <td className="px-8 py-4">
                        <div className="flex justify-center gap-2">
                          <button
                            onClick={() => handleProcessPayout(emp)}
                            disabled={processing === emp.id || info.alreadyPaidThisMonth}
                            className="px-3 py-1.5 bg-primary-50 text-primary-600 rounded-lg text-[10px] font-bold border border-primary-100 hover:bg-primary-600 hover:text-white transition disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            {processing === emp.id ? <i className="fas fa-spinner animate-spin"></i> : 'Process Payout'}
                          </button>
                          {info.isAnniversaryAlert && Number(settings.annual_increment_percent ?? 0) > 0 && (
                            <button onClick={() => handleApplyIncrement(emp)} className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-500 hover:text-white flex items-center justify-center transition shadow-sm border border-amber-100" title={`Apply ${settings.annual_increment_percent}% anniversary increment`}>
                              <i className="fas fa-gift text-[10px]"></i>
                            </button>
                          )}
                          <button onClick={() => setAdjustingEmp(emp)} className="w-8 h-8 rounded-lg bg-slate-50 text-slate-400 hover:bg-emerald-500 hover:text-white flex items-center justify-center transition shadow-sm border" title="Manual Increment"><i className="fas fa-plus text-[10px]"></i></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {employees.length === 0 && (
                  <tr><td colSpan={7} className="py-16 text-center text-slate-400 italic">No employees on file.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-[2.5rem] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-50 flex items-center justify-between">
            <h3 className="text-xl font-bold text-slate-800 poppins">Salary Disbursal History</h3>
            <button
              onClick={handleExport}
              className="px-4 py-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white border border-emerald-200 rounded-xl text-xs font-bold transition flex items-center gap-2"
            >
              <i className="fas fa-file-csv"></i> Export CSV
            </button>
          </div>
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-400">
              <tr>
                <th className="px-8 py-5">Date</th>
                <th className="px-8 py-5">Personnel</th>
                <th className="px-8 py-5 text-right">Amount</th>
                <th className="px-8 py-5 text-right">Month</th>
                <th className="px-8 py-5 text-center">Slip</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {enrichedHistory.map(h => (
                <tr key={h.id} className="hover:bg-slate-50 transition text-xs">
                  <td className="px-8 py-4 font-bold">{h.payment_date}</td>
                  <td className="px-8 py-4">{h.employee_name}</td>
                  <td className="px-8 py-4 text-right font-bold text-emerald-600">{fmt(Number(h.amount_paid))}</td>
                  <td className="px-8 py-4 text-right font-medium text-slate-400">{h.month_year}</td>
                  <td className="px-8 py-4 text-center">
                    <button
                      onClick={() => { setSlipFor(h); printSlip(h); }}
                      className="text-primary-600 hover:underline font-bold"
                    >
                      <i className="fas fa-print mr-1"></i> Print
                    </button>
                  </td>
                </tr>
              ))}
              {enrichedHistory.length === 0 && (
                <tr><td colSpan={5} className="py-16 text-center text-slate-400 italic">No payouts recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {adjustingEmp && (
        <Modal title={`Manual Increment: ${adjustingEmp.name}`} onClose={() => setAdjustingEmp(null)}>
           <form onSubmit={handleUpdateBase} className="space-y-6">
              <div className="space-y-2">
                 <label className="text-xs font-bold text-slate-400 uppercase tracking-widest">New Base Salary ({currency})</label>
                 <input
                  name="base"
                  type="number"
                  step="1000"
                  className="w-full px-5 py-4 bg-slate-50 border border-slate-100 rounded-2xl font-bold text-2xl text-primary-600"
                  defaultValue={adjustingEmp.base_salary}
                  required
                 />
              </div>
              <p className="text-[10px] text-amber-600 font-bold">This change will permanently update the baseline for future payouts.</p>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-4 bg-primary-600 text-white rounded-2xl font-bold shadow-lg shadow-primary-100 transition disabled:opacity-50"
              >
                {loading ? <i className="fas fa-spinner animate-spin"></i> : 'Apply Increment'}
              </button>
           </form>
        </Modal>
      )}
    </div>
  );
};

export default SalaryModule;

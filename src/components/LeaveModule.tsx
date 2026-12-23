import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { askRejectReason, confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { User, LeaveRequest, LeaveBalance, LookupOption, SystemSettings, Employee } from '../types.ts';
import { apiService } from '../api.ts';
import { can, getSession } from '../lib/permissions.ts';
import { formatDate, todayYmd, ymdLocal } from '../lib/dates.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import Modal from './Modal.tsx';
import { Field, SubmitButton, StatusBadge, inputCls, TableWrap, usePaged } from './ui.tsx';

interface LeaveModuleProps {
  currentUser: User;
  allUsers: User[];
  employees: Employee[];
  settings: SystemSettings;
}

type Decision = 'APPROVED' | 'REJECTED' | 'CANCELLED';

/**
 * Leave requests. All rules (working days, balances, overlap, who may decide)
 * live on the server; this screen only shows what the server returns.
 */
const LeaveModule: React.FC<LeaveModuleProps> = ({ currentUser, employees }) => {
  const canApprove = can('hr.leaves.approve');
  const isAdmin = getSession()?.permissions.includes('*') ?? false;
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [types, setTypes] = useState<LookupOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState<{ leave?: LeaveRequest } | null>(null);
  const [allocOpen, setAllocOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');

  const load = useCallback(async () => {
    try {
      const [l, b] = await Promise.all([
        apiService.getLeaveRequests(),
        apiService.getLeaveBalances(currentUser.id).catch(() => [])
      ]);
      setLeaves(l);
      setBalances(b);
    } catch (err: any) {
      toast.error(err.message || 'Could not load leave requests');
    } finally { setLoading(false); }
  }, [currentUser.id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { apiService.getLookups('LEAVE_TYPE').then(setTypes).catch(() => setTypes([])); }, []);

  const labelFor = (value: string) => types.find(t => t.value === value)?.label || value;
  const isOwn = (l: LeaveRequest) => l.user_id === currentUser.id || (!!currentUser.employee_id && l.employee_id === currentUser.employee_id);
  const mayDecide = (l: LeaveRequest) => canApprove && (!isOwn(l) || isAdmin);
  const visible = useMemo(() => leaves.filter(l => !statusFilter || l.status === statusFilter), [leaves, statusFilter]);
  const paged = usePaged(visible);

  const decide = async (leave: LeaveRequest, status: Decision) => {
    if (status === 'CANCELLED' && !await confirmDialog({ title: `Cancel the approved leave of ${leave.username}?`, body: 'The days go back to their balance.', confirmLabel: 'Cancel the leave', tone: 'danger' })) return;
    const note = status === 'REJECTED' ? await askRejectReason(leave.username) : '';
    if (note === null) return;
    setBusyId(leave.id);
    try {
      await apiService.decideLeave(leave.id, status, note);
      toast.success(`Leave ${status.toLowerCase()}`);
      await load();
    } catch (err: any) { toast.error(err.message || 'Could not update the request'); }
    finally { setBusyId(null); }
  };

  const [bulkDecide, bulkBusy] = useAsyncAction(async (status: 'APPROVED' | 'REJECTED') => {
    const targets = leaves.filter(l => selected.has(l.id) && l.status === 'PENDING');
    let ok = 0;
    const errors: string[] = [];
    for (const l of targets) {
      try { await apiService.decideLeave(l.id, status); ok++; }
      catch (err: any) { errors.push(`${l.username}: ${err.message}`); }
    }
    setSelected(new Set());
    await load();
    if (errors.length) toast.error(`${ok} ${status.toLowerCase()}, ${errors.length} failed. ${errors[0]}`, { duration: 8000 });
    else toast.success(`${ok} request(s) ${status.toLowerCase()}`);
  });

  const withdraw = async (leave: LeaveRequest) => {
    if (!await confirmDialog({ title: isOwn(leave) ? 'Withdraw this leave request?' : `Delete the leave request of ${leave.username}?`, tone: 'danger', confirmLabel: isOwn(leave) ? 'Withdraw' : 'Delete' })) return;
    try { await apiService.deleteLeaveRequest(leave.id); toast.success('Request removed'); await load(); }
    catch (err: any) { toast.error(err.message || 'Could not remove the request'); }
  };

  const toggle = (id: string) => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <div className="space-y-8 animate-fadeIn">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
        <div className="flex items-center gap-6">
          <div className="w-11 h-11 bg-emerald-50 rounded-2xl flex items-center justify-center text-emerald-700 text-lg border border-emerald-100"><i className="fas fa-calendar-alt"></i></div>
          <div>
            <p className="text-slate-600 text-sm">{canApprove ? 'Request time off and decide requests from your staff' : 'Request time off and follow your requests'}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {canApprove && (
            <button type="button" onClick={() => setAllocOpen(true)} className="px-4 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold text-sm hover:bg-slate-50 transition">
              <i className="fas fa-sliders-h mr-2"></i> Leave allowances
            </button>
          )}
          <button type="button" onClick={() => setForm({})} className="px-4 py-2.5 bg-primary-600 text-white rounded-xl font-bold text-sm hover:bg-primary-700 transition">Apply for leave</button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {balances.map(b => {
          const pct = b.total_days > 0 ? Math.round((b.used_days / b.total_days) * 100) : 0;
          return (
            <div key={b.leave_type} className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
              <p className="text-xs font-bold text-slate-500">{labelFor(b.leave_type)}</p>
              <div className="mt-2 flex items-end justify-between">
                <div>
                  <p className="text-2xl font-bold text-slate-800">{b.remaining_days ?? Math.max(0, b.total_days - b.used_days)}</p>
                  <p className="text-xs text-slate-500 font-bold">of {b.total_days} days left{b.pending_days ? ` · ${b.pending_days} pending` : ''}</p>
                </div>
                <span className={`text-xs font-bold px-2 py-0.5 rounded ${pct >= 80 ? 'bg-rose-50 text-rose-700' : pct >= 50 ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>{pct}% used</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold text-slate-800 poppins">Leave requests</h3>
          <select aria-label="Filter by status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-600">
            <option value="">All statuses</option>
            {['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        {canApprove && selected.size > 0 && (
          <div className="px-6 py-3 bg-primary-50/40 border-b border-primary-100 flex items-center justify-between">
            <p className="text-xs font-bold text-primary-700"><i className="fas fa-check-circle mr-2"></i>{selected.size} selected</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSelected(new Set())} className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-lg text-xs font-bold">Clear</button>
              <button type="button" onClick={() => bulkDecide('REJECTED')} disabled={bulkBusy} className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-xs font-bold disabled:opacity-50"><i className="fas fa-times mr-1"></i> Reject</button>
              <button type="button" onClick={() => bulkDecide('APPROVED')} disabled={bulkBusy} className="px-3 py-1.5 bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"><i className="fas fa-check mr-1"></i> Approve</button>
            </div>
          </div>
        )}
        <TableWrap>
          <table className="w-full text-left">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-xs font-bold">
                {canApprove && <th className="pl-6 pr-2 py-5 w-8"></th>}
                <th className="px-6 py-5">Employee</th><th className="px-6 py-5">Dates</th><th className="px-6 py-5">Days</th>
                <th className="px-6 py-5">Type</th><th className="px-6 py-5">Reason</th><th className="px-6 py-5">Status</th><th className="px-6 py-5 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {paged.rows.map(leave => {
                const pending = leave.status === 'PENDING';
                const decidable = pending && mayDecide(leave);
                const busy = busyId === leave.id;
                return (
                  <tr key={leave.id} className={`hover:bg-slate-50 transition ${selected.has(leave.id) ? 'bg-primary-50/30' : ''}`}>
                    {canApprove && (
                      <td className="pl-6 pr-2 py-4">
                        {decidable ? <input type="checkbox" aria-label={`Select request of ${leave.username}`} className="accent-primary-600" checked={selected.has(leave.id)} onChange={() => toggle(leave.id)} /> : <span className="inline-block w-4" />}
                      </td>
                    )}
                    <td className="px-6 py-4 text-xs font-bold text-slate-800">{leave.username}{isOwn(leave) && <span className="ml-2 text-xs text-primary-600 font-bold">You</span>}</td>
                    <td className="px-6 py-4 text-xs text-slate-600 whitespace-nowrap">{formatDate(leave.start_date)} → {formatDate(leave.end_date)}</td>
                    <td className="px-6 py-4 text-xs font-bold text-slate-700">{leave.days ?? '-'}</td>
                    <td className="px-6 py-4"><span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold whitespace-nowrap">{labelFor(leave.leave_type)}</span></td>
                    <td className="px-6 py-4 text-xs text-slate-500 max-w-xs truncate" title={leave.reason}>{leave.reason}</td>
                    <td className="px-6 py-4"><StatusBadge status={leave.status} />{leave.decision_note && <p className="text-xs text-slate-500 mt-1 max-w-48">{leave.decision_note}</p>}</td>
                    <td className="px-6 py-4">
                      <div className="flex justify-center gap-2">
                        {decidable && (
                          <>
                            <button type="button" disabled={busy} onClick={() => decide(leave, 'APPROVED')} title="Approve" aria-label="Approve" className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 flex items-center justify-center disabled:opacity-40"><i className="fas fa-check"></i></button>
                            <button type="button" disabled={busy} onClick={() => decide(leave, 'REJECTED')} title="Reject" aria-label="Reject" className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 flex items-center justify-center disabled:opacity-40"><i className="fas fa-times"></i></button>
                          </>
                        )}
                        {leave.status === 'APPROVED' && mayDecide(leave) && (
                          <button type="button" disabled={busy} onClick={() => decide(leave, 'CANCELLED')} title="Cancel approved leave" aria-label="Cancel approved leave" className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 flex items-center justify-center disabled:opacity-40"><i className="fas fa-ban text-xs"></i></button>
                        )}
                        {((pending && isOwn(leave)) || (canApprove && (pending || leave.status === 'APPROVED') && mayDecide(leave))) && (
                          <button type="button" onClick={() => setForm({ leave })} title="Edit" aria-label="Edit" className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 flex items-center justify-center"><i className="fas fa-edit text-xs"></i></button>
                        )}
                        {((pending && isOwn(leave)) || (canApprove && !isOwn(leave)) || isAdmin) && (
                          <button type="button" onClick={() => withdraw(leave)} title={isOwn(leave) ? 'Withdraw' : 'Delete'} aria-label={isOwn(leave) ? 'Withdraw' : 'Delete'} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-600 hover:text-white flex items-center justify-center transition"><i className="fas fa-trash-alt text-xs"></i></button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && visible.length === 0 && <tr><td colSpan={canApprove ? 8 : 7} className="py-16 text-center text-slate-500 font-bold text-xs">No leave requests</td></tr>}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </div>

      {form && (
        <LeaveFormModal
          leave={form.leave} types={types} balances={balances} canApprove={canApprove} currentUser={currentUser} employees={employees}
          onClose={() => setForm(null)} onSaved={async () => { setForm(null); await load(); }}
        />
      )}
      {allocOpen && <AllowanceModal employees={employees} types={types} onClose={() => { setAllocOpen(false); load(); }} />}
    </div>
  );
};

interface FormProps {
  leave?: LeaveRequest;
  types: LookupOption[];
  balances: LeaveBalance[];
  canApprove: boolean;
  currentUser: User;
  employees: Employee[];
  onClose: () => void;
  onSaved: () => void;
}

const LeaveFormModal: React.FC<FormProps> = ({ leave, types, balances, canApprove, currentUser, employees, onClose, onSaved }) => {
  const staff = useMemo(() => employees.filter(e => e.is_active !== false).sort((a, b) => a.name.localeCompare(b.name)), [employees]);
  const [f, setF] = useState({
    employee_id: '',                                   // '' = myself
    start_date: leave ? ymdLocal(leave.start_date) : '',
    end_date: leave ? ymdLocal(leave.end_date) : '',
    leave_type: leave?.leave_type || types[0]?.value || '',
    reason: leave?.reason || '',
    half_day: !!leave?.half_day
  });
  useEffect(() => { if (!f.leave_type && types[0]) setF(prev => ({ ...prev, leave_type: types[0].value })); }, [types, f.leave_type]);

  const forSelf = !leave && !f.employee_id;
  const bal = forSelf ? balances.find(b => b.leave_type === f.leave_type) : undefined;

  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const body = { start_date: f.start_date, end_date: f.end_date, leave_type: f.leave_type, reason: f.reason.trim(), half_day: f.half_day && f.start_date === f.end_date };
      const res = leave
        ? await apiService.updateLeave(leave.id, body)
        : await apiService.createLeave(f.employee_id ? { ...body, employee_id: f.employee_id } : body);
      toast.success(`${leave ? 'Request updated' : 'Request submitted'} — ${res.days === 0.5 ? 'half a day' : `${res.days} working day${res.days === 1 ? '' : 's'}`}`);
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save the request'); }
  });

  return (
    <Modal title={leave ? `Edit leave — ${leave.username}` : 'Apply for leave'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {!leave && canApprove && (
          <Field label="For" hint="Choose a staff member to record leave on their behalf">
            <select className={inputCls} value={f.employee_id} onChange={e => setF({ ...f, employee_id: e.target.value })}>
              <option value="">Myself ({currentUser.full_name})</option>
              {staff.filter(e => e.id !== currentUser.employee_id).map(e => <option key={e.id} value={e.id}>{e.name}{e.department ? ` · ${e.department}` : ''}</option>)}
            </select>
          </Field>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="First day"><input required type="date" className={inputCls} value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value, end_date: !f.end_date || f.end_date < e.target.value || f.end_date === f.start_date ? e.target.value : f.end_date })} /></Field>
          <Field label="Last day"><input required type="date" min={f.start_date || undefined} className={inputCls} value={f.end_date} onChange={e => setF({ ...f, end_date: e.target.value })} /></Field>
        </div>
        {!!f.start_date && f.start_date === f.end_date && (
          <label className="flex items-center gap-3 text-sm text-slate-700"><input type="checkbox" className="w-4 h-4 accent-primary-600" checked={f.half_day} onChange={e => setF({ ...f, half_day: e.target.checked })} /> Only half of the day</label>
        )}
        <Field label="Leave type" hint={bal ? `${bal.remaining_days ?? bal.total_days - bal.used_days} of ${bal.total_days} day(s) available` : 'Weekends and holidays are not counted'}>
          <select required className={inputCls} value={f.leave_type} onChange={e => setF({ ...f, leave_type: e.target.value })}>
            {!types.some(t => t.value === f.leave_type) && f.leave_type && <option value={f.leave_type}>{f.leave_type}</option>}
            {types.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        <Field label="Reason"><textarea required rows={3} maxLength={2000} className={inputCls} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></Field>
        <SubmitButton busy={busy} icon="fa-paper-plane">{leave ? 'Save changes' : 'Submit request'}</SubmitButton>
      </form>
    </Modal>
  );
};

/** Yearly allowance per person and leave type. Used days are never changed here. */
const AllowanceModal: React.FC<{ employees: Employee[]; types: LookupOption[]; onClose: () => void }> = ({ employees, types, onClose }) => {
  const staff = useMemo(() => employees.filter(e => e.is_active !== false).sort((a, b) => a.name.localeCompare(b.name)), [employees]);
  const [employeeId, setEmployeeId] = useState('');
  const [year, setYear] = useState(Number(todayYmd().slice(0, 4)));
  const [rows, setRows] = useState<LeaveBalance[]>([]);
  const [totals, setTotals] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!employeeId) { setRows([]); return; }
    let alive = true;
    setLoading(true);
    apiService.getLeaveBalances(employeeId, year, 'employee')
      .then(b => { if (alive) { setRows(b); setTotals(Object.fromEntries(b.map(x => [x.leave_type, String(x.total_days)]))); } })
      .catch(e => toast.error(e.message || 'Could not load allowances'))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [employeeId, year]);

  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const changed = rows.filter(r => Number(totals[r.leave_type]) !== Number(r.total_days));
    if (!changed.length) { toast('Nothing changed'); return; }
    try {
      for (const r of changed) {
        await apiService.allocateLeave({ employee_id: employeeId, leave_type: r.leave_type, year, total_days: Number(totals[r.leave_type]) || 0 });
      }
      toast.success('Allowances saved');
      setRows(await apiService.getLeaveBalances(employeeId, year, 'employee'));
    } catch (err: any) { toast.error(err.message || 'Could not save allowances'); }
  });

  const label = (v: string) => types.find(t => t.value === v)?.label || v;
  return (
    <Modal title="Leave allowances" onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <Field label="Staff member" className="md:col-span-2">
            <select required className={inputCls} value={employeeId} onChange={e => setEmployeeId(e.target.value)}>
              <option value="">— Choose —</option>
              {staff.map(e => <option key={e.id} value={e.id}>{e.name}{e.department ? ` · ${e.department}` : ''}</option>)}
            </select>
          </Field>
          <Field label="Year"><input type="number" min={2000} max={2100} className={inputCls} value={year} onChange={e => setYear(Number(e.target.value) || year)} /></Field>
        </div>
        {loading && <p className="text-xs text-slate-500"><i className="fas fa-spinner animate-spin mr-2"></i>Loading…</p>}
        {!loading && rows.length > 0 && (
          <div className="rounded-2xl border border-slate-100 overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead><tr className="bg-slate-50 text-slate-500 text-xs font-bold"><th className="px-4 py-3">Type</th><th className="px-4 py-3">Used</th><th className="px-4 py-3">Pending</th><th className="px-4 py-3 w-32">Allowance (days)</th></tr></thead>
              <tbody className="divide-y divide-slate-50">
                {rows.map(r => (
                  <tr key={r.leave_type}>
                    <td className="px-4 py-3 font-bold text-slate-700">{label(r.leave_type)}</td>
                    <td className="px-4 py-3">{r.used_days}</td>
                    <td className="px-4 py-3">{r.pending_days || 0}</td>
                    <td className="px-4 py-2"><input type="number" min={r.used_days} max={366} step={1} aria-label={`${label(r.leave_type)} allowance`} className={`${inputCls} py-2`} value={totals[r.leave_type] ?? ''} onChange={e => setTotals({ ...totals, [r.leave_type]: e.target.value })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <SubmitButton busy={busy} disabled={!employeeId || loading} icon="fa-check">Save allowances</SubmitButton>
      </form>
    </Modal>
  );
};

export default LeaveModule;

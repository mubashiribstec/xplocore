import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Employee, LeaveBalance, LeaveRequest, User } from '../types.ts';
import { apiService } from '../api.ts';
import { can, getSession, isAdmin } from '../lib/permissions.ts';
import { labelOf, lookupsOf, optionsOf } from '../lib/lists.ts';
import { daysBetween, formatDate, todayYmd, ymdLocal } from '../lib/dates.ts';
import { go, useOpened } from '../lib/route.ts';
import { settingsNow } from '../lib/settings.ts';
import { useLists } from '../lib/store.tsx';
import { matchesSearch, plural, statusText } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { askRejectReason, confirmDialog } from './Confirm.tsx';
import LeaveAllowances from './LeaveAllowances.tsx';
import LeaveCalendar from './LeaveCalendar.tsx';
import Modal from './Modal.tsx';
import { Button, Card, EmptyRow, Field, Menu, PageActions, SearchBox, StatusBadge, SubmitButton, TableWrap, Tabs, inputCls, usePaged, useSorted } from './ui.tsx';

type Decision = 'APPROVED' | 'REJECTED' | 'CANCELLED';
type View = 'requests' | 'calendar' | 'allowances';
const typeName = (v: string) => labelOf('LEAVE_TYPE', v);
export const dayText = (n: unknown) => (Number(n) === 0.5 ? 'half a day' : plural(Number(n) || 0, 'day'));
const span = (l: { start_date: string; end_date: string }) => (ymdLocal(l.start_date) === ymdLocal(l.end_date) ? formatDate(l.start_date) : `${formatDate(l.start_date)} to ${formatDate(l.end_date)}`);

/** What is left of one leave type, with a bar for the part that is used. */
export const LeaveBalances: React.FC<{ balances: LeaveBalance[] }> = ({ balances }) => (
  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
    {balances.map(b => {
      const all = Number(b.total_days) + Number(b.carried_days || 0), used = Number(b.used_days), waiting = Number(b.pending_days || 0);
      const part = (n: number) => `${all > 0 ? Math.min(100, (n / all) * 100) : 0}%`;
      return (
        <div key={b.leave_type} className="bg-white rounded-xl border border-slate-200 px-4 py-3">
          <p className="text-sm text-slate-600">{typeName(b.leave_type)}</p>
          <p className="mt-0.5"><b className="text-2xl font-semibold text-slate-900">{b.remaining_days ?? Math.max(0, all - used - waiting)}</b> <span className="text-sm text-slate-500">of {plural(all, 'day')} left</span></p>
          <div className="mt-2 h-1.5 rounded-full bg-slate-200 overflow-hidden flex gap-0.5" aria-hidden="true"><span className="bg-primary-600 rounded-full" style={{ width: part(used) }}></span><span className="bg-amber-500 rounded-full" style={{ width: part(waiting) }}></span></div>
          <p className="mt-1.5 text-xs text-slate-500">{used} used{waiting ? `, ${waiting} waiting` : ''}{b.carried_days ? `, ${b.carried_days} from last year` : ''}</p>
        </div>
      );
    })}
  </div>
);

/** Leave requests. The rules (working days, balances, overlaps, who decides) live on the server. */
const LeaveModule: React.FC<{ currentUser: User; sub?: string }> = ({ currentUser, sub = '' }) => {
  const { employees } = useLists('employees');
  const approver = can('hr.leaves.approve'), today = todayYmd(), s = settingsNow();
  const [leaves, setLeaves] = useState<LeaveRequest[] | null>(null);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState<{ leave?: LeaveRequest } | null>(null);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [whose, setWhose] = useState<'ALL' | 'MINE'>('ALL');
  const view: View = sub === 'calendar' ? 'calendar' : sub === 'allowances' && approver ? 'allowances' : 'requests';
  useOpened(sub, s => (s === 'new' ? setForm({}) : false));

  const load = useCallback(async () => {
    try {
      const [l, b] = await Promise.all([apiService.getLeaveRequests(), apiService.getLeaveBalances(currentUser.id).catch(() => [])]);
      setLeaves(l); setBalances(b);
    } catch (err: any) { toast.error(err.message || 'Could not load the leave requests'); }
  }, [currentUser.id]);
  useEffect(() => { load(); }, [load]);

  const mine = useCallback((l: LeaveRequest) => l.user_id === currentUser.id || (!!currentUser.employee_id && l.employee_id === currentUser.employee_id), [currentUser.id, currentUser.employee_id]);
  // With two approvals, whoever sees the whole company gives the last one.
  const last = isAdmin() || getSession()?.scope === 'ALL';
  const mayDecide = (l: LeaveRequest) => approver && (!mine(l) || isAdmin());
  const decidable = (l: LeaveRequest) => l.status === 'PENDING' && mayDecide(l) && (s.leave_approval !== 'TWO' || last || !l.first_approved_by);
  const mayGiveBack = (l: LeaveRequest) => l.status === 'APPROVED' && (mayDecide(l) || (mine(l) && s.leave_self_cancel !== false && ymdLocal(l.start_date) > today));

  const others = approver && (leaves || []).some(l => !mine(l));
  const list = useMemo(() => (leaves || []).filter(l => (!status || l.status === status) && (whose === 'ALL' || mine(l)) && matchesSearch(search, [l.username, typeName(l.leave_type), l.reason])), [leaves, status, whose, search, mine]);
  const { rows: ordered, th } = useSorted(list, (l, k) => (k === 'name' ? l.username : k === 'dates' ? ymdLocal(l.start_date) : k === 'days' ? l.days : k === 'type' ? typeName(l.leave_type) : statusText(l.status))), paged = usePaged(ordered);
  const waiting = (leaves || []).filter(decidable);

  const decide = async (l: LeaveRequest, to: Decision) => {
    if (to === 'CANCELLED' && !await confirmDialog({ title: mine(l) ? 'Cancel your leave?' : `Cancel the approved leave of ${l.username}?`, body: `${span(l)}. The days go back to the balance.`, confirmLabel: 'Cancel the leave', tone: 'danger' })) return;
    const note = to === 'REJECTED' ? await askRejectReason(l.username) : '';
    if (note === null) return;
    setBusyId(l.id);
    try {
      const r = await apiService.decideLeave(l.id, to, note);
      toast.success(r.first_approved ? 'First approval given. HR decides next.' : to === 'APPROVED' ? 'Leave approved' : to === 'REJECTED' ? 'Leave declined' : 'Leave cancelled');
      await load();
    } catch (err: any) { toast.error(err.message || 'Could not save the decision', { duration: 7000 }); }
    finally { setBusyId(null); }
  };
  const [approveAll, approving] = useAsyncAction(async () => {
    const targets = waiting.filter(l => selected.has(l.id)), errors: string[] = [];
    for (const l of targets) { try { await apiService.decideLeave(l.id, 'APPROVED'); } catch (err: any) { errors.push(`${l.username}: ${err.message}`); } }
    setSelected(new Set());
    await load();
    const ok = targets.length - errors.length;
    if (ok) toast.success(`${plural(ok, 'request')} approved`);
    if (errors.length) toast.error(errors.slice(0, 3).join('\n'), { duration: 9000 });
  });
  const remove = async (l: LeaveRequest) => {
    const own = mine(l) && l.status === 'PENDING';
    if (!await confirmDialog({ title: own ? 'Withdraw this request?' : `Delete the leave of ${l.username}?`, body: `${typeName(l.leave_type)}, ${span(l)}${l.status === 'APPROVED' ? '. The days go back to the balance.' : ''}`, tone: 'danger', confirmLabel: own ? 'Withdraw' : 'Delete' })) return;
    try { await apiService.deleteLeaveRequest(l.id); toast.success(own ? 'Request withdrawn' : 'Leave deleted'); await load(); }
    catch (err: any) { toast.error(err.message || 'Could not remove the request', { duration: 7000 }); }
  };
  const toggle = (id: string) => setSelected(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const exportCsv = () => apiService.exportCsv('leave_requests').catch(e => toast.error(e.message));

  const pageWaiting = paged.rows.filter(decidable), allOn = pageWaiting.length > 0 && pageWaiting.every(l => selected.has(l.id));
  const cols = approver ? 8 : 6;
  return (
    <div className="space-y-5">
      <PageActions>
        <Button icon="fa-plus" onClick={() => setForm({})}>Apply for leave</Button>
        <Menu label="More" items={[
          { label: 'Export as CSV', icon: 'fa-file-csv', onClick: exportCsv, hidden: !can('data.export') },
          { label: 'Leave types and days', icon: 'fa-list', onClick: () => go('lists', 'leave-types'), hidden: !can('system.lists') },
          { label: 'Leave rules', icon: 'fa-gear', onClick: () => go('settings', 'leave'), hidden: !can('system.settings') },
          { label: 'Leave calendar', icon: 'fa-calendar-days', onClick: () => go('leaves', 'calendar') }
        ]} />
      </PageActions>
      {balances.length > 0 && <LeaveBalances balances={balances} />}
      <Tabs<View> label="View" value={view} onChange={v => go('leaves', v === 'requests' ? '' : v)} options={[
        { value: 'requests', label: 'Requests', icon: 'fa-inbox', count: waiting.length }, { value: 'calendar', label: 'Calendar', icon: 'fa-calendar-days' }, ...(approver ? [{ value: 'allowances' as const, label: 'Days left', icon: 'fa-scale-balanced' }] : [])
      ]} />

      {view === 'calendar' ? <LeaveCalendar /> : view === 'allowances' ? <LeaveAllowances onChanged={load} /> : (
        <Card flush>
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
            {others && <SearchBox value={search} onChange={setSearch} label="Find a request" placeholder="Name, type or reason…" />}
            <select aria-label="Status" className={`${inputCls} !w-auto`} value={status} onChange={e => setStatus(e.target.value)}>
              <option value="">All statuses</option><option value="PENDING">Waiting</option><option value="APPROVED">Approved</option><option value="REJECTED">Declined</option><option value="CANCELLED">Cancelled</option>
            </select>
            {others && <select aria-label="Whose requests" className={`${inputCls} !w-auto`} value={whose} onChange={e => setWhose(e.target.value as 'ALL' | 'MINE')}><option value="ALL">Everyone</option><option value="MINE">Only mine</option></select>}
            {selected.size > 0 && <span className="flex items-center gap-2 sm:ml-auto"><Button size="sm" tone="success" icon="fa-check" busy={approving} onClick={() => approveAll()}>Approve {selected.size}</Button><Button size="sm" tone="secondary" onClick={() => setSelected(new Set())}>Clear</Button></span>}
          </div>
          <TableWrap label="Leave requests">
            <table className="data-table">
              <thead><tr>
                {approver && <th className="w-10">{pageWaiting.length > 1 && <input type="checkbox" aria-label="Select all that wait" className="w-4 h-4 accent-primary-600" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(pageWaiting.map(l => l.id)))} />}</th>}
                {approver && th('name', 'Name')}{th('dates', 'Dates')}{th('days', 'Days', 'num')}{th('type', 'Type')}<th>Reason</th>{th('status', 'Status')}<th><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody>
                {paged.rows.map(l => {
                  const open = decidable(l), own = mine(l);
                  return (
                    <tr key={l.id}>
                      {approver && <td>{open && <input type="checkbox" aria-label={`Select the request of ${l.username}`} className="w-4 h-4 accent-primary-600" checked={selected.has(l.id)} onChange={() => toggle(l.id)} />}</td>}
                      {approver && <td className="font-semibold text-slate-800">{l.username}{own && <span className="text-slate-500 font-normal"> (you)</span>}</td>}
                      <td className="whitespace-nowrap">{span(l)}</td><td className="num">{l.days ?? '—'}</td><td>{typeName(l.leave_type)}</td>
                      <td className="max-w-56 truncate" title={l.reason}>{l.reason}</td>
                      <td><StatusBadge status={l.status} />{l.status === 'PENDING' && l.first_approved_by && <span className="block text-xs text-slate-500 mt-1">First approval given</span>}{l.decision_note && <span className="block text-xs text-slate-500 mt-1 max-w-48">{l.decision_note}</span>}</td>
                      <td>
                        <div className="flex justify-end items-center gap-2">
                          {open && <Button size="sm" tone="success" disabled={busyId === l.id} onClick={() => decide(l, 'APPROVED')}>Approve</Button>}
                          {open && <Button size="sm" tone="secondary" disabled={busyId === l.id} onClick={() => decide(l, 'REJECTED')}>Decline</Button>}
                          <Menu label={`Actions for ${own ? 'your request' : l.username}, ${span(l)}`} items={[
                            { label: 'Edit', icon: 'fa-pen', onClick: () => setForm({ leave: l }), hidden: !((l.status === 'PENDING' && own) || ((l.status === 'PENDING' || l.status === 'APPROVED') && mayDecide(l))) },
                            { label: 'Cancel the leave', icon: 'fa-ban', onClick: () => decide(l, 'CANCELLED'), hidden: !mayGiveBack(l) },
                            { label: 'Ask again', icon: 'fa-rotate-right', onClick: () => setForm({ leave: { ...l, id: '' } }), hidden: !own || !['REJECTED', 'CANCELLED'].includes(l.status) },
                            { label: l.status === 'PENDING' && own ? 'Withdraw' : 'Delete', icon: 'fa-trash', tone: 'danger', onClick: () => remove(l), hidden: !((l.status === 'PENDING' && own) || mayDecide(l)) }
                          ]} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {leaves && !list.length && <EmptyRow span={cols} icon="fa-umbrella-beach" title={search || status || whose === 'MINE' ? 'Nothing found' : 'No leave requests yet'} />}
              </tbody>
            </table>
          </TableWrap>
          {paged.pager}
        </Card>
      )}

      {form && <LeaveForm leave={form.leave} balances={balances} currentUser={currentUser} employees={employees} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
    </div>
  );
};

const LeaveForm: React.FC<{ leave?: LeaveRequest; balances: LeaveBalance[]; currentUser: User; employees: Employee[]; onClose: () => void; onSaved: () => void }> = ({ leave, balances, currentUser, employees, onClose, onSaved }) => {
  const approver = can('hr.leaves.approve'), edit = !!leave?.id;
  const staff = useMemo(() => employees.filter(e => e.is_active !== false && e.id !== currentUser.employee_id).sort((a, b) => a.name.localeCompare(b.name)), [employees, currentUser.employee_id]);
  const [f, setF] = useState({
    employee_id: '', start_date: leave ? ymdLocal(leave.start_date) : '', end_date: leave ? ymdLocal(leave.end_date) : '',       // employee_id '' = myself
    leave_type: leave?.leave_type || optionsOf('LEAVE_TYPE')[0]?.[0] || '', reason: leave?.reason || '', half_day: !!leave?.half_day, approve: true
  });
  const [theirs, setTheirs] = useState<LeaveBalance[]>([]);
  const [cost, setCost] = useState<{ days?: number; next?: number; error?: string }>({});
  const person = edit ? leave!.employee_id || '' : f.employee_id, forMe = edit ? leave!.user_id === currentUser.id : !f.employee_id;
  const half = f.half_day && f.start_date === f.end_date;

  useEffect(() => {
    if (forMe || !person) { setTheirs([]); return; }
    let alive = true;
    apiService.getLeaveBalances(person, undefined, 'employee').then(b => { if (alive) setTheirs(b); }).catch(() => {});
    return () => { alive = false; };
  }, [person, forMe]);
  // Say how many days it takes, or why it is not possible, while the form is filled in.
  useEffect(() => {
    setCost({});
    if (!f.start_date || !f.end_date || !f.leave_type || f.end_date < f.start_date || daysBetween(f.start_date, f.end_date) > 366) return;
    let alive = true;
    const t = setTimeout(() => {
      apiService.getLeaveDays({ id: edit ? leave!.id : undefined, employee_id: f.employee_id || undefined, leave_type: f.leave_type, start_date: f.start_date, end_date: f.end_date, half_day: half || undefined })
        .then(r => { if (alive) setCost({ days: r.days, next: r.days_next_year }); }).catch(e => { if (alive) setCost({ error: e.message }); });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [f.start_date, f.end_date, f.leave_type, f.employee_id, half, edit, leave]);

  const bal = (forMe ? balances : theirs).find(b => b.leave_type === f.leave_type), thisYear = f.start_date.slice(0, 4) === String(bal?.year);
  const back = edit && leave!.leave_type === f.leave_type ? Number(leave!.days || 0) : 0;       // its own days are free again
  const left = bal ? (bal.remaining_days ?? 0) + back : null, tooMany = left !== null && thisYear && Number(cost.days || 0) - Number(cost.next || 0) > left;
  const notice = Number(lookupsOf('LEAVE_TYPE').find(o => o.value === f.leave_type)?.notice_days || 0);

  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { start_date: f.start_date, end_date: f.end_date, leave_type: f.leave_type, reason: f.reason.trim(), half_day: half };
    try {
      if (edit) { const r = await apiService.updateLeave(leave!.id, body); toast.success(`Saved: ${dayText(r.days)}`); }
      else {
        const r = await apiService.createLeave(f.employee_id ? { ...body, employee_id: f.employee_id, approve: f.approve } : body);
        toast.success(`${r.status === 'APPROVED' ? 'Leave recorded' : 'Request sent'}: ${dayText(r.days)}`);
      }
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save the request', { duration: 7000 }); }
  });

  return (
    <Modal title={edit ? `Leave of ${leave!.username}` : 'Apply for leave'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {!edit && approver && (
          <Field label="For">
            <select className={inputCls} value={f.employee_id} onChange={e => setF({ ...f, employee_id: e.target.value })}>
              <option value="">Myself ({currentUser.full_name})</option>
              {staff.map(e => <option key={e.id} value={e.id}>{e.name}{e.department ? `, ${e.department}` : ''}</option>)}
            </select>
          </Field>
        )}
        <Field label="Leave type" hint={[bal && `${plural(left ?? 0, 'day')} left in ${bal.year}`, notice && forMe ? `ask at least ${plural(notice, 'day')} ahead` : ''].filter(Boolean).join(', ') || undefined}>
          <select required className={inputCls} value={f.leave_type} onChange={e => setF({ ...f, leave_type: e.target.value })}>{optionsOf('LEAVE_TYPE', leave?.leave_type).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="First day"><input required type="date" className={inputCls} value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value, end_date: !f.end_date || f.end_date < e.target.value || f.end_date === f.start_date ? e.target.value : f.end_date })} /></Field>
          <Field label="Last day"><input required type="date" min={f.start_date || undefined} className={inputCls} value={f.end_date} onChange={e => setF({ ...f, end_date: e.target.value })} /></Field>
        </div>
        {!!f.start_date && f.start_date === f.end_date && <label className="flex items-center gap-3 text-sm text-slate-700"><input type="checkbox" className="w-4 h-4 accent-primary-600" checked={f.half_day} onChange={e => setF({ ...f, half_day: e.target.checked })} /> Only half of the day</label>}
        <p aria-live="polite" className={`text-sm min-h-5 ${cost.error || tooMany ? 'text-rose-700 font-medium' : 'text-slate-600'}`}>
          {cost.error || (cost.days !== undefined && (tooMany ? `This takes ${dayText(cost.days)}, but only ${plural(left ?? 0, 'day')} ${left === 1 ? 'is' : 'are'} left.` : `This takes ${dayText(cost.days)}${nextYearText(cost.next)}. ${settingsNow().leave_counting === 'CALENDAR' ? 'Every day counts.' : 'Days off and holidays are not counted.'}`))}
        </p>
        <Field label="Reason"><textarea required rows={3} maxLength={2000} className={inputCls} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></Field>
        {!edit && f.employee_id && <label className="flex items-center gap-3 text-sm text-slate-700"><input type="checkbox" className="w-4 h-4 accent-primary-600" checked={f.approve} onChange={e => setF({ ...f, approve: e.target.checked })} /> Approve right away</label>}
        <SubmitButton busy={busy} icon="fa-paper-plane">{edit ? 'Save changes' : f.employee_id && f.approve ? 'Record leave' : 'Submit request'}</SubmitButton>
      </form>
    </Modal>
  );
};
const nextYearText = (next?: number) => (next ? `, ${next} of them next year` : '');

export default LeaveModule;

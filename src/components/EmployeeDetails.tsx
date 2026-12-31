import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Employee, InventoryItem, LeaveBalance, LeaveRequest, Letter, LetterTemplate, Loan, SalaryOverview, User } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, monthLabel, parseDate, todayYmd, toYmd, ymdLocal } from '../lib/dates.ts';
import { customFieldsOf, labelOf, optionsOf } from '../lib/lists.ts';
import { printLetter } from '../lib/papers.ts';
import { can, feature, getSession, isAdmin } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { confirmDialog, promptDialog } from './Confirm.tsx';
import EmployeeDocumentsPanel from './EmployeeDocumentsPanel.tsx';
import { LeaveBalances } from './LeaveModule.tsx';
import { loanName } from './Loans.tsx';
import Modal from './Modal.tsx';
import { SalaryForm } from './SalaryForm.tsx';
import { Avatar, Button, Facts, Field, Menu, Notice, StatusBadge, SubmitButton, Tabs, inputCls, money } from './ui.tsx';

type Tab = 'about' | 'assets' | 'documents' | 'leave' | 'pay';

/** Whole years and months between two dates, in words. */
const tenureText = (from?: string | null, to?: string | null) => {
  const start = parseDate(from), left = parseDate(to), end = left && left < new Date() ? left : new Date();
  if (!start) return 'Not known';
  let months = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
  if (end.getDate() < start.getDate()) months--;            // the last month is not complete yet
  if (months < 1) return 'Less than a month';
  const y = Math.floor(months / 12), m = months % 12;
  return [y && plural(y, 'year'), m && plural(m, 'month')].filter(Boolean).join(', ');
};

const EmployeeDetails: React.FC<{ employee: Employee; linkedUser?: User; allUsers: User[]; onEdit?: () => void; onChanged: () => void }> = ({ employee: e, linkedUser, allUsers, onEdit, onChanged }) => {
  const me = getSession()?.user, own = e.user_id === me?.id || e.id === me?.employee_id, manage = can('hr.employees.manage');
  const [tab, setTab] = useState<Tab>('about');
  const [assets, setAssets] = useState<InventoryItem[] | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [templates, setTemplates] = useState<LetterTemplate[]>([]);
  const [letter, setLetter] = useState<Letter | null>(null);
  const [leavingForm, setLeavingForm] = useState(false);
  const seePay = can('hr.salaries.view') && feature('payroll'), seeLoans = can('hr.loans') && feature('loans');
  const loadLoans = useCallback(() => { if (seeLoans) apiService.get<Loan>('loans', { employee_id: e.id }).then(setLoans).catch(() => {}); }, [e.id, seeLoans]);
  useEffect(() => {
    if (feature('assets')) apiService.getStaffAssets(e.id).then(setAssets).catch(() => setAssets(null));
    loadLoans();
    if (can('hr.letters')) apiService.getLetterTemplates().then(l => setTemplates(l.filter(t => t.active !== false))).catch(() => {});
  }, [e.id, loadLoans]);
  const nameOf = (id?: string | null) => allUsers.find(u => u.id === id)?.full_name || '';
  const leaves = toYmd(e.leaving_date), left = e.is_active === false, owed = loans.filter(l => l.status === 'ACTIVE').reduce((s, l) => s + Number(l.balance), 0);

  const facts = useMemo<[string, React.ReactNode][]>(() => {
    const show = (f: { id: string; type: string }) => { const v = e.custom?.[f.id]; return f.type === 'DATE' ? formatDate(v) : f.type === 'YESNO' ? (v ? 'Yes' : 'No') : v; };
    return [
      ['Department', e.department], ['Job title', e.role],
      ['Phone', e.phone && <a className="text-primary-700 hover:underline" href={`tel:${e.phone}`}>{e.phone}</a>], ['E-mail', e.email && <a className="text-primary-700 hover:underline" href={`mailto:${e.email}`}>{e.email}</a>],
      ['Joined', formatDate(e.joining_date)], ['Time with us', tenureText(e.joining_date, e.leaving_date)],
      ['Team lead', nameOf(linkedUser?.team_lead_id || e.team_lead_id)], ['Manager', nameOf(linkedUser?.manager_id || e.manager_id)],
      ['Staff number', e.id], ['Login', linkedUser ? linkedUser.username : 'None'],
      ...customFieldsOf('employees').filter(f => e.custom && f.id in e.custom).map(f => [f.label, show(f)] as [string, React.ReactNode]),
      // Only sent when the viewer may see them.
      ...(([['Date of birth', e.date_of_birth && formatDate(e.date_of_birth)], ['National ID', e.national_id], ['Bank account', e.bank_account], ['Emergency contact', e.emergency_contact], ['Home address', e.address]] as [string, string | null | undefined][]).filter(([, v]) => v))
    ];
  }, [e, linkedUser]); // eslint-disable-line react-hooks/exhaustive-deps -- names come from the same directory

  const openLetter = async (t: LetterTemplate) => { try { setLetter(await apiService.getLetter(e.id, t.id)); } catch (err: any) { toast.error(err.message || 'Could not open the letter', { duration: 7000 }); } };
  const write = async () => {
    const text = await promptDialog({ title: `Message to ${e.name}`, confirmLabel: 'Send', input: { label: 'Message', long: true } });
    if (text === null) return;
    try { await apiService.sendMessage(linkedUser!.id, text); toast.success(`Sent to ${e.name}`); } catch (err: any) { toast.error(err.message || 'Could not send the message', { duration: 7000 }); }
  };
  const mayWrite = !own && !!linkedUser && linkedUser.is_active !== false && can(['hr.leaves.approve', 'hr.attendance.manage', 'hr.employees.manage', 'hr.announce']);
  const stay = async () => {
    if (!await confirmDialog({ title: `${e.name} stays?`, body: 'The last working day is removed. If the login was switched off, switch it on again under Accounts.', confirmLabel: 'Stays' })) return;
    try { await apiService.update('employees', e.id, { leaving_date: null, leaving_reason: null, is_active: true }); toast.success('Saved'); onChanged(); } catch (err: any) { toast.error(err.message, { duration: 7000 }); }
  };
  const tabs = [
    { value: 'about' as const, label: 'About' }, ...(assets ? [{ value: 'assets' as const, label: `Assets (${assets.length})` }] : []), ...(can('hr.documents') || own ? [{ value: 'documents' as const, label: 'Documents' }] : []),
    ...(feature('leave') && (can('hr.leaves.approve') || own) ? [{ value: 'leave' as const, label: 'Leave' }] : []), ...(seePay ? [{ value: 'pay' as const, label: 'Pay' }] : [])
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={e.name} size="lg" />
        <div className="flex-1 min-w-44"><p className="text-xl font-bold text-slate-800 poppins">{e.name}</p><p className="text-sm text-slate-600">{[e.role, e.department].filter(Boolean).join(', ') || e.id}</p><p className="mt-1.5"><StatusBadge status={left ? 'INACTIVE' : 'ACTIVE'} /></p></div>
        <div className="flex items-center gap-2">
          {onEdit && <Button size="sm" tone="secondary" icon="fa-pen" onClick={onEdit}>Edit</Button>}
          <Menu label="More" items={[
            { label: 'Send a message', icon: 'fa-paper-plane', onClick: write, hidden: !mayWrite },
            ...templates.map((t, i) => ({ label: t.name, icon: 'fa-envelope-open-text', onClick: () => openLetter(t), divider: i === 0 && mayWrite })),
            { label: 'Edit the letters', icon: 'fa-gear', onClick: () => go('lists', 'letters'), hidden: !can('system.lists') },
            { label: 'Leaves the company', icon: 'fa-door-open', divider: true, onClick: () => setLeavingForm(true), hidden: !manage || left || !!leaves },
            { label: 'Stays after all', icon: 'fa-rotate-left', divider: true, onClick: stay, hidden: !manage || !(left || leaves) }
          ]} />
        </div>
      </div>

      {(leaves || left) && (
        <Notice tone={left ? 'info' : 'warning'}>
          <p className="font-semibold">{left ? 'Has left' : 'Leaves'}{leaves ? ` on ${formatDate(leaves)}` : ''}{e.leaving_reason ? ` (${labelOf('LEAVING_REASON', e.leaving_reason)})` : ''}</p>
          <ul className="mt-1 space-y-0.5">
            {assets && <li>{assets.length ? <>Collect these assets: <b>{assets.map(a => a.name).join(', ')}</b></> : 'No assets to collect'}</li>}
            {owed > 0 && <li>{money(owed)} of advances and loans {left ? 'is still open' : 'is taken from the last salary'}</li>}
            {linkedUser && <li>{linkedUser.is_active === false ? 'The login is switched off' : `The login stops working after ${leaves ? formatDate(leaves) : 'that day'}`}</li>}
          </ul>
        </Notice>
      )}

      {tabs.length > 1 && <Tabs<Tab> label="Details" value={tab} onChange={setTab} options={tabs} />}
      <div className="min-h-80 space-y-5">
      {tab === 'about' && <Facts rows={facts} />}
      {tab === 'assets' && assets && (assets.length ? (
        <ul className="divide-y divide-slate-100 border-y border-slate-100">
          {assets.map(a => (
            <li key={a.id} className="py-3 flex items-center justify-between gap-3">
              <div><p className="text-sm font-semibold text-slate-800">{a.name}</p><p className="text-xs text-slate-500">{a.id}{a.serial ? ` · ${a.serial}` : ''}{a.assignmentDate ? ` · since ${formatDate(a.assignmentDate)}` : ''}</p></div>
              <span className="flex items-center gap-2"><StatusBadge status={a.status} />{can('inv.view') && <Button size="sm" tone="secondary" onClick={() => go('items', a.id)}>Open</Button>}</span>
            </li>
          ))}
        </ul>
      ) : <p className="py-6 text-sm text-slate-500 text-center">Nothing is assigned to {e.name}.</p>)}
      {tab === 'documents' && <EmployeeDocumentsPanel employeeId={e.id} />}
      {tab === 'leave' && <LeaveTab employeeId={e.id} />}
      {tab === 'pay' && <PayTab employee={e} loans={loans} mayEdit={can('hr.salaries.edit') && (!own || isAdmin())} onChanged={onChanged} />}
      </div>

      {letter && <LetterDialog letter={letter} onClose={() => setLetter(null)} />}
      {leavingForm && <LeavingDialog employee={e} onClose={() => setLeavingForm(false)} onSaved={() => { setLeavingForm(false); onChanged(); }} />}
    </div>
  );
};

const LeaveTab: React.FC<{ employeeId: string }> = ({ employeeId }) => {
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null), [list, setList] = useState<LeaveRequest[]>([]);
  useEffect(() => {
    apiService.getLeaveBalances(employeeId, undefined, 'employee').then(setBalances).catch(e => { setBalances([]); toast.error(e.message); });
    apiService.get<LeaveRequest>('leave_requests', { employee_id: employeeId }).then(l => setList(l.slice(0, 8))).catch(() => {});
  }, [employeeId]);
  if (!balances) return <p className="py-8 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-xl" aria-label="Loading"></i></p>;
  return (
    <div className="space-y-5">
      <LeaveBalances balances={balances} />
      {list.length ? <ul className="divide-y divide-slate-100 border-y border-slate-100">{list.map(l => <li key={l.id} className="py-2.5 flex items-center justify-between gap-3 text-sm"><span><b className="font-semibold text-slate-800">{labelOf('LEAVE_TYPE', l.leave_type)}</b> <span className="text-slate-600">{formatDate(l.start_date)}{ymdLocal(l.start_date) !== ymdLocal(l.end_date) && ` to ${formatDate(l.end_date)}`}, {plural(l.days ?? 0, 'day')}</span></span><StatusBadge status={l.status} /></li>)}</ul> : <p className="text-sm text-slate-500 text-center py-3">No leave requests yet.</p>}
    </div>
  );
};

const PayTab: React.FC<{ employee: Employee; loans: Loan[]; mayEdit: boolean; onChanged: () => void }> = ({ employee, loans, mayEdit, onChanged }) => {
  const [data, setData] = useState<SalaryOverview | null>(null), [edit, setEdit] = useState(false);
  const load = useCallback(() => { apiService.getSalary(employee.id).then(setData).catch(e => toast.error(e.message)); }, [employee.id]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <p className="py-8 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-xl" aria-label="Loading"></i></p>;
  const parts = data.parts.filter(p => p.applies), open = loans.filter(l => ['ACTIVE', 'PENDING'].includes(l.status));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p><span className="block text-xs text-slate-500">Monthly salary</span><b className="text-2xl font-semibold text-slate-900">{data.base_salary ? money(data.base_salary) : 'Not set'}</b>{data.last_increment_date && <span className="block text-xs text-slate-500">Last yearly raise on {formatDate(data.last_increment_date)}</span>}</p>
        {mayEdit && <Button size="sm" icon="fa-pen" onClick={() => setEdit(true)}>Change</Button>}
      </div>
      {parts.length > 0 && <Facts rows={parts.map(p => [`${p.label} (${p.kind === 'EARNING' ? 'added' : 'taken off'})`, p.method === 'PERCENT' ? `${p.amount} %` : money(p.amount)])} />}
      {data.rates.length > 1 && <Facts rows={data.rates.map(r => [r.from_month ? `From ${monthLabel(r.from_month)}` : 'At the start', `${money(r.base_salary)}${r.reason ? `\n${r.reason}` : ''}`])} />}
      {open.length > 0 && <Facts rows={open.map(l => [`${loanName(l)} of ${money(l.amount)}`, l.status === 'PENDING' ? 'Waiting for a decision' : `${money(l.balance)} still open`])} />}
      {edit && <SalaryForm employeeId={employee.id} name={employee.name} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); load(); onChanged(); }} />}
    </div>
  );
};

/** The finished letter; small changes can be made before it is printed. */
const LetterDialog: React.FC<{ letter: Letter; onClose: () => void }> = ({ letter, onClose }) => {
  const [body, setBody] = useState(letter.body);
  const print = async () => { if (!await printLetter({ ...letter, body })) toast.error('Allow pop-ups to print'); };
  return (
    <Modal title={letter.title} onClose={onClose}>
      <div className="space-y-5">
        {letter.missing.length > 0 && <Notice tone="warning">Not filled in, because it is missing in the staff record: {letter.missing.join(', ')}.</Notice>}
        <Field label="Text" hint="Changes here count for this print only"><textarea rows={14} className={`${inputCls} leading-relaxed`} value={body} onChange={x => setBody(x.target.value)} /></Field>
        <div className="flex justify-end gap-3"><Button tone="secondary" onClick={onClose}>Close</Button><Button icon="fa-print" onClick={print}>Print</Button></div>
      </div>
    </Modal>
  );
};

const LeavingDialog: React.FC<{ employee: Employee; onClose: () => void; onSaved: () => void }> = ({ employee, onClose, onSaved }) => {
  const [date, setDate] = useState(todayYmd()), [reason, setReason] = useState('');
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try { await apiService.update('employees', employee.id, { leaving_date: date, leaving_reason: reason || null }); toast.success('Saved'); onSaved(); }
    catch (err: any) { toast.error(err.message || 'Could not save', { duration: 7000 }); }
  });
  return (
    <Modal size="sm" title={`${employee.name} leaves`} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <Field label="Last working day" hint="The last salary covers the days up to this date. The login stops working after it."><input required type="date" min={toYmd(employee.joining_date) || undefined} className={inputCls} value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Reason"><select className={inputCls} value={reason} onChange={e => setReason(e.target.value)}><option value="">Not given</option>{optionsOf('LEAVING_REASON').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <SubmitButton busy={busy} icon="fa-check">Save</SubmitButton>
      </form>
    </Modal>
  );
};
export default EmployeeDetails;

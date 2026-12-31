import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Loan, LoanPayment, PersonRef } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, monthKey, monthLabel, now } from '../lib/dates.ts';
import { feature, getSession } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { matchesSearch, plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { confirmDialog, promptDialog } from './Confirm.tsx';
import Modal from './Modal.tsx';
import { Button, Card, EmptyRow, EmptyState, Field, Menu, MonthPicker, Notice, PageActions, SearchBox, StatusBadge, SubmitButton, TableWrap, Tabs, inputCls, money, usePaged, useSorted } from './ui.tsx';

export const loanName = (l: Pick<Loan, 'kind'>) => (l.kind === 'LOAN' ? 'Loan' : 'Advance');
const nextMonth = () => { const d = now(); return monthKey(new Date(d.getFullYear(), d.getMonth() + 1, 1)); };
/** "in 5 parts, the last one in May 2027" */
const plan = (amount: number, part: number, start: string): string => {
  if (!(amount > 0)) return '';
  const n = part > 0 && part < amount ? Math.ceil(amount / part) : 1, [y, m] = start.split('-').map(Number);
  return n === 1 ? `Taken from the pay of ${monthLabel(start)} in one go` : `Taken from the pay in ${n} parts, the last one in ${monthLabel(monthKey(new Date(y, m - 2 + n, 1)))}`;
};
/** May the signed-in person ask for an advance themselves? */
export const mayAskLoan = () => feature('loans') && settingsNow().loan_requests !== false && !!getSession()?.user.employee_id;

const number = (v: string) => (v === '' ? undefined : Number(v));
interface TermsProps { amount: string; part: string; start: string; onChange: (v: { amount?: string; part?: string; start?: string }) => void; fixed?: boolean }
const Terms: React.FC<TermsProps> = ({ amount, part, start, onChange, fixed }) => (
  <>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
      {!fixed && <Field label="Amount"><input required type="number" min={0.01} step="0.01" className={inputCls} value={amount} onChange={e => onChange({ amount: e.target.value })} /></Field>}
      <Field label="Taken from each salary" hint="Empty = everything at once"><input type="number" min={0.01} step="0.01" max={amount || undefined} className={inputCls} value={part} onChange={e => onChange({ part: e.target.value })} /></Field>
      <div className="space-y-1.5"><span className="text-sm font-semibold text-slate-700">First time</span><MonthPicker label="First month" value={start} ahead={3} onChange={v => onChange({ start: v })} /></div>
    </div>
    {Number(amount) > 0 && <Notice>{plan(Number(amount), Number(part), start)}</Notice>}
  </>
);

/** Ask for an advance, or record one for somebody (`staff` given). */
export const LoanForm: React.FC<{ staff?: PersonRef[]; onClose: () => void; onSaved: () => void }> = ({ staff, onClose, onSaved }) => {
  const [f, setF] = useState({ employee_id: '', kind: 'ADVANCE', amount: '', part: '', start: nextMonth(), reason: '' });
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await apiService.createLoan({ ...(staff ? { employee_id: f.employee_id } : {}), kind: f.kind, amount: Number(f.amount), instalment: number(f.part) ?? null, start_month: f.start, reason: f.reason.trim() });
      toast.success(r.status === 'PENDING' ? 'Request sent' : 'Recorded');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save', { duration: 7000 }); }
  });
  return (
    <Modal title={staff ? 'New advance or loan' : 'Ask for an advance or loan'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {staff && (
          <Field label="For"><select required className={inputCls} value={f.employee_id} onChange={e => setF({ ...f, employee_id: e.target.value })}><option value="">Choose a person…</option>{staff.map(p => <option key={p.id} value={p.id}>{p.name}{p.department ? `, ${p.department}` : ''}</option>)}</select></Field>
        )}
        <Field label="Kind" hint={f.kind === 'ADVANCE' ? 'Part of the coming salary, paid earlier' : 'A larger amount, paid back over several months'}>
          <select className={inputCls} value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="ADVANCE">Advance on the salary</option><option value="LOAN">Loan</option></select>
        </Field>
        <Terms amount={f.amount} part={f.part} start={f.start} onChange={v => setF({ ...f, ...v })} />
        <Field label={staff ? 'Reason or note' : 'Reason'}><textarea rows={2} required={!staff} maxLength={1000} className={inputCls} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></Field>
        <SubmitButton busy={busy} icon={staff ? 'fa-check' : 'fa-paper-plane'}>{staff ? 'Save' : 'Send request'}</SubmitButton>
      </form>
    </Modal>
  );
};

/** Approve a request (amount and repayment can be changed), or change the repayment of a running loan. */
const DecisionForm: React.FC<{ loan: Loan; onClose: () => void; onSaved: () => void }> = ({ loan, onClose, onSaved }) => {
  const pending = loan.status === 'PENDING';
  const [f, setF] = useState({ amount: String(loan.amount), part: Number(loan.instalment) < Number(loan.amount) ? String(loan.instalment) : '', start: loan.start_month < monthKey() ? monthKey() : loan.start_month, note: '' });
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const terms = { instalment: number(f.part) ?? Number(f.amount), start_month: f.start };
    try {
      if (pending) await apiService.decideLoan(loan.id, 'APPROVED', { ...terms, amount: Number(f.amount), note: f.note.trim() || undefined });
      else await apiService.changeLoan(loan.id, terms);
      toast.success(pending ? `${loanName(loan)} approved` : 'Saved');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save', { duration: 7000 }); }
  });
  return (
    <Modal title={pending ? `${loanName(loan)} for ${loan.employee_name}` : `Repayment of ${loan.employee_name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {pending && loan.reason && <p className="text-sm text-slate-600">“{loan.reason}”</p>}
        <Terms amount={pending ? f.amount : String(loan.balance)} part={f.part} start={f.start} fixed={!pending} onChange={v => setF({ ...f, ...v })} />
        {pending && <Field label="Note to the person"><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>}
        <SubmitButton busy={busy} icon="fa-check">{pending ? 'Approve, the money is handed out' : 'Save'}</SubmitButton>
      </form>
    </Modal>
  );
};

const Payments: React.FC<{ rows: LoanPayment[] }> = ({ rows }) => (
  <ul className="divide-y divide-slate-100 text-sm">
    {rows.map((p, i) => <li key={p.id || i} className="py-2 flex justify-between gap-4"><span className="text-slate-600">{formatDate(p.paid_at)} · {p.method === 'PAYROLL' ? `from the pay of ${p.month ? monthLabel(p.month) : 'the month'}` : 'paid back directly'}{p.note ? ` · ${p.note}` : ''}{p.recorded_by_name ? ` · ${p.recorded_by_name}` : ''}</span><b className="text-slate-800 whitespace-nowrap">{money(p.amount)}</b></li>)}
    {!rows.length && <li className="py-2 text-slate-500">Nothing paid back yet.</li>}
  </ul>
);

/** Own advances and loans, with what is still open. */
export const MyLoans: React.FC = () => {
  const [rows, setRows] = useState<Loan[] | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useCallback(() => apiService.getMyLoans().then(setRows).catch(e => { setRows([]); toast.error(e.message); }), []);
  useEffect(() => { load(); }, [load]);
  const withdraw = async (l: Loan) => {
    if (!await confirmDialog({ title: 'Withdraw this request?', confirmLabel: 'Withdraw', tone: 'danger' })) return;
    try { await apiService.deleteLoan(l.id); await load(); } catch (e: any) { toast.error(e.message); }
  };
  const waiting = rows?.some(l => l.status === 'PENDING');
  return (
    <Card title="Advances and loans" icon="fa-hand-holding-dollar" actions={mayAskLoan() && !waiting && <Button size="sm" tone="secondary" onClick={() => setAsking(true)}>Ask for an advance</Button>}>
      {rows && !rows.length && <p className="text-sm text-slate-500">You have no advances or loans.</p>}
      <ul className="divide-y divide-slate-100">
        {rows?.map(l => (
          <li key={l.id} className="py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="font-semibold text-slate-800">{loanName(l)} of {money(l.amount)}</p><p className="text-sm text-slate-500">{formatDate(l.created_at)}{l.status === 'ACTIVE' ? ` · ${money(l.balance)} still open, ${money(Math.min(l.instalment, l.balance))} from each salary` : ''}{l.decision_note ? ` · ${l.decision_note}` : ''}</p></div>
              <div className="flex items-center gap-2"><StatusBadge status={l.status} />{l.status === 'PENDING' && <Button size="sm" tone="secondary" onClick={() => withdraw(l)}>Withdraw</Button>}</div>
            </div>
            {!!l.payments?.length && <details className="mt-2"><summary className="text-sm text-primary-700 cursor-pointer">{plural(l.payments.length, 'repayment')}</summary><Payments rows={l.payments} /></details>}
          </li>
        ))}
      </ul>
      {asking && <LoanForm onClose={() => setAsking(false)} onSaved={() => { setAsking(false); load(); }} />}
    </Card>
  );
};

type View = 'open' | 'waiting' | 'finished';
/** Advances and loans of all staff. */
export const LoansPanel: React.FC<{ onCount?: (waiting: number) => void }> = ({ onCount }) => {
  const [rows, setRows] = useState<Loan[] | null>(null);
  const [people, setPeople] = useState<PersonRef[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Loan | null>(null);
  const [history, setHistory] = useState<{ loan: Loan; rows: LoanPayment[] } | null>(null);
  const load = useCallback(async () => {
    try { const l = await apiService.getLoans(); setRows(l); onCount?.(l.filter(x => x.status === 'PENDING').length); }
    catch (e: any) { setRows([]); toast.error(e.message); }
  }, [onCount]);
  useEffect(() => { load(); apiService.get<PersonRef>('people').then(setPeople).catch(() => {}); }, [load]);

  const waiting = rows?.filter(l => l.status === 'PENDING').length || 0;
  const shown = view ?? (waiting ? 'waiting' : 'open');
  const list = useMemo(() => (rows || []).filter(l => (shown === 'waiting' ? l.status === 'PENDING' : shown === 'open' ? l.status === 'ACTIVE' : !['PENDING', 'ACTIVE'].includes(l.status)) && matchesSearch(search, [l.employee_name, l.id, l.reason])), [rows, shown, search]);
  const { rows: ordered, th } = useSorted(list, (l, k) => (k === 'name' ? l.employee_name : k === 'kind' ? loanName(l) : k === 'date' ? String(l.created_at) : k === 'amount' ? Number(l.amount) : k === 'open' ? Number(l.balance) : l.status)), paged = usePaged(ordered);
  const total = list.reduce((s, l) => s + Number(l.balance || 0), 0);

  const act = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); await load(); } catch (e: any) { toast.error(e.message || 'That did not work', { duration: 7000 }); } };
  const decline = async (l: Loan) => {
    const note = await promptDialog({ title: `Decline the request of ${l.employee_name}?`, tone: 'danger', confirmLabel: 'Decline', input: { label: 'Reason (the person sees this)', optional: true } });
    if (note !== null) act(() => apiService.decideLoan(l.id, 'REJECTED', { note: note || undefined }), 'Request declined');
  };
  const repay = async (l: Loan) => {
    const v = await promptDialog({ title: `Repayment from ${l.employee_name}`, body: `${money(l.balance)} is still open. Use this when money is paid back outside the payroll.`, confirmLabel: 'Record', input: { label: 'Amount' } });
    if (v !== null) act(() => apiService.repayLoan(l.id, { amount: Number(v.replace(/[^\d.-]/g, '')) }), 'Repayment recorded');
  };
  const writeOff = async (l: Loan) => {
    const note = await promptDialog({ title: `Give up ${money(l.balance)}?`, body: `${l.employee_name} no longer has to pay this back.`, tone: 'danger', confirmLabel: 'Write off', input: { label: 'Reason' } });
    if (note !== null) act(() => apiService.writeOffLoan(l.id, note), 'Written off');
  };
  const open = async (l: Loan) => { try { setHistory({ loan: l, rows: await apiService.getLoanPayments(l.id) }); } catch (e: any) { toast.error(e.message); } };

  return (
    <>
      <PageActions><Button icon="fa-plus" onClick={() => setAdding(true)}>New advance or loan</Button></PageActions>
      <Card flush>
        <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100">
          <Tabs<View> label="Show" value={shown} onChange={setView} options={[{ value: 'waiting', label: 'Requests', count: waiting }, { value: 'open', label: 'Being paid back' }, { value: 'finished', label: 'Finished' }]} />
          <SearchBox value={search} onChange={setSearch} label="Find a person" placeholder="Name…" />
        </div>
        {!rows ? <div className="p-10 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-2xl" aria-label="Loading"></i></div> : !list.length && !search ? (
          <EmptyState icon="fa-hand-holding-dollar" title={shown === 'waiting' ? 'No requests are waiting' : shown === 'open' ? 'Nobody owes anything' : 'Nothing finished yet'} />
        ) : (
          <TableWrap label="Advances and loans">
            <table className="data-table">
              <thead><tr>{th('name', 'Person')}{th('kind', 'Kind')}{th('date', 'Date')}{th('amount', 'Amount', 'num')}<th className="num">From each salary</th>{th('open', 'Still open', 'num')}<th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {paged.rows.map(l => (
                  <tr key={l.id}>
                    <td><span className="font-semibold text-slate-800">{l.employee_name}</span>{l.reason && <span className="block text-xs text-slate-500 max-w-64 truncate" title={l.reason}>{l.reason}</span>}</td>
                    <td>{loanName(l)}</td><td>{formatDate(l.created_at)}</td><td className="num">{money(l.amount)}</td><td className="num">{money(Math.min(l.instalment, l.amount))}</td>
                    <td className="num font-semibold text-slate-800">{l.status === 'ACTIVE' ? money(l.balance) : '—'}</td>
                    <td><StatusBadge status={l.status} />{l.status === 'PENDING' ? null : l.decision_note && <span className="block text-xs text-slate-500 mt-1 max-w-48">{l.decision_note}</span>}</td>
                    <td>
                      <div className="flex justify-end gap-2">
                        {l.status === 'PENDING' && <><Button size="sm" tone="success" onClick={() => setEditing(l)}>Approve</Button><Button size="sm" tone="secondary" onClick={() => decline(l)}>Decline</Button></>}
                        {l.status !== 'PENDING' && (
                          <Menu label={`Actions for ${l.employee_name}`} items={[
                            { label: 'Repayments', icon: 'fa-list', onClick: () => open(l) },
                            { label: 'Record a repayment', icon: 'fa-money-bill', onClick: () => repay(l), hidden: l.status !== 'ACTIVE' },
                            { label: 'Change the repayment', icon: 'fa-sliders', onClick: () => setEditing(l), hidden: l.status !== 'ACTIVE' },
                            { label: 'Write off the rest', icon: 'fa-ban', tone: 'danger', divider: true, onClick: () => writeOff(l), hidden: l.status !== 'ACTIVE' },
                            { label: 'Delete', icon: 'fa-trash', tone: 'danger', hidden: l.status !== 'ACTIVE' && l.status !== 'REJECTED', onClick: async () => { if (await confirmDialog({ title: `Delete this ${loanName(l).toLowerCase()}?`, body: 'Only for entries made by mistake. It is not possible once something was paid back.', tone: 'danger', confirmLabel: 'Delete' })) act(() => apiService.deleteLoan(l.id), 'Deleted'); } }
                          ]} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!list.length && <EmptyRow span={8} icon="fa-magnifying-glass" title="Nobody found" />}
              </tbody>
              {shown === 'open' && list.length > 1 && <tfoot><tr><td>Total</td><td></td><td></td><td></td><td></td><td className="num" data-label="Still open">{money(total)}</td><td></td><td></td></tr></tfoot>}
            </table>
          </TableWrap>
        )}
        {paged.pager}
      </Card>
      {adding && <LoanForm staff={people} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); setView('open'); load(); }} />}
      {editing && <DecisionForm loan={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {history && <Modal size="sm" title={`${loanName(history.loan)} of ${history.loan.employee_name}`} onClose={() => setHistory(null)}><p className="text-sm text-slate-600 mb-3">{money(history.loan.amount)}, {money(history.loan.balance)} still open</p><Payments rows={history.rows} /></Modal>}
    </>
  );
};

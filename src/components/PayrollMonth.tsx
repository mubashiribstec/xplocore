import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { PayrollPreview, PayrollRow } from '../types.ts';
import { apiService } from '../api.ts';
import { addDaysYmd, formatDate, monthKey, monthLabel, now, todayYmd } from '../lib/dates.ts';
import { html, raw } from '../lib/html.ts';
import { labelOf, optionsOf } from '../lib/lists.ts';
import { printPaper, printPayslip, slipLines } from '../lib/papers.ts';
import { can, feature } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { settingsNow } from '../lib/settings.ts';
import { matchesSearch, plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { useLatest } from '../lib/useLatest.ts';
import { confirmDialog } from './Confirm.tsx';
import { loanName } from './Loans.tsx';
import Modal from './Modal.tsx';
import { IncrementForm, SalaryForm } from './SalaryForm.tsx';
import { Button, Card, EmptyRow, Field, Menu, MonthPicker, Notice, PageActions, SearchBox, Stat, SubmitButton, TableWrap, inputCls, money, usePaged, useSorted } from './ui.tsx';

type Key = 'bonus' | 'overtime' | 'deduction' | 'loan';
const KEYS: Key[] = ['overtime', 'bonus', 'deduction', 'loan'];
const total = (l: { amount: number }[]) => l.reduce((s, x) => s + Number(x.amount), 0);
const sum = (l: PayrollRow[]) => l.reduce((s, r) => s + (r.paid ? Number(r.paid.amount_paid) : r.net), 0);
/** What the table shows of one person: from the payslip once it is paid, otherwise as calculated. */
const sums = (r: PayrollRow) => {
  const f = r.paid ? slipLines(r.paid) : null;
  return f ? { salary: f.earned, plus: f.added - f.earned, minus: f.taken, net: f.net }
    : { salary: r.earned_base, plus: total(r.allowances) + r.overtime + r.bonus, minus: r.pf_deduction + total(r.other_deductions) + r.deduction + r.loan, net: r.net };
};
const stateOf = (r: PayrollRow) => (r.paid ? 'PAID' : r.salary_missing || r.net < 0 ? 'STUCK' : 'OPEN');
/** Up to the 10th, most companies still work on the month before. */
const startMonth = () => { const t = todayYmd(); return monthKey(Number(t.slice(8)) <= 10 ? new Date(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 2, 1) : now()); };
const pfName = () => settingsNow().pf_label || 'Provident fund';
export const printSlip = async (h: NonNullable<PayrollRow['paid']>) => { if (!await printPayslip(h, money)) toast.error('Allow pop-ups to print the payslip'); };

const PayrollMonth: React.FC<{ onRefresh: () => void }> = ({ onRefresh }) => {
  const mayPay = can('hr.salaries'), mayEdit = can('hr.salaries.edit'), today = todayYmd();
  const [month, setMonth] = useState(startMonth);
  const [data, setData] = useState<PayrollPreview | null>(null);
  const [show, setShow] = useState<'' | 'OPEN' | 'PAID' | 'STUCK'>('');
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState<PayrollRow[] | null>(null);
  const [salary, setSalary] = useState<PayrollRow | null>(null);
  const [raise, setRaise] = useState<PayrollRow | null>(null);
  const flush = useRef<(() => Promise<void>) | null>(null);           // saves what is still being typed

  const latest = useLatest();
  const load = useCallback(async () => {
    try { const r = await latest(apiService.getPayrollPreview(month)); if (r) setData(r); }
    catch (e: any) { toast.error(e.message || 'Could not load the payroll'); }
  }, [month, latest]);
  useEffect(() => { setData(null); setPicked(new Set()); setOpen(null); load(); }, [load]);
  const patch = useCallback((id: string, p: Partial<PayrollRow>) => setData(d => (d ? { ...d, rows: d.rows.map(r => (r.employee_id === id ? { ...r, ...p } : r)) } : d)), []);

  const rows = useMemo(() => data?.rows || [], [data]);
  const by = (s: string) => rows.filter(r => stateOf(r) === s);
  const toPay = by('OPEN'), paid = by('PAID'), stuck = by('STUCK');
  const depts = Array.from(new Set(rows.map(r => r.department).filter(Boolean))).sort() as string[];
  const shown = useMemo(() => rows.filter(r => (!show || stateOf(r) === show) && (!dept || r.department === dept) && matchesSearch(search, [r.name, r.department])), [rows, show, dept, search]);
  const { rows: ordered, th } = useSorted(shown, (r, k) => { const f = sums(r); return k === 'name' ? r.name : k === 'attendance' ? r.attendance.present + r.attendance.half_day : f[k as keyof typeof f]; });
  const payable = shown.filter(r => stateOf(r) === 'OPEN'), allOn = payable.length > 0 && payable.every(r => picked.has(r.employee_id));
  const chosen = toPay.filter(r => picked.has(r.employee_id)), paged = usePaged(ordered);

  const pay = async (list: PayrollRow[]) => { await flush.current?.(); setPaying(list); };
  const undo = async (r: PayrollRow) => {
    if (!await confirmDialog({ title: `Undo the payslip of ${r.name}?`, body: `${money(r.paid!.amount_paid)} for ${monthLabel(month)}. Use this only to correct a mistake; you can record it again afterwards.`, tone: 'danger', confirmLabel: 'Undo' })) return;
    try { await apiService.del('salary_history', r.paid!.id); toast.success('Payslip removed'); await load(); } catch (e: any) { toast.error(e.message || 'Could not undo the payslip', { duration: 7000 }); }
  };
  const print = async () => {
    const line = (r: PayrollRow) => { const plus = r.paid ? slipLines(r.paid).added - slipLines(r.paid).earned : total(r.allowances) + r.overtime + r.bonus, minus = r.paid ? slipLines(r.paid).taken : r.pf_deduction + total(r.other_deductions) + r.deduction + r.loan; return html`<tr><td>${r.name}</td><td>${r.department || ''}</td>${[r.paid ? slipLines(r.paid).earned : r.earned_base, plus, minus, r.paid ? Number(r.paid.amount_paid) : r.net].map(v => raw(html`<td class="right">${money(v)}</td>`))}<td>${r.paid ? `Paid ${formatDate(r.paid.payment_date)}` : ''}</td></tr>`; };
    const list = shown.filter(r => stateOf(r) !== 'STUCK');
    if (!await printPaper({ title: `Payroll ${monthLabel(month)}`, heading: 'Payroll', sub: `${monthLabel(month)}${dept ? `, ${dept}` : ''}`, styles: '.right{text-align:right}', body: `<table><thead><tr><th>Name</th><th>Department</th><th class="right">Salary</th><th class="right">Added</th><th class="right">Taken off</th><th class="right">Net pay</th><th></th></tr></thead><tbody>${list.map(line).join('')}</tbody><tfoot><tr><th colspan="5">Total</th><th class="right">${html`${money(sum(list))}`}</th><th></th></tr></tfoot></table><div class="sign"><div>Prepared by</div><div>Approved by</div></div>` })) toast.error('Allow pop-ups to print');
  };
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="space-y-5">
      <PageActions>
        <MonthPicker value={month} onChange={setMonth} max={monthKey()} />
        {mayPay && <Button icon="fa-money-check-dollar" disabled={!(chosen.length || toPay.length)} onClick={() => pay(chosen.length ? chosen : toPay)}>{chosen.length ? `Pay ${chosen.length} selected` : 'Pay everyone'}</Button>}
        <Menu label="More" items={[
          { label: 'Print the payroll', icon: 'fa-print', onClick: print },
          { label: 'Bank list (CSV)', icon: 'fa-building-columns', onClick: () => apiService.downloadBankList(month).catch(e => toast.error(e.message)), hidden: !(mayPay && can('hr.private') && can('data.export')) },
          { label: 'Allowances and deductions', icon: 'fa-coins', onClick: () => go('lists', 'salary-parts'), hidden: !mayEdit },
          { label: 'Payroll rules', icon: 'fa-gear', onClick: () => go('settings', 'payroll'), hidden: !can('system.settings') }
        ]} />
      </PageActions>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Stat label="To pay" value={data ? money(sum(toPay)) : '…'} hint={data ? plural(toPay.length, 'person', 'people') : ' '} active={show === 'OPEN'} onClick={() => setShow(show === 'OPEN' ? '' : 'OPEN')} />
        <Stat label="Paid" value={data ? money(sum(paid)) : '…'} hint={data ? plural(paid.length, 'person', 'people') : ' '} active={show === 'PAID'} onClick={() => setShow(show === 'PAID' ? '' : 'PAID')} />
        <Stat label="Needs attention" value={data ? stuck.length : '…'} hint={!data ? ' ' : stuck.length ? 'no salary set, or more taken off than earned' : 'nothing'} active={show === 'STUCK'} onClick={() => setShow(show === 'STUCK' ? '' : 'STUCK')} />
      </div>
      {data && !data.finished && toPay.length > 0 && <Notice>{monthLabel(month)} is not over yet. If you pay now, unpaid absence of the remaining days is settled with the next salary.</Notice>}

      <Card flush>
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
          <SearchBox value={search} onChange={setSearch} label="Find a person" placeholder="Name or department…" />
          {depts.length > 1 && <select aria-label="Department" className={`${inputCls} !w-auto`} value={dept} onChange={e => setDept(e.target.value)}><option value="">All departments</option>{depts.map(d => <option key={d}>{d}</option>)}</select>}
        </div>
        <TableWrap label={`Payroll of ${monthLabel(month)}`}>
          <table className="data-table">
            <thead><tr>
              {mayPay && <th className="w-10"><input type="checkbox" aria-label="Select everyone who can be paid" className="w-4 h-4 accent-primary-600" disabled={!payable.length} checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(payable.map(r => r.employee_id)))} /></th>}
              {th('name', 'Name')}{th('attendance', 'Attendance')}{th('salary', 'Salary', 'num')}{th('plus', 'Added', 'num')}{th('minus', 'Taken off', 'num')}{th('net', 'Net pay', 'num')}<th><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>
              {paged.rows.map(r => {
                const st = stateOf(r), f = r.paid ? slipLines(r.paid) : null, a = r.attendance, on = open === r.employee_id, { plus, minus } = sums(r);
                const days = [a.absent && `${a.absent} absent`, a.unpaid_leave && `${a.unpaid_leave} unpaid leave`, a.late && `${a.late} late`].filter(Boolean).join(', '), more = a.days_off_worked;
                return (
                  <React.Fragment key={r.employee_id}>
                    <tr className={on ? 'bg-slate-50' : ''}>
                      {mayPay && <td>{st === 'OPEN' && <input type="checkbox" aria-label={`Select ${r.name}`} className="w-4 h-4 accent-primary-600" checked={picked.has(r.employee_id)} onChange={() => toggle(r.employee_id)} />}</td>}
                      <td>
                        <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : r.employee_id)} className="text-left group">
                          <span className="font-semibold text-slate-800 group-hover:underline"><i className={`fas fa-chevron-${on ? 'down' : 'right'} text-[10px] text-slate-500 mr-2`} aria-hidden="true"></i>{r.name}</span>
                          <span className="block text-xs text-slate-500 pl-4">{[r.department, r.on_probation && 'on probation', r.leaving_date && `leaves ${formatDate(r.leaving_date)}`].filter(Boolean).join(' · ') || '—'}</span>
                        </button>
                        {r.increment_due && !r.salary_missing && <span className="block text-xs text-amber-800 pl-4">Yearly raise is due</span>}
                      </td>
                      <td className="text-sm">{r.no_attendance ? <span className="text-slate-500">not recorded</span> : <>{a.present + a.half_day} of {a.working_days} days{days && <span className="block text-xs text-rose-700">{days}</span>}{more > 0 && <span className="block text-xs text-slate-500">{more} more on days off</span>}</>}</td>
                      <td className="num whitespace-nowrap">{r.salary_missing && !r.paid ? <span className="text-rose-700 font-semibold">Not set</span> : <>{money(f ? f.earned : r.earned_base)}{(f ? f.partial : r.earned_base !== r.base_salary) && <span className="block text-xs text-slate-500">of {money(f ? f.base : r.base_salary)}</span>}</>}</td>
                      <td className="num whitespace-nowrap">{plus ? money(plus) : '—'}</td><td className="num whitespace-nowrap">{minus ? money(minus) : '—'}</td>
                      <td className={`num whitespace-nowrap font-semibold ${!r.paid && r.net < 0 ? 'text-rose-700' : 'text-slate-900'}`}>{r.salary_missing && !r.paid ? '—' : money(f ? f.net : r.net)}{!r.paid && r.changed.length > 0 && <span className="block text-xs font-normal text-amber-800">changed by hand</span>}</td>
                      <td>
                        <div className="flex justify-end items-center gap-2">
                          {r.paid ? <><span className="text-xs text-emerald-700 font-semibold whitespace-nowrap"><i className="fas fa-check mr-1" aria-hidden="true"></i>Paid</span><Button size="sm" tone="secondary" icon="fa-print" onClick={() => printSlip(r.paid!)}>Payslip</Button></>
                            : r.salary_missing ? mayEdit && <Button size="sm" onClick={() => setSalary(r)}>Set salary</Button> : mayPay && <Button size="sm" disabled={st !== 'OPEN'} onClick={() => pay([r])}>Pay</Button>}
                          <Menu label={`Actions for ${r.name}`} items={[
                            { label: 'Salary and allowances', icon: 'fa-coins', onClick: () => setSalary(r) },
                            { label: 'Yearly raise', icon: 'fa-arrow-trend-up', onClick: () => setRaise(r), hidden: !(mayEdit && r.increment_due && !r.salary_missing && !r.self) },
                            { label: 'Undo the payslip', icon: 'fa-rotate-left', tone: 'danger', onClick: () => undo(r), hidden: !(mayPay && r.paid && !r.self) }
                          ]} />
                        </div>
                      </td>
                    </tr>
                    {on && <tr><td colSpan={mayPay ? 8 : 7} data-full className="!p-0 bg-slate-50"><div className="p-4 sm:p-5"><Details row={r} month={month} edit={mayPay && !r.paid && !r.self && !r.salary_missing} onPatch={patch} flush={flush} /></div></td></tr>}
                  </React.Fragment>
                );
              })}
              {data && !shown.length && <EmptyRow span={8} icon="fa-users" title={rows.length ? 'Nobody found' : `Nobody was employed in ${monthLabel(month)}`} />}
              {!data && <tr><td colSpan={8} data-full className="text-center py-10 text-slate-500"><i className="fas fa-spinner animate-spin text-2xl" aria-label="Loading"></i></td></tr>}
            </tbody>
            {shown.length > 1 && <tfoot><tr className="font-semibold text-slate-800"><td colSpan={mayPay ? 6 : 5} data-full>Total of {plural(shown.length, 'person', 'people')}</td><td className="num whitespace-nowrap">{money(sum(shown.filter(r => stateOf(r) !== 'STUCK')))}</td><td></td></tr></tfoot>}
          </table>
        </TableWrap>
        {paged.pager}
      </Card>

      {paying && <PayDialog rows={paying} month={month} today={today} onClose={() => { setPaying(null); load(); }} />}
      {salary && <SalaryForm employeeId={salary.employee_id} name={salary.name} onClose={() => setSalary(null)} onSaved={() => { setSalary(null); load(); onRefresh(); }} />}
      {raise && <IncrementForm employeeId={raise.employee_id} name={raise.name} base={raise.base_salary} onClose={() => setRaise(null)} onSaved={() => { setRaise(null); load(); onRefresh(); }} />}
    </div>
  );
};

const Line: React.FC<{ label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }> = ({ label, hint, children }) => (
  <div className="py-2 flex items-start justify-between gap-4 text-sm"><span className="text-slate-700">{label}{hint && <span className="block text-xs text-slate-500">{hint}</span>}</span><span className="tabular-nums text-slate-900 text-right shrink-0">{children}</span></div>
);

/** How the pay of one person comes about. What is typed is kept until the month is paid. */
const Details: React.FC<{ row: PayrollRow; month: string; edit: boolean; onPatch: (id: string, p: Partial<PayrollRow>) => void; flush: React.MutableRefObject<(() => Promise<void>) | null> }> = ({ row: r, month, edit, onPatch, flush }) => {
  const text = (k: Key) => (r.changed.includes(k) || r[k] ? String(r[k]) : '');
  const [f, setF] = useState(() => ({ ...Object.fromEntries(KEYS.map(k => [k, text(k)])) as Record<Key, string>, notes: r.notes || '' }));
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');
  const latest = useRef(f), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useCallback(async () => {
    if (!timer.current) return;
    clearTimeout(timer.current); timer.current = null;
    const now = latest.current, value = (k: Key) => (now[k] === '' ? null : Number(now[k]));
    // An amount that equals the suggestion keeps following it.
    const typed = Object.fromEntries(KEYS.map(k => [k, value(k) === r.suggested[k] ? null : value(k)])) as Record<Key, number | null>;
    setState('saving');
    try {
      const out: any = await apiService.savePayDraft(month, r.employee_id, { ...typed, notes: now.notes.trim() });
      onPatch(r.employee_id, { ...Object.fromEntries(KEYS.map(k => [k, typed[k] ?? r.suggested[k]])), notes: now.notes.trim() || null, net: out.net, rounding: out.rounding, changed: out.changed });
      setState('saved');
    } catch (e: any) { setState(''); toast.error(e.message || 'Could not keep the change', { duration: 7000 }); }
  }, [month, r.employee_id, r.suggested, onPatch]);
  const set = (p: Partial<typeof f>, soon = 700) => {
    const next = { ...latest.current, ...p };
    latest.current = next; setF(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(save, soon);
  };
  // Closing the row or paying saves what is still being typed.
  const saveNow = useRef(save); saveNow.current = save;
  useEffect(() => { const fn = () => saveNow.current(); flush.current = fn; return () => { fn(); if (flush.current === fn) flush.current = null; }; }, [flush]);

  const field = (k: Key, label: string) => (
    <span className="inline-flex flex-col items-end">
      {edit ? <input type="number" min={0} step="0.01" aria-label={`${label} of ${r.name}`} placeholder={String(r.suggested[k])} value={f[k]} onChange={e => set({ [k]: e.target.value } as Partial<typeof f>)} onBlur={() => save()} className={`${inputCls} !w-32 !py-1.5 text-right`} /> : money(r[k])}
      {edit && r.changed.includes(k) && <button type="button" onClick={() => set({ [k]: r.suggested[k] ? String(r.suggested[k]) : '' } as Partial<typeof f>, 0)} className="text-xs text-primary-700 hover:underline mt-1">Back to {money(r.suggested[k])}</button>}
    </span>
  );
  if (r.paid) {
    const s = slipLines(r.paid);
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-2 divide-y divide-slate-100">{s.plus.map(([k, v]) => <Line key={k} label={k}>{money(v)}</Line>)}</div>
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-2 divide-y divide-slate-100">{s.minus.map(([k, v]) => <Line key={k} label={k}>{money(v)}</Line>)}{!s.minus.length && <p className="py-2 text-sm text-slate-500">Nothing was taken off</p>}
          <Line label="Paid" hint={[formatDate(r.paid.payment_date), r.paid.payment_method && labelOf('PAYMENT_METHOD', r.paid.payment_method), r.paid.payment_ref].filter(Boolean).join(' · ')}><b>{money(s.net)}</b></Line></div>
        {r.paid.notes && <p className="text-sm text-slate-600 md:col-span-2">Note: {r.paid.notes}</p>}
      </div>
    );
  }
  const days = r.unpaid_days, o = r.overtime_info;
  const why = [days > 0 && `${plural(days, 'unpaid day')} at ${money(r.day_value)}${r.late_days ? `, of them ${r.late_days} for being late` : ''}`, r.carry && r.carry.days > 0 && `${plural(r.carry.days, 'day')} of ${r.carry.label}, known only after it was paid`].filter(Boolean).join('; ');
  return (
    <div className="space-y-4">
      {r.self && <Notice>This is your own pay. It is recorded as it is worked out; ask a colleague for changes.</Notice>}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-2 divide-y divide-slate-100">
          <Line label={r.earned_base !== r.base_salary ? 'Salary for the days employed' : 'Salary'} hint={r.earned_base !== r.base_salary ? `${r.employed_days} working days of ${money(r.base_salary)}` : undefined}>{money(r.earned_base)}</Line>
          {r.allowances.map(a => <Line key={a.id || a.label} label={a.label}>{money(a.amount)}</Line>)}
          <Line label="Overtime" hint={o ? [o.hours && `${o.hours} h`, o.hours_off && `${o.hours_off} h on days off`].filter(Boolean).join(', ') || 'none recorded' : undefined}>{field('overtime', 'Overtime')}</Line>
          <Line label="Bonus" hint={r.carry && r.carry.days < 0 ? `${plural(-r.carry.days, 'day')} of ${r.carry.label} paid after all` : undefined}>{field('bonus', 'Bonus')}</Line>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-2 divide-y divide-slate-100">
          {r.pf_deduction > 0 && <Line label={pfName()} hint={`${money(r.total_pf)} so far`}>{money(r.pf_deduction)}</Line>}
          {r.other_deductions.map(a => <Line key={a.id || a.label} label={a.label}>{money(a.amount)}</Line>)}
          <Line label="Unpaid days and deductions" hint={why || (r.no_attendance && feature('attendance') ? 'Attendance is not recorded for this person' : undefined)}>{field('deduction', 'Deduction')}</Line>
          {r.loans.length > 0 && <Line label="Advances and loans" hint={r.loans.map(l => `${loanName(l as any)}: ${money(l.balance)} open`).join(', ')}>{field('loan', 'Loan repayment')}</Line>}
          {r.rounding !== 0 && <Line label="Rounding">{money(r.rounding)}</Line>}
          <Line label={<b className="font-semibold">Net pay</b>} hint={r.method ? `${labelOf('PAYMENT_METHOD', r.method)}${r.bank_account ? `, ${r.bank_account}` : ''}` : undefined}><b className={`text-base ${r.net < 0 ? 'text-rose-700' : ''}`}>{money(r.net)}</b></Line>
        </div>
      </div>
      {edit && (
        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <Field label="Note on the payslip" className="flex-1"><input maxLength={255} className={inputCls} value={f.notes} onChange={e => set({ notes: e.target.value })} onBlur={() => save()} /></Field>
          <p role="status" className="text-xs text-slate-500 sm:pb-3 min-w-20">{state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : ''}</p>
        </div>
      )}
    </div>
  );
};

/** Record the payment of one or many people. */
const PayDialog: React.FC<{ rows: PayrollRow[]; month: string; today: string; onClose: () => void }> = ({ rows, month, today, onClose }) => {
  const [f, setF] = useState({ date: today, method: '', ref: '' });
  const [errors, setErrors] = useState<{ name: string; error: string }[] | null>(null);
  const none = rows.filter(r => r.no_attendance).length, ways = Array.from(new Set(rows.map(r => r.method).filter(Boolean))) as string[];
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await apiService.paySalaries(month, { employee_ids: rows.map(x => x.employee_id), payment_date: f.date, payment_method: f.method || undefined, payment_ref: f.ref.trim() || undefined });
      if (r.paid) toast.success(`${r.paid === 1 ? `${rows.find(x => !r.errors.some(y => y.employee_id === x.employee_id))?.name || 'Payslip'}: ${money(r.total)} recorded` : `${r.paid} payslips recorded, ${money(r.total)}`}`);
      if (r.errors.length) setErrors(r.errors.map(x => ({ name: rows.find(y => y.employee_id === x.employee_id)?.name || x.employee_id, error: x.error }))); else onClose();
    } catch (err: any) { toast.error(err.message || 'Could not record the payment', { duration: 7000 }); }
  });
  if (errors) {
    return (
      <Modal size="sm" title="Not everyone was paid" onClose={onClose}>
        <ul className="divide-y divide-slate-100 mb-5">{errors.map((x, i) => <li key={i} className="py-2.5 text-sm"><b className="font-semibold text-slate-800">{x.name}</b><span className="block text-rose-700">{x.error}</span></li>)}</ul>
        <Button className="w-full" onClick={onClose}>Close</Button>
      </Modal>
    );
  }
  return (
    <Modal size="sm" title={rows.length === 1 ? `Pay ${rows[0].name}` : `Pay ${rows.length} people`} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3"><span className="block text-sm text-slate-600">{monthLabel(month)}</span><b className="block text-2xl font-semibold text-slate-900">{money(sum(rows))}</b></div>
        {none > 0 && feature('attendance') && <Notice tone="warning">For {none === rows.length && rows.length === 1 ? 'this person' : plural(none, 'person', 'people')} no attendance is recorded, so nothing is taken off for absence.</Notice>}
        <Field label="Paid on"><input required type="date" min={`${month}-01`} max={addDaysYmd(today, 31)} className={inputCls} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Paid by">
          <select className={inputCls} value={f.method} onChange={e => setF({ ...f, method: e.target.value })}>
            <option value="">{ways.length === 1 ? labelOf('PAYMENT_METHOD', ways[0]) : 'Bank where an account is known, otherwise cash'}</option>
            {optionsOf('PAYMENT_METHOD').filter(([v]) => !(ways.length === 1 && v === ways[0])).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Reference" hint="For example a transfer or cheque number"><input maxLength={100} className={inputCls} value={f.ref} onChange={e => setF({ ...f, ref: e.target.value })} /></Field>
        <SubmitButton busy={busy} icon="fa-check">{rows.length === 1 ? 'Record payment' : `Record ${rows.length} payments`}</SubmitButton>
      </form>
    </Modal>
  );
};
export default PayrollMonth;

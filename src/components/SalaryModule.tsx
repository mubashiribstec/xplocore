import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { SalaryHistory } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, monthLabel } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { slipLines } from '../lib/papers.ts';
import { can, feature, isAdmin, getSession } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { useStore } from '../lib/store.tsx';
import { useLatest } from '../lib/useLatest.ts';
import { confirmDialog } from './Confirm.tsx';
import { LoansPanel } from './Loans.tsx';
import PayrollMonth, { printSlip } from './PayrollMonth.tsx';
import { Button, Card, EmptyRow, Menu, PageActions, Pager, SearchBox, TableWrap, Tabs, money } from './ui.tsx';

type View = 'month' | 'payslips' | 'loans';

/** Payroll: the month, all payslips, and advances. The server works out every amount. */
const SalaryModule: React.FC<{ sub?: string }> = ({ sub = '' }) => {
  const { refresh } = useStore();
  const pay = can('hr.salaries.view'), loans = can('hr.loans') && feature('loans');
  const [waiting, setWaiting] = useState(0);
  const view: View = !pay || (sub === 'loans' && loans) ? 'loans' : sub === 'payslips' ? 'payslips' : 'month';
  useEffect(() => { if (loans) apiService.getLoans().then(l => setWaiting(l.filter(x => x.status === 'PENDING').length)).catch(() => {}); }, [loans]);
  const tabs = [
    ...(pay ? [{ value: 'month' as const, label: 'Month', icon: 'fa-money-check-dollar' }, { value: 'payslips' as const, label: 'Payslips', icon: 'fa-file-invoice-dollar' }] : []),
    ...(loans ? [{ value: 'loans' as const, label: 'Advances and loans', icon: 'fa-hand-holding-dollar', count: waiting }] : [])
  ];
  return (
    <div className="space-y-5">
      {tabs.length > 1 && <Tabs<View> label="View" value={view} onChange={v => go('salaries', v === 'month' ? '' : v)} options={tabs} />}
      {view === 'month' ? <PayrollMonth onRefresh={() => refresh(['employees'])} /> : view === 'payslips' ? <Payslips /> : loans ? <LoansPanel onCount={setWaiting} /> : null}
    </div>
  );
};

const PAGE = 50;
const Payslips: React.FC = () => {
  const [list, setList] = useState<{ rows: SalaryHistory[]; total: number; page: number } | null>(null);
  const [search, setSearch] = useState('');
  const latest = useLatest();
  const load = useCallback((page: number) => latest(apiService.getPaginated<SalaryHistory>('salary_history', page, PAGE, { search: search.trim() }))
    .then(r => { if (r) setList({ rows: r.data, total: r.total, page }); }).catch(e => { toast.error(e.message || 'Could not load the payslips'); }), [search, latest]);
  useEffect(() => { const t = setTimeout(() => load(1), search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);
  const own = (h: SalaryHistory) => !isAdmin() && !!h.employee_id && h.employee_id === getSession()?.user.employee_id;
  const undo = async (h: SalaryHistory) => {
    if (!await confirmDialog({ title: 'Undo this payslip?', body: `${h.employee_name}, ${h.month_year}, ${money(h.amount_paid)}. Use this only to correct a mistake.`, tone: 'danger', confirmLabel: 'Undo' })) return;
    try { await apiService.del('salary_history', h.id); toast.success('Payslip removed'); await load(list?.page || 1); }
    catch (e: any) { toast.error(e.message || 'Could not undo the payslip', { duration: 7000 }); }
  };
  return (
    <>
      {can('data.export') && <PageActions><Button tone="secondary" icon="fa-file-csv" onClick={() => apiService.exportCsv('salary_history').catch(e => toast.error(e.message))}>Export as CSV</Button></PageActions>}
      <Card flush>
        <div className="p-4 border-b border-slate-100"><SearchBox value={search} onChange={setSearch} label="Find a payslip" placeholder="Name, month or reference…" className="w-full sm:w-72" /></div>
        <TableWrap label="Payslips">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Month</th><th>Paid on</th><th>Paid by</th><th className="num">Salary</th><th className="num">Added</th><th className="num">Taken off</th><th className="num">Net pay</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {list?.rows.map(h => {
                const f = slipLines(h);
                return (
                  <tr key={h.id}>
                    <td className="font-semibold text-slate-800">{h.employee_name}</td><td>{h.month ? monthLabel(h.month) : h.month_year}</td><td className="whitespace-nowrap">{formatDate(h.payment_date)}</td>
                    <td>{h.payment_method ? labelOf('PAYMENT_METHOD', h.payment_method) : '—'}{h.payment_ref && <span className="block text-xs text-slate-500">{h.payment_ref}</span>}</td>
                    <td className="num whitespace-nowrap">{money(f.earned)}</td><td className="num whitespace-nowrap">{f.added - f.earned ? money(f.added - f.earned) : '—'}</td><td className="num whitespace-nowrap">{f.taken ? money(f.taken) : '—'}</td><td className="num whitespace-nowrap font-semibold text-slate-900">{money(f.net)}</td>
                    <td><div className="flex justify-end items-center gap-2"><Button size="sm" tone="secondary" icon="fa-print" onClick={() => printSlip(h)}>Payslip</Button>{can('hr.salaries') && !own(h) && <Menu label={`Actions for ${h.employee_name}, ${h.month_year}`} items={[{ label: 'Undo the payslip', icon: 'fa-rotate-left', tone: 'danger', onClick: () => undo(h) }]} />}</div></td>
                  </tr>
                );
              })}
              {list && !list.rows.length && <EmptyRow span={9} icon="fa-file-invoice-dollar" title={search ? 'Nothing found' : 'No payslips yet'} />}
            </tbody>
          </table>
        </TableWrap>
        {list && <Pager page={list.page} pageSize={PAGE} total={list.total} onPage={load} />}
      </Card>
    </>
  );
};
export default SalaryModule;

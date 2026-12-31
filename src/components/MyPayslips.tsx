import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { SalaryHistory } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, monthLabel } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { slipLines } from '../lib/papers.ts';
import { feature } from '../lib/permissions.ts';
import { MyLoans } from './Loans.tsx';
import { printSlip } from './PayrollMonth.tsx';
import { Button, Card, EmptyState, money } from './ui.tsx';

/** The signed-in person's own payslips, advances and loans. */
const MyPayslips: React.FC = () => {
  const [slips, setSlips] = useState<SalaryHistory[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { apiService.getMyPayslips().then(l => { setSlips(l); setOpen(l[0]?.id || null); }).catch(e => { setSlips([]); toast.error(e.message); }); }, []);
  return (
    <div className="space-y-5">
      <Card title="Payslips" icon="fa-file-invoice-dollar" flush>
        {!slips ? <p className="py-10 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-2xl" aria-label="Loading"></i></p> : !slips.length ? <EmptyState icon="fa-file-invoice-dollar" title="No payslips yet" hint="They appear here once a salary has been paid." /> : (
          <ul className="divide-y divide-slate-100">
            {slips.map(h => {
              const f = slipLines(h), on = open === h.id, month = h.month ? monthLabel(h.month) : h.month_year;
              return (
                <li key={h.id}>
                  <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                    <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : h.id)} className="text-left flex-1 min-w-44 group">
                      <span className="font-semibold text-slate-800 group-hover:underline"><i className={`fas fa-chevron-${on ? 'down' : 'right'} text-[10px] text-slate-500 mr-2`} aria-hidden="true"></i>{month}</span>
                      <span className="block text-xs text-slate-500 pl-4">Paid on {formatDate(h.payment_date)}{h.payment_method ? `, ${labelOf('PAYMENT_METHOD', h.payment_method).toLowerCase()}` : ''}{h.payment_ref ? ` (${h.payment_ref})` : ''}</span>
                    </button>
                    <b className="text-lg font-semibold text-slate-900 tabular-nums">{money(f.net)}</b>
                    <Button size="sm" tone="secondary" icon="fa-print" onClick={() => printSlip(h)}>Print<span className="sr-only"> the payslip of {month}</span></Button>
                  </div>
                  {on && (
                    <div className="px-5 pb-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                      {([['Added', f.plus], ['Taken off', f.minus]] as const).map(([title, lines]) => (
                        <div key={title} className="rounded-xl border border-slate-200 px-4 py-3">
                          <p className="font-semibold text-slate-700 mb-1">{title}</p>
                          {lines.map(([k, v]) => <p key={k} className="flex justify-between gap-3 py-1"><span className="text-slate-600">{k}</span><span className="tabular-nums text-slate-900">{money(v)}</span></p>)}
                          {!lines.length && <p className="text-slate-500 py-1">Nothing</p>}
                        </div>
                      ))}
                      {(h.notes || f.rounding !== 0) && <p className="sm:col-span-2 text-slate-600">{h.notes}{f.rounding !== 0 && ` Rounded by ${money(f.rounding)}.`}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {feature('loans') && <MyLoans />}
    </div>
  );
};
export default MyPayslips;

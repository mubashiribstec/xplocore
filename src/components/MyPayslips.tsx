import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { SalaryHistory, SystemSettings, User } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate } from '../lib/dates.ts';
import { printPayslip, slipFigures } from '../lib/payslip.ts';
import { Button, Card, EmptyRow, TableWrap, money } from './ui.tsx';

/** The signed-in person's own payslips. */
const MyPayslips: React.FC<{ currentUser: User; settings: SystemSettings }> = ({ currentUser, settings }) => {
  const [slips, setSlips] = useState<SalaryHistory[] | null>(null);
  useEffect(() => { apiService.getMyPayslips().then(setSlips).catch(e => { setSlips([]); toast.error(e.message); }); }, []);
  const fmt = (n: number) => money(n, settings.currency_symbol);
  const print = async (h: SalaryHistory) => {
    if (!await printPayslip(h, { company: settings.software_name, fmt, printedBy: currentUser.full_name })) toast.error('Allow pop-ups to print the payslip');
  };
  return (
    <Card flush>
      <TableWrap>
        <table className="data-table">
          <thead><tr><th>Month</th><th>Paid on</th><th className="num">Salary</th><th className="num">Bonus</th><th className="num">Provident fund</th><th className="num">Deduction</th><th className="num">Net paid</th><th><span className="sr-only">Print</span></th></tr></thead>
          <tbody>
            {slips?.map(h => {
              const f = slipFigures(h);
              return (
                <tr key={h.id}>
                  <td className="font-semibold text-slate-800">{h.month_year}</td><td>{formatDate(h.payment_date)}</td>
                  <td className="num">{fmt(f.earned)}</td><td className="num">{fmt(f.bonus)}</td><td className="num">{fmt(f.pf)}</td><td className="num">{fmt(f.deduction)}</td>
                  <td className="num font-bold text-slate-800">{fmt(f.net)}</td>
                  <td className="text-right"><Button size="sm" tone="secondary" icon="fa-print" onClick={() => print(h)}>Print</Button></td>
                </tr>
              );
            })}
            {slips && !slips.length && <EmptyRow span={8} icon="fa-file-invoice-dollar" title="No payslips yet" hint="They appear here once a salary has been paid." />}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
};
export default MyPayslips;

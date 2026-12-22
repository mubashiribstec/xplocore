import { SalaryHistory } from '../types.ts';
import { html, printDocument } from './html.ts';
import { formatDate, formatDateTime } from './dates.ts';

/** The figures of a payslip, including ones written before the base salary was stored. */
export const slipFigures = (h: SalaryHistory) => {
  const bonus = Number(h.bonus) || 0, pf = Number(h.pf_deduction) || 0, deduction = Number(h.deduction) || 0, net = Number(h.amount_paid) || 0;
  const base = h.base_salary != null ? Number(h.base_salary) : net + pf + deduction - bonus;
  const earned = h.earned_base != null ? Number(h.earned_base) : base;
  return { bonus, pf, deduction, net, base, earned, partial: earned !== base };
};

/** Print one payslip. Every value is escaped by the html`` tag. Resolves to false when the pop-up was blocked. */
export const printPayslip = (h: SalaryHistory, { company, fmt, printedBy }: { company: string; fmt: (n: number) => string; printedBy: string }) => {
  const f = slipFigures(h);
  return printDocument({
    title: `Payslip ${h.employee_name} ${h.month_year}`,
    styles: 'td{border:none;border-bottom:1px solid #e2e8f0;padding:10px 12px;font-size:14px} td.v{text-align:right;font-weight:600} .total td{border-top:2px solid #0f172a;font-size:16px}',
    body: html`<h1>${company}</h1><p class="muted">Payslip — ${h.month_year}</p>
      <table>
        <tr><td>Employee</td><td class="v">${h.employee_name}</td></tr>
        <tr><td>Employee ID</td><td class="v">${h.employee_id || ''}</td></tr>
        <tr><td>Payment date</td><td class="v">${formatDate(h.payment_date)}</td></tr>
        <tr><td>${f.partial ? `Salary for days employed (monthly ${fmt(f.base)})` : 'Base salary'}</td><td class="v">${fmt(f.earned)}</td></tr>
        <tr><td>Bonus</td><td class="v">${fmt(f.bonus)}</td></tr>
        <tr><td>Provident fund</td><td class="v">- ${fmt(f.pf)}</td></tr>
        <tr><td>Deduction${h.unpaid_days ? ` (${h.unpaid_days} unpaid day(s))` : ''}</td><td class="v">- ${fmt(f.deduction)}</td></tr>
        <tr class="total"><td>Net paid</td><td class="v">${fmt(f.net)}</td></tr>
      </table>
      <p class="muted" style="margin-top:32px;text-align:center">Printed ${formatDateTime(new Date())} by ${printedBy}</p>`
  });
};

import { GatePassRecord, InventoryItem, Letter, SalaryHistory, StockCheck, StockCheckLine } from '../types.ts';
import { apiService } from '../api.ts';
import { html, printDocument, raw } from './html.ts';
import { formatClock, formatDate, formatDateTime, monthLabel, now, todayYmd } from './dates.ts';
import { labelOf } from './lists.ts';
import { getSession } from './permissions.ts';
import { companyName, settingsNow } from './settings.ts';

/**
 * Everything that is printed. All papers have the same head (logo, company,
 * address) and foot, filled from Settings. Values are escaped by html``.
 * Each function resolves to false when the browser blocked the window.
 */
const STYLES = `
  .head{display:flex;gap:18px;align-items:center;border-bottom:2px solid #0f172a;padding-bottom:14px;margin-bottom:22px} .head img{max-height:64px;max-width:180px}
  .head .co{font-size:19px;font-weight:700} .head .at{color:#475569;font-size:11px;line-height:1.55;white-space:pre-line}
  h2.t{font-size:17px;margin:0 0 2px} .foot{margin-top:34px;padding-top:10px;border-top:1px solid #cbd5e1;color:#475569;font-size:11px;line-height:1.6;white-space:pre-line}
  .sign{display:flex;gap:48px;margin-top:72px;page-break-inside:avoid} .sign div{flex:1;border-top:1px solid #0f172a;padding-top:6px;font-size:12px}
  .plain td{padding:9px 12px;font-size:13.5px} .plain td:first-child{width:35%;color:#475569}`;

const head = () => {
  const s = settingsNow(), contact = [s.company_phone, s.company_email, s.company_website].filter(Boolean).join(' · ');
  const lines = [s.company_address, contact, s.company_tax_id && `Registration no. ${s.company_tax_id}`].filter(Boolean).join('\n');
  return html`<div class="head">${raw(s.company_logo ? html`<img src="${new URL(apiService.logoUrl(s.company_logo), window.location.href).href}" alt="">` : '')}<div><div class="co">${companyName()}</div>${raw(lines ? html`<div class="at">${lines}</div>` : '')}</div></div>`;
};
const foot = (stamp: boolean) => {
  const s = settingsNow(), lines = [s.document_footer, stamp && `Printed ${formatDateTime(now())}${getSession() ? ` by ${getSession()!.user.full_name}` : ''}`].filter(Boolean).join('\n');
  return lines ? html`<div class="foot">${lines}</div>` : '';
};
/** Print a paper with the company's head and foot. `body` is already escaped HTML. */
export const printPaper = ({ title, heading, sub, body, styles = '', stamp = true }: { title: string; heading?: string; sub?: string; body: string; styles?: string; /** Say when and by whom it was printed. */ stamp?: boolean }) => printDocument({
  title, styles: STYLES + styles,
  body: `${head()}${heading ? html`<h2 class="t">${heading}</h2>` : ''}${sub ? html`<p class="muted" style="margin:0 0 16px">${sub}</p>` : ''}${body}${foot(stamp)}`
});
const facts = (rows: [string, unknown][]) => `<table class="plain">${rows.map(([k, v]) => html`<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;

// ------------------------------------------------------------------ assets
/** Somebody signs for what they received: one asset, or several on one paper. */
export const printHandover = (items: Pick<InventoryItem, 'id' | 'name' | 'model' | 'serial'>[], holder: { name: string; department?: string | null }, date?: string | null) => printPaper({
  title: `Handover ${items[0]?.id || ''}`, heading: 'Asset handover', sub: formatDate(date || todayYmd()),
  body: `${facts([['Given to', raw(html`<b>${holder.name}</b>${holder.department ? `, ${holder.department}` : ''}`)]])}
    <table style="margin-top:16px"><thead><tr><th>Asset</th><th>Asset tag</th><th>Model</th><th>Serial number</th></tr></thead><tbody>${items.map(i => html`<tr><td><b>${i.name}</b></td><td>${i.id}</td><td>${i.model || '—'}</td><td>${i.serial || '—'}</td></tr>`).join('')}</tbody></table>
    <p>I have received ${items.length > 1 ? 'these assets' : 'this asset'} in good working order. I will take care of ${items.length > 1 ? 'them, use them' : 'it, use it'} for work, and return ${items.length > 1 ? 'them' : 'it'} when asked or when I leave the company.</p>
    ${html`<div class="sign"><div>Received by: ${holder.name}</div><div>Handed over by</div><div>Date</div></div>`}`
});

/** The result of a stock check, to be signed and filed. */
export const printStockCheck = (c: StockCheck, lines: StockCheckLine[]) => {
  const list = (title: string, rows: StockCheckLine[]) => (rows.length ? `<h3>${title} (${rows.length})</h3><table><thead><tr><th>Asset</th><th>Asset tag</th><th>Serial number</th><th>Should be</th><th>Note</th></tr></thead><tbody>${rows.map(l => html`<tr><td>${l.item_name}</td><td>${l.item_id}</td><td>${l.serial || '—'}</td><td>${l.expected || '—'}</td><td>${l.note || ''}</td></tr>`).join('')}</tbody></table>` : '');
  return printPaper({
    title: `Stock check ${c.id}`, heading: c.title, sub: [formatDate(c.started_at), c.department, c.location, c.category].filter(Boolean).join(', '),
    body: `${facts([['Expected', c.expected], ['Found', c.found], ['Missing', c.missing], ['Found although not on the list', c.extra], ...(c.note ? [['Note', c.note] as [string, unknown]] : [])])}
      ${list('Missing', lines.filter(l => l.result === 'MISSING'))}${list('Not on the list', lines.filter(l => l.result === 'EXTRA'))}${list('Found', lines.filter(l => l.result === 'FOUND'))}
      ${html`<div class="sign"><div>Checked by</div><div>Seen by</div><div>Date</div></div>`}`
  });
};

export const printGatePass = (r: GatePassRecord) => printPaper({
  title: `Gate pass ${r.id}`, heading: `Gate pass ${r.id}`, sub: r.type === 'OUT' ? 'Going out' : 'Coming in',
  body: `${facts([['Asset', raw(html`<b>${r.itemName}</b> (${r.itemId})`)], ['Carried by', raw(html`<b>${r.personName}</b>${r.contact ? `, ${r.contact}` : ''}`)], ['Date and time', `${formatDate(r.date)}${r.time ? ` ${formatClock(r.time)}` : ''}`], ['Reason', r.reason || '—'], ['Expected back', formatDate(r.expectedReturn, 'Not returning')]])}
    ${html`<div class="sign"><div>Authorised by</div><div>Carried by: ${r.personName}</div><div>Security</div></div>`}`
});

// ------------------------------------------------------------------ staff
/** A letter made from a template. Blank lines separate paragraphs. */
export const printLetter = (l: Letter) => printPaper({
  title: l.title, stamp: false, styles: 'p.l{font-size:14px;line-height:1.75;margin:0 0 14px;white-space:pre-line} h2.t{text-align:center;margin:18px 0 22px}',
  body: `${html`<p class="l" style="text-align:right">${formatDate(l.today)}</p><h2 class="t">${l.title}</h2>`}${l.body.split(/\n\s*\n/).map(p => html`<p class="l">${p.trim()}</p>`).join('')}`
});

/** The lines of a payslip: what was added and what was taken off. Older payslips have fewer details. */
export const slipLines = (h: SalaryHistory) => {
  const n = (v: unknown) => Number(v) || 0, b = h.breakdown || {}, net = n(h.amount_paid);
  const bonus = n(h.bonus), pf = n(h.pf_deduction), deduction = n(h.deduction), allowances = n(h.allowances), other = n(h.other_deductions), overtime = n(h.overtime_pay), loan = n(h.loan_deduction), rounding = n(h.rounding);
  const base = h.base_salary != null ? n(h.base_salary) : net + pf + deduction + other + loan - bonus - allowances - overtime - rounding;
  const earned = h.earned_base != null ? n(h.earned_base) : base, carry = n(b.carry?.amount);
  const unpaid = n(h.unpaid_days);
  const plus: [string, number][] = [
    [earned !== base ? 'Salary for the days employed' : 'Salary', earned],
    ...(b.allowances?.length ? b.allowances.map(a => [a.label, n(a.amount)] as [string, number]) : [['Allowances', allowances] as [string, number]]),
    [`Overtime${n(h.overtime_hours) ? ` (${n(h.overtime_hours)} hours)` : ''}`, overtime], ['Bonus', bonus]
  ];
  const minus: [string, number][] = [
    [b.pf_label || settingsNow().pf_label || 'Provident fund', pf],
    ...(b.deductions?.length ? b.deductions.map(a => [a.label, n(a.amount)] as [string, number]) : [['Other deductions', other] as [string, number]]),
    [`Unpaid days and deductions${unpaid ? ` (${unpaid} ${unpaid === 1 ? 'day' : 'days'})` : ''}${carry ? `, with ${b.carry!.label}` : ''}`, deduction],
    ['Advances and loans', loan]
  ];
  return { base, earned, net, rounding, partial: earned !== base, plus: plus.filter(([, v], i) => i === 0 || v), minus: minus.filter(([, v]) => v), added: plus.reduce((s, [, v]) => s + v, 0), taken: minus.reduce((s, [, v]) => s + v, 0) };
};

export const printPayslip = (h: SalaryHistory, fmt: (n: number) => string) => {
  const f = slipLines(h), b = h.breakdown || {}, a = b.attendance || {}, s = settingsNow();
  const col = (title: string, rows: [string, number][], total: string, sum: number) => `<table class="amounts"><thead><tr><th>${title}</th><th class="right">Amount</th></tr></thead><tbody>${
    rows.map(([k, v]) => html`<tr><td>${k}</td><td class="right">${fmt(v)}</td></tr>`).join('') || '<tr><td>None</td><td></td></tr>'}</tbody><tfoot><tr><th>${total}</th><th class="right">${html`${fmt(sum)}`}</th></tr></tfoot></table>`;
  const days = ([['Working days', a.working_days], ['Present', a.present], ['Late', a.late], ['Half days', a.half_day], ['Leave', a.on_leave], ['Unpaid leave', a.unpaid_leave], ['Absent', a.absent], ['Worked on days off', a.days_off_worked]] as [string, number | undefined][]).filter(([, v]) => v);
  const loans = (b.loans || []).filter(l => Number(l.balance) > 0);
  return printPaper({
    title: `Payslip ${h.employee_name} ${h.month_year}`, heading: 'Payslip', sub: h.month ? monthLabel(h.month) : h.month_year,
    styles: `.two{display:flex;gap:20px;align-items:flex-start;margin:18px 0} .two>*{flex:1} .amounts td,.amounts th{font-size:13px;padding:8px 10px;text-transform:none;letter-spacing:0} .amounts tfoot th{border-top:2px solid #94a3b8}
      .net{display:flex;justify-content:space-between;align-items:center;border:2px solid #0f172a;border-radius:8px;padding:14px 18px;font-size:18px;font-weight:700} .note{font-size:12px;white-space:pre-line;margin-top:14px}
      .who td{border:none;padding:4px 12px 4px 0;font-size:13px} .who td:nth-child(odd){color:#475569;width:17%} .right{text-align:right}`,
    body: `<table class="who">${html`
        <tr><td>Name</td><td><b>${h.employee_name}</b></td><td>Staff number</td><td>${h.employee_id || '—'}</td></tr>
        <tr><td>Job title</td><td>${b.job_title || '—'}</td><td>Department</td><td>${b.department || '—'}</td></tr>
        <tr><td>Paid on</td><td>${formatDate(h.payment_date)}</td><td>Paid by</td><td>${h.payment_method ? labelOf('PAYMENT_METHOD', h.payment_method) : '—'}${h.payment_ref ? ` (${h.payment_ref})` : ''}</td></tr>`}</table>
      ${f.partial ? html`<p class="muted">Monthly salary ${fmt(f.base)}. Paid for the days employed in this month.</p>` : ''}
      <div class="two">${col('Added', f.plus, 'Total added', f.added)}${col('Taken off', f.minus, 'Total taken off', f.taken)}</div>
      ${html`<div class="net"><span>Net pay</span><span>${fmt(f.net)}</span></div>${f.rounding ? `Rounded by ${fmt(f.rounding)}.` : ''}`}
      ${days.length ? html`<p class="note"><b>Attendance:</b> ${days.map(([k, v]) => `${k} ${v}`).join(' · ')}</p>` : ''}
      ${loans.length ? html`<p class="note"><b>Still to be paid back:</b> ${loans.map(l => `${l.kind === 'ADVANCE' ? 'Advance' : 'Loan'} ${fmt(Number(l.balance))}`).join(' · ')}</p>` : ''}
      ${h.notes ? html`<p class="note"><b>Note:</b> ${h.notes}</p>` : ''}${s.payslip_note ? html`<p class="note">${s.payslip_note}</p>` : ''}`
  });
};

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Department, ReportColumn, ReportInfo, ReportResult, SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import { addDaysYmd, formatDate, formatDateTime, monthKey, todayYmd } from '../lib/dates.ts';
import { html, printDocument, raw } from '../lib/html.ts';
import { Button, Card, EmptyRow, Field, Pager, TableWrap, Tabs, inputCls, money, statusText } from './ui.tsx';

const PAGE = 50;
const monthStart = (ym: string) => `${ym}-01`;
/** Quick periods, as [label, from, to]. */
const periods = (): [string, string, string][] => {
  const today = todayYmd(), thisMonth = monthStart(monthKey()), lastEnd = addDaysYmd(thisMonth, -1);
  return [['This month', thisMonth, today], ['Last month', monthStart(lastEnd.slice(0, 7)), lastEnd], ['Last 90 days', addDaysYmd(today, -89), today], ['This year', `${today.slice(0, 4)}-01-01`, today]];
};

const Reports: React.FC<{ departments: Department[]; settings: SystemSettings }> = ({ departments, settings }) => {
  const [list, setList] = useState<ReportInfo[]>([]);
  const [id, setId] = useState('');
  const [[from, to], setPeriod] = useState<[string, string]>(() => { const p = periods()[0]; return [p[1], p[2]]; });
  const [department, setDepartment] = useState('');
  const [result, setResult] = useState<ReportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => { apiService.getReports().then(r => { setList(r); setId(r[0]?.id || ''); }).catch(e => toast.error(e.message)); }, []);
  useEffect(() => {
    if (!id || !from || !to) return;
    let alive = true;
    setBusy(true);
    apiService.runReport(id, { from, to, department })
      .then(r => { if (alive) { setResult(r); setPage(1); } })
      .catch(e => { if (alive) { setResult(null); toast.error(e.message, { id: 'report' }); } })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [id, from, to, department]);

  const show = (c: ReportColumn, v: unknown) => {
    if (v === null || v === undefined || v === '') return '—';
    if (c.type === 'money') return money(v, settings.currency_symbol);
    if (c.type === 'number') return Number(v).toLocaleString(undefined, { maximumFractionDigits: 1 });
    if (c.type === 'date') return formatDate(String(v));
    if (c.type === 'datetime') return formatDateTime(String(v));
    return c.key === 'status' ? statusText(String(v)) : String(v);
  };
  const right = (c: ReportColumn) => c.type === 'money' || c.type === 'number';
  const print = async () => {
    if (!result) return;
    const cells = (r: Record<string, unknown>, tag: string, total = false) => result.columns.map((c, i) => html`<${raw(tag)} style="${right(c) ? 'text-align:right' : ''}">${total ? (c.total ? show(c, r[c.key]) : (i === 0 ? 'Total' : '')) : show(c, r[c.key])}</${raw(tag)}>`).join('');
    const ok = await printDocument({
      title: `${result.title} report`,
      body: html`<h1>${result.title} report</h1><p class="muted">${settings.software_name} · ${formatDate(result.from)} to ${formatDate(result.to)}${department ? ` · ${department}` : ''}</p>
        <table><thead><tr>${raw(result.columns.map(c => html`<th style="${right(c) ? 'text-align:right' : ''}">${c.label}</th>`).join(''))}</tr></thead>
        <tbody>${raw(result.rows.map(r => `<tr>${cells(r, 'td')}</tr>`).join(''))}${raw(Object.keys(result.totals).length ? `<tr>${cells(result.totals, 'th', true)}</tr>` : '')}</tbody></table>`
    });
    if (!ok) toast.error('Allow pop-ups to print the report');
  };
  const rows = result?.rows.slice((page - 1) * PAGE, page * PAGE) || [];

  return (
    <div className="space-y-5">
      <Tabs label="Report" value={id} onChange={setId} options={list.map(r => ({ value: r.id, label: r.title }))} />
      <Card>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
          <Field label="From"><input type="date" className={inputCls} value={from} max={to} onChange={e => setPeriod([e.target.value, to])} /></Field>
          <Field label="To"><input type="date" className={inputCls} value={to} min={from} onChange={e => setPeriod([from, e.target.value])} /></Field>
          <Field label="Department">
            <select className={inputCls} value={department} onChange={e => setDepartment(e.target.value)}>
              <option value="">All departments</option>
              {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
            </select>
          </Field>
          <div className="flex gap-2">
            <Button tone="secondary" icon="fa-print" disabled={!result?.rows.length} onClick={print} className="flex-1">Print</Button>
            <Button icon="fa-file-csv" disabled={!result?.rows.length} className="flex-1" onClick={() => apiService.exportReport(id, { from, to, department }).catch(e => toast.error(e.message))}>CSV</Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-4">
          {periods().map(([label, a, b]) => <Button key={label} size="sm" tone={a === from && b === to ? 'primary' : 'secondary'} aria-pressed={a === from && b === to} onClick={() => setPeriod([a, b])}>{label}</Button>)}
        </div>
      </Card>
      {result && (
        <Card flush title={result.title} actions={<span className="text-sm text-slate-500">{list.find(r => r.id === id)?.hint}{busy && ' · loading…'}</span>}>
          <TableWrap>
            <table className="data-table">
              <thead><tr>{result.columns.map(c => <th key={c.key} className={right(c) ? 'num' : ''}>{c.label}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => <tr key={i}>{result.columns.map(c => <td key={c.key} className={right(c) ? 'num' : ''}>{show(c, r[c.key])}</td>)}</tr>)}
                {!rows.length && <EmptyRow span={result.columns.length} icon="fa-chart-bar" title="Nothing in this period" hint="Choose other dates or another department." />}
              </tbody>
              {!!rows.length && !!Object.keys(result.totals).length && (
                <tfoot><tr>{result.columns.map((c, i) => <td key={c.key} data-label={c.label} className={right(c) ? 'num' : ''}>{c.total ? show(c, result.totals[c.key]) : (i === 0 ? 'Total' : '')}</td>)}</tr></tfoot>
              )}
            </table>
          </TableWrap>
          <Pager page={page} pageSize={PAGE} total={result.rows.length} onPage={setPage} />
        </Card>
      )}
    </div>
  );
};
export default Reports;

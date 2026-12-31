import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ReportColumn, ReportInfo, ReportResult } from '../types.ts';
import { apiService } from '../api.ts';
import { addDaysYmd, formatDate, formatDateTime, monthKey, todayYmd } from '../lib/dates.ts';
import { html, raw } from '../lib/html.ts';
import { printPaper } from '../lib/papers.ts';
import { can } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { useLists } from '../lib/store.tsx';
import { plural } from '../lib/text.ts';
import SectionNav from './SectionNav.tsx';
import { Button, Card, EmptyRow, EmptyState, Field, PageActions, TableWrap, inputCls, money, statusText, usePaged, useSorted } from './ui.tsx';

const ICON: Record<string, string> = { attendance: 'fa-user-clock', leave: 'fa-calendar-alt', payroll: 'fa-file-invoice-dollar', loans: 'fa-hand-holding-dollar', assets: 'fa-cube', movements: 'fa-right-left', holders: 'fa-user-check', repairs: 'fa-screwdriver-wrench', disposed: 'fa-tags', asset_dates: 'fa-calendar-check' };
/** Quick periods, as [label, from, to]. Reports about things to come look ahead. */
const periods = (ahead: boolean): [string, string, string][] => {
  const today = todayYmd(), month = `${monthKey()}-01`, lastEnd = addDaysYmd(month, -1), [y, m] = today.split('-').map(Number), end = (yy: number, mm: number) => { const d = new Date(yy, mm, 0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  return ahead ? [['Next 30 days', today, addDaysYmd(today, 30)], ['Next 90 days', today, addDaysYmd(today, 90)], ['Next 12 months', today, addDaysYmd(today, 365)], ['Already over', addDaysYmd(today, -365), addDaysYmd(today, -1)]]
    : [['This month', month, end(y, m)], ['Last month', `${lastEnd.slice(0, 7)}-01`, lastEnd], ['Last 90 days', addDaysYmd(today, -89), today], ['This year', `${y}-01-01`, `${y}-12-31`], ['Last year', `${y - 1}-01-01`, `${y - 1}-12-31`]];
};
const right = (c: ReportColumn) => c.type === 'money' || c.type === 'number';
const show = (c: ReportColumn, v: unknown) => {
  if (v === null || v === undefined || v === '') return '—';
  if (c.type === 'money') return money(v);
  if (c.type === 'number') return Number(v).toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (c.type === 'date') return formatDate(String(v));
  if (c.type === 'datetime') return formatDateTime(String(v));
  return c.key === 'status' ? statusText(String(v)) : String(v);
};

const Reports: React.FC<{ sub?: string }> = ({ sub }) => {
  const { departments } = useLists('departments');
  const [list, setList] = useState<ReportInfo[] | null>(null);
  const [period, setPeriod] = useState<[string, string]>(() => { const p = periods(false)[0]; return [p[1], p[2]]; });
  const [aheadPeriod, setAheadPeriod] = useState<[string, string]>(() => { const p = periods(true)[0]; return [p[1], p[2]]; });
  const [department, setDepartment] = useState('');
  const [result, setResult] = useState<ReportResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { apiService.getReports().then(setList).catch(e => { setList([]); toast.error(e.message); }); }, []);
  const info = list?.find(r => r.id === sub) || list?.[0], id = info?.id || '', ahead = !!info?.ahead;
  const [from, to] = ahead ? aheadPeriod : period, setDates = ahead ? setAheadPeriod : setPeriod;

  useEffect(() => {
    if (!id || !from || !to) return;
    let alive = true;
    setBusy(true);
    apiService.runReport(id, { from, to, department })
      .then(r => { if (alive) setResult(r); })
      .catch(e => { if (alive) { setResult(null); toast.error(e.message, { id: 'report' }); } })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [id, from, to, department]);
  const current = result?.id === id ? result : null;
  const { rows, th } = useSorted(current?.rows || [], (r, k) => r[k]);
  const paged = usePaged(rows);

  const print = async () => {
    if (!current) return;
    const cells = (r: Record<string, unknown>, tag: string, total = false) => current.columns.map((c, i) => html`<${raw(tag)} class="${right(c) ? 'right' : ''}">${total ? (c.total ? show(c, r[c.key]) : (i === 0 ? 'Total' : '')) : show(c, r[c.key])}</${raw(tag)}>`).join('');
    const ok = await printPaper({
      title: `${current.title} report`, heading: current.title, sub: `${info?.now ? formatDate(todayYmd()) : `${formatDate(current.from)} to ${formatDate(current.to)}`}${department ? `, ${department}` : ''}`, styles: '.right{text-align:right}',
      body: `<table><thead><tr>${current.columns.map(c => html`<th class="${right(c) ? 'right' : ''}">${c.label}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cells(r, 'td')}</tr>`).join('')}</tbody>${Object.keys(current.totals).length ? `<tfoot><tr>${cells(current.totals, 'th', true)}</tr></tfoot>` : ''}</table>`
    });
    if (!ok) toast.error('Allow pop-ups to print the report');
  };

  if (list && !list.length) return <Card><EmptyState icon="fa-chart-bar" title="No reports for you" hint="Your role does not include any of the data that reports are made of." /></Card>;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[15rem_minmax(0,1fr)] gap-5 items-start">
      <PageActions>
        <Button tone="secondary" icon="fa-print" disabled={!rows.length} onClick={print}>Print</Button>
        {can('data.export') && <Button icon="fa-file-csv" disabled={!rows.length} onClick={() => apiService.exportReport(id, { from, to, department }).catch(e => toast.error(e.message))}>CSV</Button>}
      </PageActions>
      <SectionNav label="Reports" sections={(list || []).map(r => ({ id: r.id, title: r.title, icon: ICON[r.id] || 'fa-chart-bar', group: r.group }))} value={id} onChange={v => go('reports', v)} />
      <div className="space-y-5 min-w-0">
        <Card>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            {!info?.now && <Field label="From"><input type="date" className={inputCls} value={from} max={to} onChange={e => setDates([e.target.value, to])} /></Field>}
            {!info?.now && <Field label="To"><input type="date" className={inputCls} value={to} min={from} onChange={e => setDates([from, e.target.value])} /></Field>}
            <Field label="Department"><select className={inputCls} value={department} onChange={e => setDepartment(e.target.value)}><option value="">All departments</option>{departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}</select></Field>
          </div>
          {!info?.now && <div className="flex flex-wrap gap-2 mt-4">
            {periods(ahead).map(([label, a, b]) => <Button key={label} size="sm" tone={a === from && b === to ? 'primary' : 'secondary'} aria-pressed={a === from && b === to} onClick={() => setDates([a, b])}>{label}</Button>)}
          </div>}
        </Card>
        <Card flush title={info?.title || 'Report'} actions={<span className="text-sm text-slate-500">{busy ? 'Loading…' : info?.hint}</span>}>
          {current && (
            <>
              <TableWrap label={current.title}>
                <table className={`data-table ${busy ? 'opacity-60' : ''}`}>
                  <thead><tr>{current.columns.map(c => th(c.key, c.label, right(c) ? 'num' : ''))}</tr></thead>
                  <tbody>
                    {paged.rows.map((r, i) => <tr key={i}>{current.columns.map(c => <td key={c.key} className={right(c) ? 'num whitespace-nowrap' : ''}>{show(c, r[c.key])}</td>)}</tr>)}
                    {!rows.length && <EmptyRow span={current.columns.length} icon="fa-chart-bar" title={info?.now ? 'Nothing to show' : 'Nothing in this period'} hint={info?.now ? undefined : 'Choose other dates or another department.'} />}
                  </tbody>
                  {!!rows.length && !!Object.keys(current.totals).length && (
                    <tfoot><tr className="font-semibold text-slate-800">{current.columns.map((c, i) => <td key={c.key} data-label={c.label} className={right(c) ? 'num whitespace-nowrap' : ''}>{c.total ? show(c, current.totals[c.key]) : (i === 0 ? 'Total' : '')}</td>)}</tr></tfoot>
                  )}
                </table>
              </TableWrap>
              {paged.pager}
              {rows.length > 0 && <p className="px-5 py-3 border-t border-slate-100 text-xs text-slate-500">{plural(rows.length, 'row')}</p>}
            </>
          )}
        </Card>
      </div>
    </div>
  );
};
export default Reports;

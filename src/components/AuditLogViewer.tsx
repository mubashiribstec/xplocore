import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { AuditLogEntry, User } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { formatDate, formatDateTime } from '../lib/dates.ts';
import { statusText } from '../lib/text.ts';
import { TAB_BY_ID, mayOpen } from '../nav.ts';
import { go } from '../lib/route.ts';
import { useLatest } from '../lib/useLatest.ts';
import { Button, Card, EmptyRow, Field, Pager, PageActions, SearchBox, TableWrap, inputCls } from './ui.tsx';

/** What a table holds, and the screen that shows it. */
const TABLES: Record<string, [string, string?]> = {
  users: ['Account', 'user-mgmt'], roles: ['Role', 'roles'], employees: ['Staff', 'employees'], departments: ['Department', 'departments'], attendance: ['Attendance', 'attendance'], attendance_delete_requests: ['Attendance request', 'attendance'],
  leave_requests: ['Leave', 'leaves'], leave_balances: ['Leave days', 'leaves'], salary_history: ['Payslip', 'salaries'], salary_increments: ['Salary change', 'salaries'], loans: ['Advance or loan', 'salaries'], employee_documents: ['Document', 'employees'], notifications: ['Message', 'employees'],
  items: ['Asset', 'items'], item_documents: ['Asset paper', 'items'], kits: ['Kit', 'kits'], movements: ['Movement', 'movements'], maintenance_logs: ['Maintenance', 'maintenance'], gate_passes: ['Gate pass', 'gate_pass'], budgets: ['Budget', 'budgets'], suppliers: ['Supplier', 'suppliers'],
  licenses: ['Software licence', 'licenses'], requests: ['Request', 'home'], stock_checks: ['Stock check', 'items'], announcements: ['Announcement', 'announcements'], holidays: ['Holiday', 'lists'], shifts: ['Shift', 'lists'], lookup_options: ['List entry', 'lists'],
  custom_fields: ['Own field', 'lists'], letter_templates: ['Letter', 'lists'], salary_components: ['Allowance or deduction', 'lists'], settings: ['Settings', 'settings'], backup: ['Backup', 'settings'], system: ['System', 'system-health']
};
const ACTIONS: Record<string, string> = {
  CREATE: 'added', UPDATE: 'changed', DELETE: 'deleted', LOGIN: 'signed in', 'LOGIN-FAILED': 'failed sign-in', LOGOUT: 'signed out', PASSWORD: 'password', APPROVED: 'approved', REJECTED: 'rejected', CANCELLED: 'cancelled', PAY: 'paid', INCREMENT: 'salary changed',
  'CHECK-IN': 'checked in', 'CHECK-OUT': 'checked out', ASSIGN: 'handed out', RETURN: 'returned', RECEIVE: 'received', DISPOSE: 'sold or scrapped', IMPORT: 'imported', EXPORT: 'downloaded', RESET: 'reset', RESTORE: 'restored', CLOSE: 'closed'
};
const RED = new Set(['DELETE', 'REJECTED', 'RESET', 'RESTORE', 'DISPOSE', 'LOGIN-FAILED']);
const show = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return 'empty';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object') return JSON.stringify(v);
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? formatDate(s) : s;
};
const field = (k: string) => statusText(k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_id$/, ''));

const Details: React.FC<{ entry: AuditLogEntry }> = ({ entry }) => {
  const [all, setAll] = useState(false);
  const d = entry.details;
  if (!d) return <span className="text-slate-500">—</span>;
  if (typeof d === 'string') return <span className="break-words">{d}</span>;
  const lines: [string, React.ReactNode][] = d.changes
    ? Object.entries(d.changes as Record<string, [unknown, unknown]>).map(([k, [a, b]]) => [k, <><s className="text-slate-500 decoration-slate-400">{show(a)}</s> <i className="fas fa-arrow-right text-[9px] text-slate-500 mx-1" role="img" aria-label="to"></i> <span className="font-semibold">{show(b)}</span></>])
    : Object.entries((d.created || d.deleted || d) as Record<string, unknown>).filter(([k]) => k !== 'id').map(([k, v]) => [k, show(v)]);
  if (!lines.length) return <span className="text-slate-500">—</span>;
  const more = lines.length - 4;
  return (
    <>
      <ul className="space-y-0.5">{(all ? lines : lines.slice(0, more > 1 ? 4 : 5)).map(([k, v]) => <li key={k} className="break-words"><span className="text-slate-500">{field(k)}:</span> {v}</li>)}</ul>
      {more > 1 && <button type="button" onClick={() => setAll(a => !a)} className="text-xs font-semibold text-primary-700 hover:underline mt-1">{all ? 'Show less' : `${more} more`}</button>}
    </>
  );
};

const SIZE = 50;
const NONE = { search: '', table: '', user: '', action: '', from: '', to: '' };

const AuditLogViewer: React.FC = () => {
  const [f, setF] = useState(NONE);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ data: AuditLogEntry[]; total: number } | null>(null);
  const [people, setPeople] = useState<User[]>([]);
  useEffect(() => { apiService.getDirectory().then(setPeople).catch(() => {}); }, []);
  const latest = useLatest();
  const load = useCallback(async () => {
    try { const r = await latest(apiService.getAuditLogs({ ...f, page, limit: SIZE })); if (r) setData(r); }
    catch (e: any) { toast.error(e.message || 'Could not load the audit log', { id: 'audit' }); }
  }, [f, page, latest]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);     // wait until typing stops
  const set = (patch: Partial<typeof NONE>) => { setF(p => ({ ...p, ...patch })); setPage(1); };
  const filtered = Object.values(f).some(Boolean);
  const exportCsv = async () => { try { await apiService.exportCsv('audit_logs'); toast.success('Downloaded'); } catch (e: any) { toast.error(e.message || 'Could not download'); } };

  return (
    <Card flush>
      {can('data.export') && <PageActions><Button tone="secondary" icon="fa-file-csv" onClick={exportCsv}>Download</Button></PageActions>}
      <div className="p-4 border-b border-slate-100 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 items-end">
        <Field label="Search" className="col-span-2 md:col-span-1"><SearchBox className="w-full" value={f.search} onChange={search => set({ search })} label="Search the audit log" placeholder="Text, number…" /></Field>
        <Field label="Who"><select className={inputCls} value={f.user} onChange={e => set({ user: e.target.value })}><option value="">Everyone</option>{people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
        <Field label="What"><select className={inputCls} value={f.table} onChange={e => set({ table: e.target.value })}><option value="">Everything</option>{Object.entries(TABLES).sort((a, b) => a[1][0].localeCompare(b[1][0])).map(([t, [l]]) => <option key={t} value={t}>{l}</option>)}</select></Field>
        <Field label="Action"><select className={inputCls} value={f.action} onChange={e => set({ action: e.target.value })}><option value="">Any</option>{Object.entries(ACTIONS).map(([a, l]) => <option key={a} value={a}>{statusText(l)}</option>)}</select></Field>
        <Field label="From"><input type="date" className={inputCls} value={f.from} max={f.to || undefined} onChange={e => set({ from: e.target.value })} /></Field>
        <Field label="To"><input type="date" className={inputCls} value={f.to} min={f.from || undefined} onChange={e => set({ to: e.target.value })} /></Field>
      </div>
      <TableWrap label="Audit log">
        <table className="data-table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
          <tbody>
            {data?.data.map(e => {
              const [what, tab] = TABLES[e.table_name] || [statusText(e.table_name)];
              const open = tab && mayOpen(TAB_BY_ID[tab]) && e.action !== 'DELETE';
              const direct = e.table_name === 'items' || e.table_name === 'employees';
              return (
                <tr key={e.id}>
                  <td className="whitespace-nowrap align-top">{formatDateTime(e.timestamp)}</td>
                  <td className="align-top"><span className="font-semibold text-slate-800">{e.user_name || (e.user_id === 'SYSTEM' ? 'System' : e.user_id)}</span>{e.ip && <span className="block text-xs text-slate-500">{e.ip}</span>}</td>
                  <td className="align-top"><span>{what} <span className={`font-semibold ${RED.has(e.action) ? 'text-rose-700' : 'text-slate-800'}`}>{ACTIONS[e.action] || statusText(e.action).toLowerCase()}</span></span>
                    {e.record_id && (open ? <button type="button" onClick={() => go(tab!, direct ? e.record_id : '')} className="block text-xs text-primary-700 hover:underline break-all text-left">{e.record_id}</button> : <span className="block text-xs text-slate-500 break-all">{e.record_id}</span>)}
                  </td>
                  <td className="align-top min-w-64"><Details entry={e} /></td>
                </tr>
              );
            })}
            {data && !data.data.length && <EmptyRow span={4} icon="fa-clipboard-list" title="No entries" hint={filtered ? 'Nothing matches these filters.' : undefined} />}
          </tbody>
        </table>
      </TableWrap>
      {data && <Pager page={page} pageSize={SIZE} total={data.total} onPage={setPage} />}
    </Card>
  );
};
export default AuditLogViewer;

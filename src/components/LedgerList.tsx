import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Movement } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDateTime } from '../lib/dates.ts';
import { can } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { Button, Card, EmptyRow, PageActions, Pager, SearchBox, StatusBadge, TableWrap, inputCls } from './ui.tsx';

const PAGE = 50;
/** Asset movements, loaded one page at a time so the list stays fast however long it gets. */
const LedgerList: React.FC = () => {
  const [q, setQ] = useState({ search: '', from: '', to: '', page: 1 });
  const [res, setRes] = useState<{ data: Movement[]; total: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      const { page, ...params } = q;
      apiService.getPaginated<Movement>('movements', page, PAGE, params).then(r => { if (alive) setRes(r); }).catch(e => { if (alive) toast.error(e.message, { id: 'ledger' }); });
    }, q.search ? 250 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  const set = (patch: Partial<typeof q>) => setQ(prev => ({ ...prev, page: 1, ...patch }));
  return (
    <div className="space-y-5">
      {can('data.export') && <PageActions><Button tone="secondary" icon="fa-file-csv" onClick={() => apiService.exportCsv('movements').catch(e => toast.error(e.message))}>Export</Button></PageActions>}
      <div className="flex flex-wrap items-center gap-3">
        <SearchBox value={q.search} onChange={search => set({ search })} label="Search movements" placeholder="Asset, person, department…" />
        <label className="flex items-center gap-2 text-sm text-slate-600">From<input type="date" max={q.to || undefined} className={`${inputCls} !w-auto`} value={q.from} onChange={e => set({ from: e.target.value })} /></label>
        <label className="flex items-center gap-2 text-sm text-slate-600">to<input type="date" min={q.from || undefined} className={`${inputCls} !w-auto`} value={q.to} onChange={e => set({ to: e.target.value })} /></label>
      </div>
      <Card flush>
      <TableWrap>
        <table className="data-table">
          <thead><tr><th>When</th><th data-main>Asset</th><th>From</th><th>To</th><th>What happened</th><th>Note</th></tr></thead>
          <tbody>
            {res?.data.map(m => (
              <tr key={m.id}>
                <td className="whitespace-nowrap">{formatDateTime(m.date)}</td><td>{m.item_id && can('inv.view') ? <button type="button" className="text-left font-semibold text-slate-800 hover:text-primary-700" onClick={() => go('items', m.item_id)}>{m.item}</button> : <span className="font-semibold text-slate-800">{m.item}</span>}{m.item_id && <span className="block text-xs text-slate-500">{m.item_id}</span>}</td>
                <td>{m.from || '—'}</td><td>{m.to || m.employee || '—'}</td><td><StatusBadge status={m.status} /></td><td>{m.note || '—'}</td>
              </tr>
            ))}
            {res && !res.data.length && <EmptyRow span={6} icon="fa-exchange-alt" title="No movements found" hint="Every purchase, assignment, return and sale is recorded here." />}
          </tbody>
        </table>
      </TableWrap>
      <Pager page={q.page} pageSize={PAGE} total={res?.total || 0} onPage={p => setQ({ ...q, page: p })} />
      </Card>
    </div>
  );
};
export default LedgerList;

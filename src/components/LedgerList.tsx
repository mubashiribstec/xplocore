import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Movement } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDateTime } from '../lib/dates.ts';
import { Button, Card, EmptyRow, PageActions, Pager, StatusBadge, TableWrap, inputCls } from './ui.tsx';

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
    <Card flush>
      <PageActions><Button tone="secondary" icon="fa-file-csv" onClick={() => apiService.exportCsv('movements').catch(e => toast.error(e.message))}>Export</Button></PageActions>
      <div className="p-4 flex flex-col sm:flex-row gap-3 border-b border-slate-100">
        <input type="search" aria-label="Search movements" placeholder="Search asset, person, department or status" className={inputCls} value={q.search} onChange={e => set({ search: e.target.value })} />
        <input type="date" aria-label="From date" className={`${inputCls} sm:w-44`} value={q.from} onChange={e => set({ from: e.target.value })} />
        <input type="date" aria-label="To date" className={`${inputCls} sm:w-44`} value={q.to} onChange={e => set({ to: e.target.value })} />
      </div>
      <TableWrap>
        <table className="data-table">
          <thead><tr><th>When</th><th>Asset</th><th>From</th><th>To</th><th>What happened</th><th>Note</th></tr></thead>
          <tbody>
            {res?.data.map(m => (
              <tr key={m.id}>
                <td className="whitespace-nowrap">{formatDateTime(m.date)}</td><td className="font-semibold text-slate-800">{m.item}</td>
                <td>{m.from || '—'}</td><td>{m.to || m.employee || '—'}</td><td><StatusBadge status={m.status} /></td><td>{m.note || '—'}</td>
              </tr>
            ))}
            {res && !res.data.length && <EmptyRow span={6} icon="fa-exchange-alt" title="No movements found" hint="Every purchase, assignment, return and sale is recorded here." />}
          </tbody>
        </table>
      </TableWrap>
      <Pager page={q.page} pageSize={PAGE} total={res?.total || 0} onPage={p => setQ({ ...q, page: p })} />
    </Card>
  );
};
export default LedgerList;

import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { GatePassRecord } from '../types.ts';
import { apiService } from '../api.ts';
import { formatClock, formatDate, formatDateTime, todayYmd, toYmd } from '../lib/dates.ts';
import { printGatePass } from '../lib/papers.ts';
import { can } from '../lib/permissions.ts';
import { dropSub, go } from '../lib/route.ts';
import { failed, useLists, useRemove, useStore } from '../lib/store.tsx';
import { matchesSearch } from '../lib/text.ts';
import GatePassForm from './GatePassForm.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, Menu, PageActions, SearchBox, StatusBadge, TableWrap, Tabs, usePaged, useSorted } from './ui.tsx';

const outside = (p: GatePassRecord) => p.type === 'OUT' && p.status === 'OPEN';
const late = (p: GatePassRecord) => outside(p) && !!p.expectedReturn && toYmd(p.expectedReturn) < todayYmd();

/** What leaves the building, who has it, and what should be back by now. */
const GatePasses: React.FC<{ sub?: string }> = ({ sub }) => {
  const { gate_passes: passes, ready } = useLists('gate_passes', 'items'), { changed } = useStore(), remove = useRemove('gate_passes');
  const [show, setShow] = useState<'outside' | 'late' | 'all'>('outside'), [search, setSearch] = useState(''), [form, setForm] = useState<{ pass?: GatePassRecord } | null>(null);
  const manage = can('inv.move'), nLate = passes.filter(late).length;
  const list = passes.filter(p => (show === 'all' || (show === 'late' ? late(p) : outside(p))) && matchesSearch(search, [p.id, p.itemName, p.itemId, p.personName, p.contact, p.reason]));
  const { rows, th } = useSorted(list, (p, k) => (p as any)[k], 'date', true), paged = usePaged(rows);
  useEffect(() => { if (sub && ready) { const p = passes.find(x => x.id === sub); if (p) { setShow('all'); setSearch(p.id); } else toast.error(`Gate pass ${sub} was not found`); dropSub(); } }, [sub, ready]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the address changes
  const back = async (p: GatePassRecord) => { try { await apiService.closeGatePass(p.id); toast.success(`${p.itemName} is back`); await changed('gate_passes'); } catch (e) { failed(e); } };
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      <PageActions>
        {manage && <Button icon="fa-plus" onClick={() => setForm({})}>New gate pass</Button>}
        {can('data.export') && <Menu label="More" items={[{ label: 'Export as CSV', icon: 'fa-file-csv', onClick: () => { apiService.exportCsv('gate_passes').catch(failed); } }]} />}
      </PageActions>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs<'outside' | 'late' | 'all'> label="Gate passes" value={show} onChange={setShow} options={[{ value: 'outside', label: `Outside now (${passes.filter(outside).length})` }, { value: 'late', label: 'Late', count: nLate }, { value: 'all', label: 'All' }]} />
        <SearchBox value={search} onChange={setSearch} label="Search gate passes" placeholder="Asset, person, reason…" />
      </div>
      <Card flush>
        <TableWrap label="Gate passes">
          <table className="data-table">
            <thead><tr>{th('itemName', 'Asset')}{th('type', 'Direction')}{th('date', 'Date')}{th('personName', 'Person')}{th('reason', 'Reason')}{th('expectedReturn', 'Back')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(p => (
                <tr key={p.id}>
                  <td><span className="font-semibold text-slate-800">{p.itemName}</span><span className="block text-xs text-slate-500">{p.id}</span></td>
                  <td><StatusBadge status={p.type} label={p.type === 'OUT' ? 'Out' : 'In'} /></td>
                  <td className="whitespace-nowrap">{formatDate(p.date)}{p.time ? <span className="block text-xs text-slate-500">{formatClock(p.time)}</span> : null}</td>
                  <td>{p.personName}{p.contact && <span className="block text-xs text-slate-500">{p.contact}</span>}</td><td className="sm:max-w-64">{p.reason}</td>
                  <td className="whitespace-nowrap">{p.type === 'IN' ? '—' : p.returned_at ? formatDateTime(p.returned_at) : p.status === 'CLOSED' ? 'Yes' : p.expectedReturn ? <span className={late(p) ? 'text-rose-700 font-semibold' : ''}>{late(p) ? 'Late, due ' : 'Due '}{formatDate(p.expectedReturn)}</span> : 'Open'}</td>
                  <td className="text-right"><span className="inline-flex gap-2">
                    {manage && outside(p) && <Button size="sm" tone="secondary" onClick={() => back(p)}>It is back</Button>}
                    <Menu label={`Actions for ${p.id}`} items={[
                      { label: 'Print', icon: 'fa-print', onClick: async () => { if (!await printGatePass(p)) toast.error('Allow pop-ups for this page to print'); } }, { label: 'Edit', icon: 'fa-pen', hidden: !manage, onClick: () => setForm({ pass: p }) },
                      { label: 'Show the asset', icon: 'fa-cube', hidden: !can('inv.view'), onClick: () => go('items', p.itemId) }, { label: 'Delete', icon: 'fa-trash', tone: 'danger', divider: true, hidden: !manage, onClick: () => { remove(p.id, `gate pass ${p.id}`); } }
                    ]} />
                  </span></td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={7} icon="fa-ticket" title={search ? 'Nothing found' : show === 'all' ? 'No gate passes yet' : show === 'late' ? 'Nothing is late' : 'Nothing is outside'} hint={search || show !== 'all' ? undefined : 'Write one when an asset leaves the building, for example for a repair or an event.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {form && <GatePassForm pass={form.pass} onClose={() => setForm(null)} />}
    </div>
  );
};
export default GatePasses;

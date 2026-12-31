import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { InventoryItem, MaintenanceLog } from '../types.ts';
import { apiService } from '../api.ts';
import { addDaysYmd, formatDate, monthKey, todayYmd, toYmd } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { can } from '../lib/permissions.ts';
import { dropSub, go } from '../lib/route.ts';
import { isGone } from '../lib/stock.ts';
import { failed, useLists, useRemove } from '../lib/store.tsx';
import { matchesSearch, plural } from '../lib/text.ts';
import { useAssetActions } from './AssetActions.tsx';
import TicketForm, { underRepair } from './TicketForm.tsx';
import { Button, Card, EmptyRow, Menu, PageActions, SearchBox, Stat, StatusBadge, TableWrap, Tabs, money, usePaged, useSorted } from './ui.tsx';
import PageSkeleton from './Skeleton.tsx';

type Show = 'all' | 'OPEN' | 'PENDING' | 'late' | 'done';
export const isLate = (t: MaintenanceLog) => underRepair(t) && !!t.due_on && toYmd(t.due_on) < todayYmd();
const words = (t: MaintenanceLog) => ({ OPEN: 'Waiting', PENDING: 'In repair', FIXED: 'Repaired', CLOSED: 'No repair needed', SCRAPPED: 'Scrapped' }[t.status]);
export const TicketBadge: React.FC<{ ticket: MaintenanceLog }> = ({ ticket }) => <StatusBadge status={ticket.status} label={words(ticket)} />;

const Tickets: React.FC<{ tickets: MaintenanceLog[]; items: InventoryItem[]; onEdit: (t: MaintenanceLog, status?: MaintenanceLog['status']) => void }> = ({ tickets, items, onEdit }) => {
  const [show, setShow] = useState<Show>(() => (tickets.some(underRepair) ? 'all' : 'done')), [search, setSearch] = useState('');
  const names = useMemo(() => new Map(items.map(i => [i.id, i.name])), [items]), remove = useRemove('maintenance_logs');
  const open = tickets.filter(underRepair), late = open.filter(isLate), year = todayYmd().slice(0, 4);
  const list = tickets.filter(t => (show === 'all' ? underRepair(t) : show === 'done' ? !underRepair(t) : show === 'late' ? isLate(t) : t.status === show)
    && matchesSearch(search, [t.id, t.itemId, names.get(t.itemId), t.issueType, labelOf('ISSUE_TYPE', t.issueType), t.description, t.vendor, t.holder_name]));
  const { rows, th } = useSorted(list, (t, k) => (k === 'name' ? names.get(t.itemId) || t.itemId : k === 'cost' ? Number(t.cost) || 0 : (t as any)[k]), 'startDate', true), paged = usePaged(rows);
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Waiting" value={open.filter(t => t.status === 'OPEN').length} active={show === 'OPEN'} onClick={() => setShow(show === 'OPEN' ? 'all' : 'OPEN')} />
        <Stat label="In repair" value={open.filter(t => t.status === 'PENDING').length} active={show === 'PENDING'} onClick={() => setShow(show === 'PENDING' ? 'all' : 'PENDING')} />
        <Stat label="Late" value={late.length} active={show === 'late'} onClick={() => setShow(show === 'late' ? 'all' : 'late')} />
        {can('inv.costs') ? <Stat label={`Repair costs ${year}`} value={money(tickets.filter(t => monthKey(t.startDate).startsWith(year)).reduce((s, t) => s + (Number(t.cost) || 0), 0))} /> : <Stat label={`Repaired ${year}`} value={tickets.filter(t => t.status === 'FIXED' && monthKey(t.startDate).startsWith(year)).length} />}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs label="Tickets" value={show === 'done' ? 'done' : 'all'} onChange={v => setShow(v)} options={[{ value: 'all', label: `Open (${open.length})` }, { value: 'done', label: `Closed (${tickets.length - open.length})` }]} />
        <SearchBox value={search} onChange={setSearch} label="Search tickets" placeholder="Asset, fault, workshop…" />
      </div>
      <Card flush>
        <TableWrap label="Tickets">
          <table className="data-table">
            <thead><tr>{th('name', 'Asset')}{th('issueType', 'Fault')}{th('status', 'State')}{th('vendor', 'Repaired by')}{th('startDate', 'Reported')}{th('due_on', show === 'done' ? 'Closed' : 'Ready on')}{can('inv.costs') && th('cost', 'Cost', 'num')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(t => (
                <tr key={t.id}>
                  <td><button type="button" onClick={() => onEdit(t)} className="text-left font-semibold text-slate-800 hover:text-primary-700">{names.get(t.itemId) || t.itemId}</button><span className="block text-xs text-slate-500">{t.id}{t.holder_name ? ` · was with ${t.holder_name}` : ''}</span></td>
                  <td>{labelOf('ISSUE_TYPE', t.issueType)}<span className="block text-xs text-slate-500 sm:max-w-72 sm:truncate">{t.resolution || t.description}</span></td>
                  <td><TicketBadge ticket={t} />{t.still_used && underRepair(t) && <span className="block text-xs text-slate-500 mt-1">Still in use</span>}</td>
                  <td>{t.vendor || '—'}</td><td className="whitespace-nowrap">{formatDate(t.startDate)}</td>
                  <td className={`whitespace-nowrap ${isLate(t) ? 'text-rose-700 font-semibold' : ''}`}>{show === 'done' ? formatDate(t.resolved_at) : <>{formatDate(t.due_on)}{isLate(t) && <span className="block text-xs">Late</span>}</>}</td>
                  {can('inv.costs') && <td className="num">{Number(t.cost) ? money(t.cost) : '—'}</td>}
                  <td className="text-right"><span className="inline-flex gap-2">
                    {underRepair(t) && <Button size="sm" tone="secondary" onClick={() => onEdit(t, 'FIXED')}>Repaired</Button>}
                    <Menu label={`Actions for ${t.id}`} items={[
                      { label: 'Open', icon: 'fa-pen', onClick: () => onEdit(t) }, { label: 'It is in the workshop', icon: 'fa-screwdriver-wrench', hidden: t.status !== 'OPEN', onClick: () => onEdit(t, 'PENDING') },
                      { label: 'Cannot be repaired', icon: 'fa-trash-can', hidden: !underRepair(t), onClick: () => onEdit(t, 'SCRAPPED') }, { label: 'Show the asset', icon: 'fa-cube', hidden: !can('inv.view') || !names.has(t.itemId), onClick: () => go('items', t.itemId) },
                      { label: 'Delete', icon: 'fa-trash', tone: 'danger', divider: true, onClick: () => { remove(t.id, `ticket ${t.id}`, underRepair(t) ? 'The asset can be used again afterwards. To keep the history, close the ticket instead.' : 'It disappears from the history of the asset.'); } }
                    ]} />
                  </span></td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={8} icon="fa-screwdriver-wrench" title={search ? 'Nothing found' : show === 'done' ? 'No closed tickets yet' : 'Nothing is broken'} hint={search || show === 'done' ? undefined : 'A ticket is opened when a fault is reported or an asset comes back damaged.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
    </>
  );
};

/** Assets that need a regular service, the most urgent first. */
const Services: React.FC<{ items: InventoryItem[] }> = ({ items }) => {
  const [search, setSearch] = useState(''), { run, menu, dialogs } = useAssetActions();
  const due = items.filter(i => !isGone(i) && (i.next_maintenance || i.service_months)), today = todayYmd(), soon = addDaysYmd(today, 30);
  const { rows, th } = useSorted(due.filter(i => matchesSearch(search, [i.name, i.id, i.serial, i.assignedTo, i.location, i.category])), (i, k) => (i as any)[k], 'next_maintenance'), paged = usePaged(rows);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3"><SearchBox value={search} onChange={setSearch} label="Search services" placeholder="Asset, person, place…" /><p className="text-sm text-slate-600">Set how often an asset is serviced in its form, or for many at once in the register.</p></div>
      <Card flush>
        <TableWrap label="Services">
          <table className="data-table">
            <thead><tr>{th('name', 'Asset')}{th('assignedTo', 'Where')}{th('service_months', 'Every')}{th('next_maintenance', 'Next service')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(i => { const day = toYmd(i.next_maintenance); return (
                <tr key={i.id}>
                  <td><button type="button" onClick={() => go('items', i.id)} className="text-left font-semibold text-slate-800 hover:text-primary-700">{i.name}</button><span className="block text-xs text-slate-500">{i.id}</span></td>
                  <td>{i.assignedTo || i.location || 'In stock'}</td><td>{i.service_months ? plural(i.service_months, 'month') : '—'}</td>
                  <td className="whitespace-nowrap">{day ? <span className={day < today ? 'text-rose-700 font-semibold' : day <= soon ? 'text-amber-800 font-semibold' : ''}>{formatDate(day)}{day < today ? ' · late' : ''}</span> : '—'}</td>
                  <td className="text-right"><span className="inline-flex gap-2"><Button size="sm" tone="secondary" onClick={() => run('serviced', i)}>Service done</Button><Menu label={`Actions for ${i.name}`} items={menu(i, 'serviced')} /></span></td>
                </tr>); })}
              {!rows.length && <EmptyRow span={5} icon="fa-clipboard-check" title={search ? 'Nothing found' : 'No regular services'} hint={search ? undefined : 'Useful for vehicles, air conditioners, fire extinguishers or printers.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {dialogs}
    </>
  );
};

/** Repairs and regular services. `sub` is a ticket number from the address. */
const Maintenance: React.FC<{ sub?: string }> = ({ sub }) => {
  const { maintenance_logs: tickets, items, ready } = useLists('maintenance_logs', 'items');
  const [part, setPart] = useState<'tickets' | 'services'>('tickets');
  const [form, setForm] = useState<{ ticket?: MaintenanceLog; status?: MaintenanceLog['status'] } | null>(null);
  useEffect(() => {
    if (!sub || !ready) return;
    if (sub === 'services') { setPart('services'); return; }
    const t = tickets.find(x => String(x.id) === sub);
    if (t) setForm({ ticket: t }); else { toast.error(`Ticket ${sub} was not found`); dropSub(); }
  }, [sub, ready]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the address changes
  const late = items.filter(i => !isGone(i) && i.next_maintenance && toYmd(i.next_maintenance) <= todayYmd()).length;
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      <PageActions>
        <Button icon="fa-plus" onClick={() => setForm({})}>Report a fault</Button>
        <Menu label="More" items={[{ label: 'Export as CSV', icon: 'fa-file-csv', hidden: !can('data.export'), onClick: () => { apiService.exportCsv('maintenance_logs').catch(failed); } }, { label: 'Kinds of fault', icon: 'fa-gear', hidden: !can('system.lists'), onClick: () => go('lists', 'issue-types') }]} />
      </PageActions>
      <Tabs<'tickets' | 'services'> label="Maintenance" value={part} onChange={setPart} options={[{ value: 'tickets', label: 'Repairs', icon: 'fa-screwdriver-wrench' }, { value: 'services', label: 'Regular services', icon: 'fa-clipboard-check', count: late }]} />
      {part === 'tickets' ? <Tickets tickets={tickets} items={items} onEdit={(ticket, status) => setForm({ ticket, status })} /> : <Services items={items} />}
      {form && <TicketForm ticket={form.ticket} status={form.status} onClose={() => { setForm(null); dropSub(); }} />}
    </div>
  );
};
export default Maintenance;

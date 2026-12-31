import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AssetRequest } from '../types.ts';
import { apiService } from '../api.ts';
import { formatAgo, formatDate, formatDateTime } from '../lib/dates.ts';
import { labelOf, optionsOf } from '../lib/lists.ts';
import { can, feature } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { isInStock } from '../lib/stock.ts';
import { failed, useLists, useStore } from '../lib/store.tsx';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { useLatest } from '../lib/useLatest.ts';
import { ReturnFields, blankReturn } from './AssetActions.tsx';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import { AssetPicker } from './Picker.tsx';
import { RequestBadge, requestTitle } from './requestText.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, Facts, Field, Menu, Notice, PageActions, Pager, SearchBox, StatusBadge, SubmitButton, TableWrap, Tabs, inputCls } from './ui.tsx';

type Action = 'assign' | 'repair' | 'return' | 'lost' | 'accept' | 'done' | 'reject';
const open = (r: AssetRequest) => r.status === 'PENDING' || r.status === 'ACCEPTED';
/** What can be done with a request, the most likely first. */
const choices = (r: AssetRequest): [Action, string, string][] => ([
  ['assign', 'Hand out something', 'The asset is assigned to the person'], ['repair', 'Open a repair ticket', 'The person is told when it is repaired'], ['return', 'Take it back', 'The asset goes into stock'], ['lost', 'Write it off as lost', 'It leaves the register'],
  ['accept', 'Work on it', 'The person is told that it was accepted'], ['done', r.kind === 'LOST' ? 'It was found' : 'It is done', 'Closes the request without changing the register'], ['reject', 'Decline', 'The person is told why']
] as [Action, string, string][]).filter(([a]) => ({
  assign: r.kind === 'ITEM' && can('inv.move') && !!r.employee_id, repair: r.kind === 'PROBLEM' && can('inv.maintenance') && feature('maintenance') && !(r.status === 'ACCEPTED' && r.result_id), return: r.kind === 'RETURN' && can('inv.move'),
  lost: r.kind === 'LOST' && can('inv.dispose'), accept: r.status === 'PENDING', done: true, reject: true
})[a]);

const HandleDialog: React.FC<{ request: AssetRequest; onClose: () => void; onDone: () => void }> = ({ request: r, onClose, onDone }) => {
  const { items } = useLists('items'), { changed } = useStore(), list = choices(r);
  const [action, setAction] = useState<Action>(list[0][0]), [f, setF] = useState({ item: '', note: '', issueType: optionsOf('ISSUE_TYPE')[0]?.[0] || '', vendor: '', due_on: '', still_used: false }), [back, setBack] = useState(blankReturn);
  // What fits the wish comes first, everything else in stock is still offered.
  const stock = useMemo(() => items.filter(i => isInStock(i) && !i.kit_parent_id).sort((a, b) => Number(b.category === r.category) - Number(a.category === r.category) || a.name.localeCompare(b.name)), [items, r.category]), fits = stock.filter(i => i.category === r.category).length;
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { assign: { item_id: f.item }, repair: { issueType: f.issueType, vendor: f.vendor, due_on: f.due_on || null, still_used: f.still_used, ...(r.item_id ? {} : { item_id: f.item }) }, return: { status: back.status, location: back.location, issueType: back.issueType }, lost: {}, accept: {}, done: {}, reject: {} }[action];
    try { await apiService.decideRequest(r.id, { action, ...body, note: action === 'return' ? back.note : f.note }); toast.success('Done. The person was told.'); await changed('items'); onDone(); } catch (err) { failed(err); }
  });
  const facts: [string, React.ReactNode][] = [['From', <>{r.person_name}{r.department && <span className="block text-xs font-normal text-slate-500">{r.department}</span>}</>], ['Asked', formatDateTime(r.created_at)], ...(r.item_id ? [['Asset', <>{r.item_name}<span className="block text-xs font-normal text-slate-500">{r.item_id}</span></>] as [string, React.ReactNode]] : []), ...(r.decision_note ? [['Answer so far', r.decision_note] as [string, React.ReactNode]] : [])];
  return (
    <Modal title={requestTitle(r)} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <Facts rows={facts} />
        {r.details && <p className="text-sm text-slate-800 whitespace-pre-line p-4 rounded-xl bg-slate-50 border border-slate-200">{r.details}</p>}
        {!open(r) ? <Notice>This request is closed: <RequestBadge status={r.status} /></Notice> : <>
          <Field label="What do you do?" hint={list.find(([a]) => a === action)?.[2]}><select className={inputCls} value={action} onChange={e => setAction(e.target.value as Action)}>{list.map(([a, l]) => <option key={a} value={a}>{l}</option>)}</select></Field>
          {action === 'assign' && <AssetPicker label="Asset to hand out" items={stock} value={f.item} required onChange={item => setF({ ...f, item })} hint={r.category ? `${fits} in stock of the category ${labelOf('ASSET_CATEGORY', r.category)}` : `${stock.length} in stock`} placeholder="Name, tag or serial number" />}
          {action === 'repair' && <>
            {!r.item_id && <AssetPicker label={`Which asset is it?${r.item_name ? ` (“${r.item_name}”)` : ''}`} items={items.filter(i => !i.is_kit && ['AVAILABLE', 'BACKUP', 'FAULTY', 'ASSIGNED', 'IN-USE'].includes(i.status))} value={f.item} required onChange={item => setF({ ...f, item })} placeholder="Name, tag, serial number or place" />}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <Field label="Kind of fault"><select className={inputCls} value={f.issueType} onChange={e => setF({ ...f, issueType: e.target.value })}>{optionsOf('ISSUE_TYPE').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <FormField def={{ key: 'vendor', label: 'Repaired by', type: 'text', max: 255 }} value={f.vendor} onChange={vendor => setF({ ...f, vendor })} />
              <FormField def={{ key: 'due_on', label: 'Should be ready on', type: 'date' }} value={f.due_on} onChange={due_on => setF({ ...f, due_on })} />
              <FormField def={{ key: 'still_used', label: 'It can still be used until then', type: 'bool', wide: true }} value={f.still_used} onChange={still_used => setF({ ...f, still_used })} />
            </div>
          </>}
          {action === 'return' ? <ReturnFields value={back} onChange={setBack} /> : <FormField def={{ key: 'note', label: action === 'reject' ? 'Why?' : 'Message to the person', type: 'area', rows: 2, max: 255, required: action === 'reject' }} value={f.note} onChange={note => setF({ ...f, note })} />}
          <SubmitButton busy={busy} tone={action === 'reject' || action === 'lost' ? 'danger' : 'primary'} icon="fa-check">{list.find(([a]) => a === action)?.[1]}</SubmitButton>
        </>}
      </form>
    </Modal>
  );
};

type Show = 'PENDING' | 'ACCEPTED' | 'DONE,REJECTED,CANCELLED';
const PAGE = 50;
/** What staff asked for. `sub` is a request number from an alert. */
const Requests: React.FC<{ sub?: string }> = ({ sub }) => {
  const [q, setQ] = useState<{ status: Show; search: string; page: number }>({ status: 'PENDING', search: '', page: 1 }), [res, setRes] = useState<{ data: AssetRequest[]; total: number } | null>(null), [counts, setCounts] = useState({ PENDING: 0, ACCEPTED: 0 }), [one, setOne] = useState<AssetRequest | null>(null);
  const latest = useLatest();
  const load = useCallback(async () => {
    try {
      const all = await latest(Promise.all([apiService.getPaginated<AssetRequest>('requests', q.page, PAGE, { status: q.status, search: q.search }), apiService.getPaginated('requests', 1, 1, { status: 'PENDING' }), apiService.getPaginated('requests', 1, 1, { status: 'ACCEPTED' })]));
      if (!all) return;
      const [list, a, b] = all;
      setRes(list); setCounts({ PENDING: a.total, ACCEPTED: b.total });
      window.dispatchEvent(new CustomEvent('xplocore:requests-loaded', { detail: { open: a.total } }));
    } catch (e) { setRes({ data: [], total: 0 }); failed(e); }
  }, [q, latest]);
  useEffect(() => { const t = setTimeout(load, q.search ? 250 : 0); return () => clearTimeout(t); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps -- load changes with q
  useEffect(() => {
    if (!sub) { setOne(null); return; }
    apiService.getById<AssetRequest>('requests', sub).then(setOne).catch(e => { failed(e); go('requests'); });
  }, [sub]);
  if (!res) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      {can('data.export') && <PageActions><Menu label="More" items={[{ label: 'Export as CSV', icon: 'fa-file-csv', onClick: () => { apiService.exportCsv('requests').catch(failed); } }]} /></PageActions>}
      <div className="flex flex-wrap items-center gap-3">
        <Tabs<Show> label="Requests" value={q.status} onChange={status => setQ({ ...q, status, page: 1 })} options={[{ value: 'PENDING', label: 'New', count: counts.PENDING }, { value: 'ACCEPTED', label: `Being worked on (${counts.ACCEPTED})` }, { value: 'DONE,REJECTED,CANCELLED', label: 'Closed' }]} />
        <SearchBox value={q.search} onChange={search => setQ({ ...q, search, page: 1 })} label="Search requests" placeholder="Person, asset, text…" />
      </div>
      <Card flush>
        <TableWrap label="Requests">
          <table className="data-table">
            <thead><tr><th>Request</th><th>From</th><th>Asked</th><th>State</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {res.data.map(r => (
                <tr key={r.id}>
                  <td><button type="button" onClick={() => go('requests', r.id)} className="text-left font-semibold text-slate-800 hover:text-primary-700">{requestTitle(r)}</button>{r.details && <span className="block text-xs text-slate-500 sm:max-w-96 sm:truncate">{r.details}</span>}</td>
                  <td>{r.person_name}{r.department && <span className="block text-xs text-slate-500">{r.department}</span>}</td><td className="whitespace-nowrap" title={formatDateTime(r.created_at)}>{open(r) ? formatAgo(r.created_at) : formatDate(r.created_at)}</td>
                  <td><span className="inline-flex flex-wrap gap-1.5"><RequestBadge status={r.status} />{r.urgency === 'HIGH' && open(r) && <StatusBadge status="FAULTY" label="Urgent" />}</span>{!open(r) && r.decision_note && <span className="block text-xs text-slate-500 mt-1 sm:max-w-64">{r.decision_note}</span>}</td>
                  <td className="text-right"><Button size="sm" tone="secondary" onClick={() => go('requests', r.id)}>{open(r) ? 'Handle' : 'Open'}</Button></td>
                </tr>
              ))}
              {!res.data.length && <EmptyRow span={5} icon="fa-inbox" title={q.search ? 'Nothing found' : q.status === 'PENDING' ? 'No new requests' : 'Nothing here'} hint={q.search || q.status !== 'PENDING' ? undefined : 'Staff can ask for equipment and report problems on their page “My assets”.'} />}
            </tbody>
          </table>
        </TableWrap>
        <Pager page={q.page} pageSize={PAGE} total={res.total} onPage={page => setQ({ ...q, page })} />
      </Card>
      {one && <HandleDialog key={one.id} request={one} onClose={() => go('requests')} onDone={() => { go('requests'); load(); }} />}
    </div>
  );
};
export default Requests;

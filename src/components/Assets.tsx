import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate } from '../lib/dates.ts';
import { tagOf } from '../lib/labels.ts';
import { labelOf } from '../lib/lists.ts';
import { can } from '../lib/permissions.ts';
import { go, useOpened } from '../lib/route.ts';
import { isGone, isInStock, isWithPerson } from '../lib/stock.ts';
import { failed, useLists, useStore } from '../lib/store.tsx';
import { matchesSearch, plural } from '../lib/text.ts';
import { useAssetActions } from './AssetActions.tsx';
import AssetForm from './AssetForm.tsx';
import AssetWindow from './AssetWindow.tsx';
import ImportDialog from './ImportDialog.tsx';
import ItemImage from './ItemImage.tsx';
import ScanDialog from './Scanner.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, Menu, PageActions, SearchBox, Stat, StatusBadge, TableWrap, inputCls, money, usePaged, useSorted } from './ui.tsx';

type Show = '' | 'stock' | 'people' | 'broken' | 'order';
const GROUPS: Record<Show, (i: InventoryItem) => boolean> = { '': () => true, stock: i => isInStock(i), people: i => isWithPerson(i), broken: i => i.status === ItemStatus.FAULTY, order: i => i.status === ItemStatus.PURCHASED };
const where = (i: InventoryItem) => i.assignedTo || i.location || '';
/** Addresses the list itself answers; every other one names an asset. */
const OF_THE_LIST = /^(new|scan|(show|category|department|location)\/.+)$/;
const unique = (items: InventoryItem[], key: 'category' | 'department' | 'location') => Array.from(new Set(items.map(i => i[key]).filter(Boolean))).sort((a, b) => a.localeCompare(b));

/** The asset register. `sub` is an asset tag from the address (an alert or a scanned label). */
const Assets: React.FC<{ sub?: string }> = ({ sub }) => {
  const { items, ready } = useLists('items'), { changed } = useStore();
  const [show, setShow] = useState<Show>(''), [search, setSearch] = useState(''), [f, setF] = useState({ category: '', department: '', location: '' });
  const [picked, setPicked] = useState<Set<string>>(new Set()), [dialog, setDialog] = useState<'new' | 'import' | 'scan' | null>(null);
  const { run, menu, first, label, allowed, dialogs } = useAssetActions(() => setPicked(new Set()));
  const register = useMemo(() => items.filter(i => !isGone(i)), [items]);
  const list = useMemo(() => register.filter(i => GROUPS[show](i) && (!f.category || i.category === f.category) && (!f.department || i.department === f.department) && (!f.location || i.location === f.location)
    && matchesSearch(search, [i.name, i.id, i.serial, i.assignedTo, labelOf('ASSET_CATEGORY', i.category), i.model, i.location, i.department, i.supplier, i.custom])), [register, show, f, search]);
  const { rows, th } = useSorted(list, (i, k) => (k === 'where' ? where(i) : k === 'cost' ? Number(i.cost) || 0 : (i as any)[k]), 'name'), paged = usePaged(rows);
  useEffect(() => { setPicked(new Set()); }, [show, f, search]);
  useOpened(sub, s => {
    const [kind, ...rest] = s.split('/'), value = rest.join('/');
    if (s === 'scan') setDialog('scan');
    else if (s === 'new') { if (can(['inv.manage', 'inv.procure'])) setDialog('new'); }
    else if (kind === 'show' && value in GROUPS) setShow(value as Show);          // a number or a bar on the overview
    else if (value && kind in f) setF({ category: '', department: '', location: '', [kind]: value });
    else return false;
  });
  const chosen = useMemo(() => register.filter(i => picked.has(i.id)), [register, picked]);
  const toggle = (ids: string[], on: boolean) => setPicked(p => { const n = new Set(p); ids.forEach(id => (on ? n.add(id) : n.delete(id))); return n; });
  const found = (code: string) => {
    const tag = tagOf(code).toLowerCase(), i = items.find(x => x.id.toLowerCase() === tag) || items.find(x => (x.serial || '').toLowerCase() === tag);
    if (i) { setDialog(null); setTimeout(() => go('items', i.id)); } else toast.error(`No asset with the tag or serial number ${tagOf(code)}`, { id: 'scan' });
  };
  const count = (s: Show) => register.filter(i => !i.is_kit && GROUPS[s](i)).length, prices = can('inv.costs'), page = paged.rows.map(i => i.id), all = page.length > 0 && page.every(id => picked.has(id));
  const stat = (s: Show, name: string) => <Stat label={name} value={count(s)} active={show === s} onClick={() => setShow(show === s ? '' : s)} />;
  const filter = (k: keyof typeof f, name: string) => { const options = unique(register, k); return options.length > 1 && <select aria-label={name} className={`${inputCls} !w-auto max-w-full`} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })}><option value="">{name}: all</option>{options.map(o => <option key={o} value={o}>{k === 'category' ? labelOf('ASSET_CATEGORY', o) : o}</option>)}</select>; };
  /** Actions for all chosen assets; only what is possible for every one of them. */
  const bulk = (['receive', 'assign', 'return', 'many', 'labels', 'dispose'] as const).filter(k => chosen.length && chosen.every(i => allowed(k, i)) && !(k === 'dispose' && chosen.some(i => i.is_kit)));
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      <PageActions>
        <Button tone="secondary" icon="fa-qrcode" onClick={() => setDialog('scan')}>Scan</Button>
        {can(['inv.manage', 'inv.procure']) && <Button icon="fa-plus" onClick={() => setDialog('new')}>{can('inv.manage') ? 'New asset' : 'New order'}</Button>}
        <Menu label="More" items={[
          { label: 'Import from Excel or CSV', icon: 'fa-file-import', onClick: () => setDialog('import'), hidden: !(can('inv.manage') && can('data.import')) },
          { label: 'Export as CSV', icon: 'fa-file-csv', onClick: () => { apiService.exportCsv('items').catch(failed); }, hidden: !can('data.export') },
          { label: 'Print labels of this list', icon: 'fa-qrcode', onClick: () => (rows.length > 480 ? toast.error('Choose fewer than 480 assets') : run('labels', rows)), hidden: !rows.length },
          { label: 'Categories and own fields', icon: 'fa-gear', onClick: () => go('lists', 'asset-categories'), hidden: !can('system.lists'), divider: true }
        ]} />
      </PageActions>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{stat('stock', 'In stock')}{stat('people', 'With staff')}{stat('broken', 'Out of order')}{stat('order', 'On order')}</div>
      <div className="flex flex-wrap items-center gap-3">
        <SearchBox value={search} onChange={setSearch} label="Search assets" placeholder="Name, tag, serial number, person…" className="w-full sm:w-80" />
        {filter('category', 'Category')}{filter('department', 'Department')}{filter('location', 'Location')}
        {(show || search || f.category || f.department || f.location) && <Button size="sm" tone="secondary" icon="fa-xmark" onClick={() => { setShow(''); setSearch(''); setF({ category: '', department: '', location: '' }); }}>Show all</Button>}
      </div>
      {chosen.length > 0 && (
        <div className="sticky top-20 z-20 flex flex-wrap items-center gap-2 px-4 py-3 rounded-xl border border-primary-200 bg-primary-50 shadow-sm" role="region" aria-label="Chosen assets">
          <span className="text-sm font-semibold text-slate-800 mr-2">{plural(chosen.length, 'asset')} chosen</span>
          {bulk.map(k => <Button key={k} size="sm" tone="secondary" icon={label(k, chosen[0])[1]} onClick={() => (chosen.length > 200 && k !== 'labels' ? toast.error('Choose 200 assets at most') : run(k, chosen))}>{k === 'labels' ? 'Print labels' : k === 'assign' && chosen.some(isWithPerson) ? 'Hand over' : label(k, chosen[0])[0]}</Button>)}
          {!bulk.length && <span className="text-sm text-slate-600">Nothing can be done with all of these at once.</span>}
          {rows.length > page.length && picked.size < rows.length && <button type="button" className="text-sm font-semibold text-primary-700 hover:underline px-2" onClick={() => toggle(rows.map(i => i.id), true)}>Choose all {rows.length}</button>}
          <button type="button" className="text-sm font-semibold text-slate-700 hover:underline px-2 ml-auto" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}
      <Card flush>
        <TableWrap label="Assets">
          <table className="data-table">
            <thead><tr><th className="w-10"><input type="checkbox" aria-label="Choose all on this page" className="w-4 h-4 accent-primary-600 align-middle" checked={all} onChange={e => toggle(page, e.target.checked)} /></th>{th('name', 'Asset')}{th('category', 'Category')}{th('status', 'State')}{th('where', 'Where')}{th('department', 'Department')}{prices && th('cost', 'Price', 'num')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(i => { const step = first(i); return (
                <tr key={i.id} className={picked.has(i.id) ? 'bg-primary-50/50' : ''}>
                  <td><input type="checkbox" aria-label={`Choose ${i.name} ${i.id}`} className="w-4 h-4 accent-primary-600 align-middle" checked={picked.has(i.id)} onChange={e => toggle([i.id], e.target.checked)} /></td>
                  <td><button type="button" onClick={() => go('items', i.id)} className="flex items-center gap-3 text-left group">
                    <span className="w-10 h-10 shrink-0 rounded-lg bg-slate-100 text-slate-500 overflow-hidden flex items-center justify-center">{i.image ? <ItemImage itemId={i.id} image={i.image} className="w-full h-full object-cover" alt="" fallback={<i className="fas fa-cube" aria-hidden="true"></i>} /> : <i className={`fas ${i.is_kit ? 'fa-cubes-stacked' : 'fa-cube'}`} aria-hidden="true"></i>}</span>
                    <span><span className="block font-semibold text-slate-800 group-hover:text-primary-700">{i.name}</span><span className="block text-xs text-slate-500">{[i.id, i.serial, i.kit_parent_id && 'part of a kit'].filter(Boolean).join(' · ')}</span></span>
                  </button></td>
                  <td>{i.category ? labelOf('ASSET_CATEGORY', i.category) : '—'}</td><td><StatusBadge status={i.status} /></td>
                  <td>{where(i) || '—'}{i.assignedTo && i.assignmentDate && <span className="block text-xs text-slate-500">since {formatDate(i.assignmentDate)}</span>}</td><td>{i.department || '—'}</td>
                  {prices && <td className="num">{Number(i.cost) ? money(i.cost) : '—'}</td>}
                  <td className="text-right"><span className="inline-flex gap-2">{step && <Button size="sm" tone="secondary" onClick={() => run(step, i)}>{step === 'receive' ? 'Receive' : label(step, i)[0]}</Button>}<Menu label={`Actions for ${i.name}`} items={menu(i, step)} /></span></td>
                </tr>); })}
              {!rows.length && <EmptyRow span={8} icon="fa-cube" title={register.length ? 'No asset fits this search' : 'No assets yet'} hint={register.length ? undefined : 'Add the first one, or import a list from Excel.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
        <p className="px-5 py-3 border-t border-slate-100 text-xs text-slate-500">{plural(rows.length, 'asset')}{prices && rows.length > 0 && `, bought for ${money(rows.reduce((s, i) => s + (Number(i.cost) || 0), 0))}`}</p>
      </Card>

      {sub && !OF_THE_LIST.test(sub) && <AssetWindow key={sub} id={sub} onClose={() => go('items')} />}
      {dialog === 'new' && <AssetForm onClose={() => setDialog(null)} />}
      {dialog === 'scan' && <ScanDialog title="Find an asset by its label" onCode={found} onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog module="items" title="Import assets" onClose={() => setDialog(null)} onDone={() => { changed('items'); }} />}
      {dialogs}
    </div>
  );
};
export default Assets;

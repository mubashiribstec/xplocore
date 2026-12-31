import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { AssetAbout, InventoryItem, Movement } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, formatDateTime, todayYmd, toYmd } from '../lib/dates.ts';
import { customFieldsOf, labelOf } from '../lib/lists.ts';
import { can, feature } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { bookValue, isGone } from '../lib/stock.ts';
import { failed, useStore } from '../lib/store.tsx';
import { plural } from '../lib/text.ts';
import { useAssetActions } from './AssetActions.tsx';
import { confirmDialog } from './Confirm.tsx';
import ItemImage from './ItemImage.tsx';
import { TicketBadge } from './Maintenance.tsx';
import Modal from './Modal.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, EmptyState, Facts, Field, IconButton, Menu, Notice, Row, RowList, StatusBadge, Tabs, inputCls, money } from './ui.tsx';

type Tab = 'about' | 'contents' | 'history' | 'repairs' | 'files';
const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);

const Picture: React.FC<{ item: InventoryItem; onChanged: () => void }> = ({ item, onChanged }) => {
  const [busy, setBusy] = useState(false), edit = can('inv.manage'), none = <i className={`fas ${item.is_kit ? 'fa-cubes-stacked' : 'fa-cube'} text-2xl text-slate-400`} aria-hidden="true"></i>;
  const run = async (fn: () => Promise<unknown>, done: string) => { setBusy(true); try { await fn(); toast.success(done); onChanged(); } catch (e) { failed(e); } finally { setBusy(false); } };
  return (
    <div className="relative w-20 h-20 shrink-0">
      <div className="w-full h-full rounded-xl border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center">{busy ? <i className="fas fa-spinner animate-spin text-slate-500" aria-label="Saving"></i> : item.image ? <ItemImage itemId={item.id} version={item.image} className="w-full h-full object-cover" alt={item.name} fallback={none} /> : none}</div>
      {edit && !busy && (
        <span className="absolute -bottom-2 -right-2 flex gap-1">
          <label title="Choose a picture" className="w-8 h-8 rounded-full bg-white border border-slate-300 shadow-sm flex items-center justify-center text-slate-600 hover:text-primary-700 cursor-pointer focus-within:ring-2 focus-within:ring-primary-500">
            <i className="fas fa-camera text-xs" aria-hidden="true"></i><input type="file" aria-label="Choose a picture" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run(() => apiService.uploadItemImage(item.id, f), 'Picture saved'); }} />
          </label>
          {item.image && <button type="button" title="Remove the picture" aria-label="Remove the picture" onClick={async () => { if (await confirmDialog({ title: 'Remove this picture?', tone: 'danger', confirmLabel: 'Remove' })) run(() => apiService.deleteItemImage(item.id), 'Picture removed'); }} className="w-8 h-8 rounded-full bg-white border border-slate-300 shadow-sm text-slate-600 hover:text-rose-700"><i className="fas fa-xmark text-xs" aria-hidden="true"></i></button>}
        </span>
      )}
    </div>
  );
};

const History: React.FC<{ item: InventoryItem }> = ({ item }) => {
  const [list, setList] = useState<Movement[] | null>(null);
  useEffect(() => { apiService.getPaginated<Movement>('movements', 1, 200, { item_id: item.id }).then(r => setList(r.data)).catch(e => { setList([]); failed(e); }); }, [item]);
  if (!list) return <PageSkeleton />;
  if (!list.length) return <EmptyState icon="fa-clock-rotate-left" title="Nothing recorded yet" />;
  return (
    <ol className="relative border-l border-slate-200 ml-2 space-y-5">
      {list.map(m => (
        <li key={m.id} className="pl-5 relative">
          <span className="absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full bg-slate-300 ring-4 ring-(color:--surface)" aria-hidden="true"></span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><StatusBadge status={m.status} /><span className="text-xs text-slate-500">{formatDateTime(m.date)}</span></div>
          <p className="text-sm text-slate-800 mt-1">{m.from && m.to && m.from !== m.to ? `${m.from} → ${m.to}` : m.to || m.from || m.employee}</p>{m.note && <p className="text-xs text-slate-500">{m.note}</p>}
        </li>
      ))}
    </ol>
  );
};

const Files: React.FC<{ about: AssetAbout; onChanged: () => void }> = ({ about, onChanged }) => {
  const [file, setFile] = useState<File | null>(null), [title, setTitle] = useState(''), [busy, setBusy] = useState(false), edit = can('inv.manage');
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    try { await apiService.uploadItemDocument(about.item.id, file, title.trim()); toast.success('File saved'); setFile(null); setTitle(''); onChanged(); } catch (err) { failed(err, 'Could not save the file'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-5">
      {edit && (
        <form onSubmit={add} className="p-4 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-4 items-end">
          <Field label="Add a file"><input key={about.files.length} type="file" required accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,image/png,image/jpeg,image/webp" className={`${inputCls} file:mr-3 file:border-0 file:bg-transparent file:font-semibold`} onChange={e => setFile(e.target.files?.[0] || null)} /></Field>
          <Field label="Name"><input maxLength={150} className={inputCls} value={title} placeholder="For example invoice" onChange={e => setTitle(e.target.value)} /></Field>
          <Button type="submit" icon="fa-upload" busy={busy} disabled={!file}>Upload</Button>
        </form>
      )}
      {about.files.length ? <RowList>{about.files.map(d => (
        <Row key={d.id} title={d.title || d.original_filename} sub={`${size(d.size)} · added ${formatDate(d.uploaded_at)}`}>
          <IconButton icon="fa-download" label={`Download ${d.title || d.original_filename}`} onClick={() => { apiService.downloadItemDocument(d).catch(failed); }} />
          {edit && <IconButton icon="fa-trash-alt" tone="danger" label={`Delete ${d.title || d.original_filename}`} onClick={async () => { if (!await confirmDialog({ title: 'Delete this file?', body: d.title || d.original_filename, tone: 'danger', confirmLabel: 'Delete' })) return; try { await apiService.deleteItemDocument(d.id); toast.success('Deleted'); onChanged(); } catch (e) { failed(e); } }} />}
        </Row>
      ))}</RowList> : <EmptyState icon="fa-file-lines" title="No files yet" hint="Keep the invoice, the warranty card or the manual with the asset." />}
    </div>
  );
};

/** Everything about one asset. Opened from the register, an alert or a scanned label. */
const AssetWindow: React.FC<{ id: string; onClose: () => void }> = ({ id, onClose }) => {
  const { data } = useStore(), [about, setAbout] = useState<AssetAbout | null>(null), [tab, setTab] = useState<Tab>('about');
  const shown = useRef(false), close = useRef(onClose);
  close.current = onClose;
  const load = useCallback(() => apiService.getAsset(id).then(a => { shown.current = true; setAbout(a); }).catch(e => { if (!shown.current) failed(e.status === 404 ? new Error(`${id} was not found`) : e); close.current(); }), [id]);
  useEffect(() => { load(); }, [load, data.items]);                    // also when something else on the screen changed it
  const { run, menu, first, label, allowed, dialogs } = useAssetActions();
  const item = about?.item, step = item ? first(item) : null;
  if (!about || !item) return <Modal title={id} onClose={onClose}><PageSkeleton /></Modal>;

  const text = (f: { id: string; type: string }) => { const v = item.custom?.[f.id]; return f.type === 'DATE' ? formatDate(v) : f.type === 'YESNO' ? (v ? 'Yes' : 'No') : v; };
  const kit = item.kit_parent_id ? data.items.find(i => i.id === item.kit_parent_id) : null, gone = isGone(item), budget = data.budgets.find(b => b.id === item.budget_id);
  const link = (what: React.ReactNode, tabId: string, sub: string) => <button type="button" className="text-primary-700 hover:underline text-left" onClick={() => { onClose(); setTimeout(() => go(tabId, sub)); }}>{what}</button>;
  const over = item.warranty && toYmd(item.warranty) < todayYmd(), late = item.next_maintenance && toYmd(item.next_maintenance) < todayYmd();
  const facts: [string, React.ReactNode][] = [
    ...(gone ? [['What happened', <StatusBadge key="s" status={item.status} />], ['On', formatDate(item.saleDate)], ...(item.status === 'SOLD' ? [['Sold to', [item.buyerName, item.buyerContact].filter(Boolean).join(', ')], ...(item.salePrice !== undefined ? [['Sale price', money(item.salePrice)]] : [])] : [])] as [string, React.ReactNode][]
      : [['With', item.assignedTo ? (item.assigned_employee_id && can('hr.view') ? link(item.assignedTo, 'employees', item.assigned_employee_id) : item.assignedTo) : 'Nobody'],
        ...(item.assignedTo ? [['Since', <>{formatDate(item.assignmentDate)}{item.confirmed_at && <span className="block text-xs font-normal text-slate-500">Confirmed {formatDate(item.confirmed_at)}</span>}</>]] : [])] as [string, React.ReactNode][]),
    ['Location', item.location], ['Department', item.department], ['Category', item.category && labelOf('ASSET_CATEGORY', item.category)],
    ...(item.is_kit ? [] : [['Model', item.model], ['Serial number', item.serial]] as [string, React.ReactNode][]),
    ...(item.kit_parent_id ? [['Part of the kit', link(kit?.name || item.kit_parent_id, 'items', item.kit_parent_id)]] as [string, React.ReactNode][] : []),
    ...customFieldsOf('items').filter(f => item.custom && f.id in item.custom).map(f => [f.label, text(f)] as [string, React.ReactNode]),
    ...(item.is_kit ? [] : [
      [item.status === 'PURCHASED' ? 'Ordered on' : 'Bought on', formatDate(item.purchaseDate)], ['Supplier', item.supplier],
      ['Warranty until', item.warranty && <span className={over ? 'text-rose-700' : ''}>{formatDate(item.warranty)}{over ? ' (ended)' : ''}</span>],
      ...(can('inv.costs') ? [['Price', money(item.cost)], ...(Number(item.depreciation_rate_yearly) && !gone ? [['Value today', <>{money(bookValue(item))}<span className="block text-xs font-normal text-slate-500">loses {Number(item.depreciation_rate_yearly)} % a year</span></>]] : []), ...(budget ? [['Budget', budget.person_name]] : [])] : []),
      ...(feature('maintenance') && (item.service_months || item.next_maintenance) ? [['Regular service', <span key="n" className={late ? 'text-rose-700' : ''}>{item.next_maintenance ? `Next on ${formatDate(item.next_maintenance)}` : 'No date set'}{item.service_months ? <span className="block text-xs font-normal text-slate-500">every {plural(item.service_months, 'month')}</span> : null}</span>]] : []),
      ...([['Processor', item.cpu], ['Memory', item.ram], ['Storage', item.storage]].filter(([, v]) => v))
    ] as [string, React.ReactNode][])
  ];
  const tabs: { value: Tab; label: string }[] = [
    { value: 'about', label: 'About' }, ...(item.is_kit ? [{ value: 'contents' as const, label: `Contents (${about.contents.length})` }] : []), { value: 'history', label: 'History' },
    ...((feature('maintenance') || feature('gatepass')) && !item.is_kit ? [{ value: 'repairs' as const, label: `Repairs${about.tickets.length ? ` (${about.tickets.length})` : ''}` }] : []), { value: 'files', label: `Files${about.files.length ? ` (${about.files.length})` : ''}` }
  ];
  return (
    <Modal title="Asset" size="lg" onClose={onClose}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-5">
          <Picture item={item} onChanged={load} />
          <div className="flex-1 min-w-44">
            <p className="text-xl font-bold text-slate-800 poppins">{item.name}</p>
            <button type="button" title="Copy the asset tag" onClick={async () => { try { await navigator.clipboard.writeText(item.id); toast.success('Copied'); } catch { toast.error('Could not copy'); } }} className="text-sm text-slate-600 hover:text-primary-700">{item.id} <i className="fas fa-copy text-xs" aria-hidden="true"></i></button>
            <p className="mt-1.5"><StatusBadge status={item.status} /></p>
          </div>
          <div className="flex items-center gap-2">
            {step && <Button size="sm" onClick={() => run(step, item)} icon={label(step, item)[1]}>{label(step, item)[0]}</Button>}
            {allowed('edit', item) && <Button size="sm" tone="secondary" icon="fa-pen" onClick={() => run('edit', item)}>Edit</Button>}
            <Menu label="More" items={menu(item, step).filter(m => m.label !== 'Edit')} />
          </div>
        </div>
        {tabs.length > 1 && <Tabs<Tab> label="Details" value={tab} onChange={setTab} options={tabs} />}
        <div className="min-h-72">
          {tab === 'about' && <><Facts rows={facts} />{item.description && <div className="mt-5"><p className="text-xs text-slate-500">Notes</p><p className="text-sm text-slate-800 whitespace-pre-line">{item.description}</p></div>}</>}
          {tab === 'contents' && (about.contents.length ? <RowList>{about.contents.map(i => <Row key={i.id} title={i.name} sub={[i.id, i.serial].filter(Boolean).join(' · ')}><StatusBadge status={i.status} /></Row>)}</RowList> : <EmptyState icon="fa-cubes-stacked" title="The kit is empty" hint="Add assets to it on the page “Kits”." />)}
          {tab === 'history' && <History item={item} />}
          {tab === 'repairs' && (
            <div className="space-y-5">
              {feature('maintenance') && (about.tickets.length ? <RowList>{about.tickets.map(t => (
                <Row key={t.id} title={labelOf('ISSUE_TYPE', t.issueType)} sub={<>{formatDate(t.startDate)}{t.vendor ? ` · ${t.vendor}` : ''}{Number(t.cost) ? ` · ${money(t.cost)}` : ''}<span className="block">{t.resolution || t.description}</span></>}>
                  <TicketBadge ticket={t} />{can('inv.maintenance') && <Button size="sm" tone="secondary" onClick={() => { onClose(); setTimeout(() => go('maintenance', String(t.id))); }}>Open</Button>}
                </Row>
              ))}</RowList> : <EmptyState icon="fa-screwdriver-wrench" title="Never repaired" action={allowed('repair', item) && <Button size="sm" tone="secondary" onClick={() => run('repair', item)}>Report a fault</Button>} />)}
              {about.passes.length > 0 && <div><h3 className="font-bold text-slate-800 mb-2">Gate passes</h3><RowList>{about.passes.map(p => <Row key={p.id} title={`${p.type === 'OUT' ? 'Taken out by' : 'Brought in by'} ${p.personName}`} sub={`${formatDate(p.date)} · ${p.reason}`}>{p.type === 'OUT' && <StatusBadge status={p.status} label={p.status === 'OPEN' ? 'Outside' : 'Back'} />}</Row>)}</RowList></div>}
            </div>
          )}
          {tab === 'files' && <Files about={about} onChanged={load} />}
        </div>
        {gone && <Notice>This asset is no longer in the register.</Notice>}
      </div>
      {dialogs}
    </Modal>
  );
};
export default AssetWindow;

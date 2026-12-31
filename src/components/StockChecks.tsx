import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { StockCheck, StockCheckLine } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, formatDateTime } from '../lib/dates.ts';
import { labelOf, optionsOf } from '../lib/lists.ts';
import { printStockCheck } from '../lib/papers.ts';
import { can } from '../lib/permissions.ts';
import { go, useOpened } from '../lib/route.ts';
import { failed, useLists, useStore } from '../lib/store.tsx';
import { matchesSearch, plural, statusText } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { useLatest } from '../lib/useLatest.ts';
import { LocationInput } from './AssetForm.tsx';
import { confirmDialog, promptDialog } from './Confirm.tsx';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import ScanDialog from './Scanner.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, EmptyState, Field, Menu, Notice, PageActions, SearchBox, Stat, StatusBadge, SubmitButton, TableWrap, Tabs, inputCls, usePaged, useSorted } from './ui.tsx';

const about = (c: StockCheck) => [c.department, c.location, c.category && labelOf('ASSET_CATEGORY', c.category)].filter(Boolean).join(', ') || 'All assets';

const StartDialog: React.FC<{ onClose: () => void; onStarted: (id: string) => void }> = ({ onClose, onStarted }) => {
  const { departments } = useLists('departments'), [f, setF] = useState({ title: '', department: '', location: '', category: '', note: '' });
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => { e.preventDefault(); try { const r = await apiService.startStockCheck(f); toast.success(`${plural(r.lines, 'asset')} on the list`); onStarted(r.id); } catch (err) { failed(err); } });
  return (
    <Modal title="Start a stock check" onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <Notice>A list is made of what should be there. Walk around, scan the labels or tick the assets off. At the end you see what is missing.</Notice>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Name" className="sm:col-span-2" hint="Empty: “Stock check” with the date"><input maxLength={150} className={inputCls} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Department"><select className={inputCls} value={f.department} onChange={e => setF({ ...f, department: e.target.value })}><option value="">All</option>{departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}</select></Field>
          <Field label="Category"><select className={inputCls} value={f.category} onChange={e => setF({ ...f, category: e.target.value })}><option value="">All</option>{optionsOf('ASSET_CATEGORY').filter(([v]) => v !== 'Kit').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Location"><LocationInput value={f.location} placeholder="All" onChange={location => setF({ ...f, location })} /></Field>
        </div>
        <SubmitButton busy={busy} icon="fa-play">Make the list</SubmitButton>
      </form>
    </Modal>
  );
};

const FinishDialog: React.FC<{ check: StockCheck; lines: StockCheckLine[]; onClose: () => void; onDone: () => void }> = ({ check: c, lines, onClose, onDone }) => {
  const missing = lines.filter(l => l.result === 'MISSING').length, unseen = lines.filter(l => !l.result).length, extra = lines.filter(l => l.result === 'EXTRA'), gone = extra.filter(l => ['SOLD', 'SCRAPPED', 'LOST'].includes(l.status || '')).length;
  const [f, setF] = useState({ write_off: false, restore: gone > 0 && can('inv.dispose'), move: false, note: '' }), { changed } = useStore();
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await apiService.closeStockCheck(c.id, f);
      toast.success(['Stock check finished', r.lost && `${r.lost} written off`, r.found_again && `${r.found_again} back in the register`, r.moved && `${r.moved} moved`].filter(Boolean).join(', '));
      await changed('items'); onDone();
    } catch (err) { failed(err); }
  });
  return (
    <Modal title="Finish the stock check" size="sm" onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {unseen + missing > 0 ? <Notice tone="warning">{plural(unseen + missing, 'asset')} {unseen + missing === 1 ? 'was' : 'were'} not found{unseen ? ` (${unseen} not looked for yet)` : ''}. {unseen + missing === 1 ? 'It is' : 'They are'} noted as missing.</Notice> : <Notice tone="success">Everything was found.</Notice>}
        {unseen + missing > 0 && can('inv.dispose') && <FormField def={{ key: 'write_off', label: 'Write off what is missing', type: 'bool', hint: 'It leaves the register as lost. Without this nothing changes, and you can still look for it.' }} value={f.write_off} onChange={write_off => setF({ ...f, write_off })} />}
        {gone > 0 && can('inv.dispose') && <FormField def={{ key: 'restore', label: `Put ${gone} back into the register`, type: 'bool', hint: 'Found here, although recorded as sold, scrapped or lost' }} value={f.restore} onChange={restore => setF({ ...f, restore })} />}
        {extra.length - gone > 0 && c.location && can('inv.manage') && <FormField def={{ key: 'move', label: `Change the location of ${extra.length - gone} to ${c.location}`, type: 'bool', hint: 'Found here, but recorded somewhere else' }} value={f.move} onChange={move => setF({ ...f, move })} />}
        <FormField def={{ key: 'note', label: 'Note', type: 'area', rows: 2, max: 2000 }} value={f.note} onChange={note => setF({ ...f, note })} />
        <SubmitButton busy={busy} icon="fa-flag-checkered">Finish</SubmitButton>
      </form>
    </Modal>
  );
};

type Show = 'open' | 'FOUND' | 'MISSING' | 'EXTRA';
/** One stock check: scan or tick, one asset after the other. */
const Check: React.FC<{ id: string }> = ({ id }) => {
  const [c, setC] = useState<StockCheck | null>(null), [lines, setLines] = useState<StockCheckLine[] | null>(null), [show, setShow] = useState<Show>('open'), [search, setSearch] = useState('');
  const [last, setLast] = useState<{ text: string; tone: 'success' | 'warning' | 'danger' } | null>(null), [code, setCode] = useState(''), [dialog, setDialog] = useState<'camera' | 'finish' | null>(null), field = useRef<HTMLInputElement>(null);
  const latest = useLatest();
  const load = useCallback(async () => {
    try { const all = await latest(Promise.all([apiService.getById<StockCheck>('stock_checks', id), apiService.getStockCheckLines(id)])); if (!all) return; const [check, list] = all; setC(check); setLines(list); if (check.status === 'CLOSED') setShow(s => (s === 'open' ? 'MISSING' : s)); } catch (e) { failed(e); go('stock-checks'); }
  }, [id, latest]);
  useEffect(() => { load(); }, [load]);
  const scan = useCallback(async (text: string) => {
    try {
      const r = await apiService.scanStock(id, text), odd = r.result === 'EXTRA';
      setLast({ tone: r.again || odd ? 'warning' : 'success', text: r.again ? `${r.item_name} was already scanned` : odd ? `${r.item_name} is here, but not on the list${['SOLD', 'SCRAPPED', 'LOST'].includes(r.was) ? ` (recorded as ${statusText(r.was).toLowerCase()})` : ''}` : `${r.item_name} found` });
      await load();
    } catch (e: any) { setLast({ tone: 'danger', text: e.message || 'Could not read that' }); }
  }, [id, load]);
  const mark = async (l: StockCheckLine, b: { result?: 'FOUND' | 'MISSING' | null; note?: string }) => { try { await apiService.markStock(id, l.item_id, b); await load(); } catch (e) { failed(e); } };
  const count = (s: Show) => (lines || []).filter(l => (s === 'open' ? !l.result : l.result === s)).length;
  const list = useMemo(() => (lines || []).filter(l => (show === 'open' ? !l.result : l.result === show) && matchesSearch(search, [l.item_name, l.item_id, l.serial, l.expected, l.category && labelOf('ASSET_CATEGORY', l.category), l.note])), [lines, show, search]);
  const { rows: ordered, th } = useSorted(list, (l, k) => (k === 'asset' ? l.item_name : k === 'place' ? l.expected || 'In stock' : k === 'checked' ? l.checked_at : l.note)), paged = usePaged(ordered);
  if (!c || !lines) return <PageSkeleton />;
  const active = c.status === 'OPEN', expected = lines.filter(l => l.result !== 'EXTRA').length, seen = expected - count('open');
  return (
    <div className="space-y-5">
      <PageActions>
        <Button tone="secondary" icon="fa-arrow-left" onClick={() => go('stock-checks')}>All checks</Button>
        {active && <Button icon="fa-flag-checkered" onClick={() => setDialog('finish')}>Finish</Button>}
        <Menu label="More" items={[
          { label: 'Print', icon: 'fa-print', onClick: async () => { if (!await printStockCheck({ ...c, expected, found: count('FOUND'), missing: count('MISSING'), extra: count('EXTRA') }, lines)) toast.error('Allow pop-ups for this page to print'); } },
          { label: 'Delete this check', icon: 'fa-trash', tone: 'danger', divider: true, hidden: !active, onClick: async () => { if (!await confirmDialog({ title: 'Delete this stock check?', body: 'What was ticked off so far is lost. The assets stay as they are.', tone: 'danger', confirmLabel: 'Delete' })) return; try { await apiService.del('stock_checks', id); toast.success('Deleted'); go('stock-checks'); } catch (e) { failed(e); } } }
        ]} />
      </PageActions>
      <Card>
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><div><h2 className="text-lg font-bold text-slate-800">{c.title}</h2><p className="text-sm text-slate-600">{about(c)}. Started {formatDateTime(c.started_at)}{c.closed_at ? `, finished ${formatDateTime(c.closed_at)}` : ''}</p></div><p className="text-sm font-semibold text-slate-800">{seen} of {expected} checked</p></div>
          <div className="h-3 rounded-full bg-slate-200 overflow-hidden" role="progressbar" aria-label="Checked" aria-valuemin={0} aria-valuemax={expected} aria-valuenow={seen}><div className="h-full rounded-full bg-primary-600 transition-[width]" style={{ width: `${expected ? (seen / expected) * 100 : 0}%` }}></div></div>
          {c.note && <p className="text-sm text-slate-700 whitespace-pre-line">{c.note}</p>}
          {active && <>
            <form onSubmit={e => { e.preventDefault(); if (code.trim()) { scan(code.trim()); setCode(''); field.current?.focus(); } }} className="flex flex-wrap items-end gap-3">
              <Field label="Scan or type an asset tag or serial number" className="flex-1 min-w-60"><input ref={field} autoFocus autoComplete="off" className={inputCls} value={code} onChange={e => setCode(e.target.value)} /></Field>
              <Button type="submit" tone="secondary" disabled={!code.trim()}>Enter</Button><Button icon="fa-camera" onClick={() => setDialog('camera')}>Use the camera</Button>
            </form>
            <div aria-live="polite">{last && <Notice tone={last.tone}>{last.text}</Notice>}</div>
          </>}
        </div>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs<Show> label="Assets" value={show} onChange={setShow} options={[...(active ? [{ value: 'open' as const, label: `To check (${count('open')})` }] : []), { value: 'FOUND', label: `Found (${count('FOUND')})` }, { value: 'MISSING', label: `Missing (${count('MISSING')})` }, { value: 'EXTRA', label: `Not on the list (${count('EXTRA')})` }]} />
        <SearchBox value={search} onChange={setSearch} label="Search in this list" />
      </div>
      <Card flush>
        <TableWrap label="Assets in this check">
          <table className="data-table">
            <thead><tr>{th('asset', 'Asset')}{th('place', 'Should be')}{show !== 'open' && th('checked', 'Checked')}{th('note', 'Note')}{active && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {paged.rows.map(l => (
                <tr key={l.id}>
                  <td><span className="font-semibold text-slate-800">{l.item_name}</span><span className="block text-xs text-slate-500">{[l.item_id, l.serial].filter(Boolean).join(' · ')}</span></td>
                  <td>{l.result === 'EXTRA' && ['SOLD', 'SCRAPPED', 'LOST'].includes(l.expected || '') ? <StatusBadge status={l.expected} /> : l.expected || 'In stock'}</td>{show !== 'open' && <td>{formatDateTime(l.checked_at)}{l.checked_by && <span className="block text-xs text-slate-500">{l.checked_by}</span>}</td>}
                  <td>{l.note || '—'}</td>
                  {active && <td className="text-right"><span className="inline-flex gap-2">
                    {show === 'open' && <Button size="sm" tone="secondary" icon="fa-check" onClick={() => mark(l, { result: 'FOUND' })}>Found</Button>}
                    <Menu label={`Actions for ${l.item_name}`} items={[
                      { label: 'Found', icon: 'fa-check', hidden: l.result !== 'MISSING', onClick: () => { mark(l, { result: 'FOUND' }); } }, { label: 'Missing', icon: 'fa-circle-question', hidden: l.result === 'MISSING' || l.result === 'EXTRA', onClick: () => { mark(l, { result: 'MISSING' }); } },
                      { label: 'Write a note', icon: 'fa-pen', onClick: async () => { const note = await promptDialog({ title: `Note for ${l.item_name}`, confirmLabel: 'Save', input: { label: 'Note', optional: true, value: l.note || '' } }); if (note !== null) mark(l, { note }); } },
                      { label: l.result === 'EXTRA' ? 'Remove, scanned by mistake' : 'Not checked yet', icon: 'fa-rotate-left', hidden: !l.result, onClick: () => { mark(l, { result: null }); } }
                    ]} />
                  </span></td>}
                </tr>
              ))}
              {!list.length && <EmptyRow span={5} icon="fa-clipboard-check" title={search ? 'Nothing found' : show === 'open' ? 'Everything was checked' : show === 'MISSING' ? 'Nothing is missing' : 'Nothing here'} hint={!search && show === 'open' ? 'Press “Finish” to close this stock check.' : undefined} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {dialog === 'camera' && <ScanDialog title="Scan the labels" onCode={scan} onClose={() => { setDialog(null); setTimeout(() => field.current?.focus()); }}><div aria-live="polite" className="min-h-12">{last ? <Notice tone={last.tone}>{last.text}</Notice> : <p className="text-sm text-slate-600">Hold the camera over a label. You can scan one after the other.</p>}</div></ScanDialog>}
      {dialog === 'finish' && <FinishDialog check={c} lines={lines} onClose={() => setDialog(null)} onDone={() => { setDialog(null); setShow('MISSING'); load(); }} />}
    </div>
  );
};

/** All stock checks. `sub` is the one that is open. */
const StockChecks: React.FC<{ sub?: string }> = ({ sub }) => {
  const [list, setList] = useState<StockCheck[] | null>(null), [starting, setStarting] = useState(false);
  useEffect(() => { if (!sub) apiService.get<StockCheck>('stock_checks').then(setList).catch(e => { setList([]); failed(e); }); }, [sub]);
  useOpened(sub, s => (s === 'new' ? setStarting(true) : false));
  if (sub && sub !== 'new') return <Check key={sub} id={sub} />;
  if (!list) return <PageSkeleton />;
  const open = list.filter(c => c.status === 'OPEN'), done = list.filter(c => c.status === 'CLOSED');
  return (
    <div className="space-y-5">
      <PageActions><Button icon="fa-plus" onClick={() => setStarting(true)}>Start a stock check</Button></PageActions>
      {!list.length && <Card><EmptyState icon="fa-clipboard-check" title="No stock checks yet" hint="Once or twice a year, check that everything in the register is really there. With printed labels and a phone it is quick." action={<Button onClick={() => setStarting(true)}>Start the first one</Button>} /></Card>}
      {open.length > 0 && <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">{open.map(c => { const seen = Number(c.found) + Number(c.missing); return <Stat key={c.id} label={c.title} value={`${seen} of ${c.expected}`} hint={`${about(c)}, started ${formatDate(c.started_at)}. Press to continue.`} onClick={() => go('stock-checks', c.id)} />; })}</div>}
      {done.length > 0 && (
        <Card title="Finished" icon="fa-flag-checkered" flush>
          <TableWrap label="Finished stock checks">
            <table className="data-table">
              <thead><tr><th>Stock check</th><th>Finished</th><th className="num">Expected</th><th className="num">Found</th><th className="num">Missing</th><th className="num">Not on the list</th></tr></thead>
              <tbody>{done.map(c => <tr key={c.id}><td><button type="button" onClick={() => go('stock-checks', c.id)} className="text-left font-semibold text-slate-800 hover:text-primary-700">{c.title}</button><span className="block text-xs text-slate-500">{about(c)}</span></td><td className="whitespace-nowrap">{formatDate(c.closed_at)}</td><td className="num">{c.expected}</td><td className="num">{c.found}</td><td className={`num ${Number(c.missing) ? 'text-rose-700 font-semibold' : ''}`}>{c.missing}</td><td className="num">{c.extra}</td></tr>)}</tbody>
            </table>
          </TableWrap>
        </Card>
      )}
      {starting && <StartDialog onClose={() => setStarting(false)} onStarted={id => { setStarting(false); setTimeout(() => go('stock-checks', id)); }} />}
    </div>
  );
};
export default StockChecks;

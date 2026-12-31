import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus } from '../types.ts';
import { AssetAction, apiService } from '../api.ts';
import { now, parseDate, todayYmd, ymdLocal } from '../lib/dates.ts';
import { LABEL_SIZES, LabelSize, printLabels } from '../lib/labels.ts';
import { optionsOf } from '../lib/lists.ts';
import { printHandover } from '../lib/papers.ts';
import { can, feature } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { isGone, isInStock, isWithPerson } from '../lib/stock.ts';
import { failed, useLists, useRemove, useStore } from '../lib/store.tsx';
import { plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import AssetForm, { LocationInput } from './AssetForm.tsx';
import { confirmDialog } from './Confirm.tsx';
import { FormField } from './FieldControl.tsx';
import GatePassForm from './GatePassForm.tsx';
import TicketForm from './TicketForm.tsx';
import Modal from './Modal.tsx';
import { PersonPicker } from './Picker.tsx';
import { Button, Field, FieldGroup, MenuItem, Notice, SubmitButton, Tabs, inputCls, money } from './ui.tsx';

type Kind = 'edit' | 'many' | 'receive' | 'assign' | 'return' | 'dispose' | 'restore' | 'repair' | 'serviced' | 'gatepass' | 'labels';
interface DialogProps { items: InventoryItem[]; onClose: () => void; onDone: () => void }
export const blocked = () => toast.error('Allow pop-ups for this page to print');

/** Run an asset action on the server, for one asset or many, and reload what it touches. */
const useAct = (action: AssetAction, items: InventoryItem[], done: string, onDone: () => void) => {
  const { changed } = useStore();
  return useAsyncAction(async (body: Record<string, unknown>, ids: string[] = items.map(i => i.id)) => {
    try { await apiService.assetAction(action, ids, body); toast.success(done); await changed('items'); onDone(); return true; }
    catch (e) { failed(e); return false; }
  });
};
/** Which assets a dialog is about. */
const What: React.FC<{ items: InventoryItem[] }> = ({ items }) => (
  <p className="text-sm text-slate-600">{items.length === 1
    ? <><b className="font-semibold text-slate-800">{items[0].name}</b> · {items[0].id}{items[0].assignedTo ? `, with ${items[0].assignedTo} now` : ''}</>
    : <><b className="font-semibold text-slate-800">{plural(items.length, 'asset')}:</b> {items.slice(0, 6).map(i => i.name).join(', ')}{items.length > 6 && ` and ${items.length - 6} more`}</>}</p>
);

/** Hand assets to a person or place, from the stock or directly from whoever has them. */
const AssignDialog: React.FC<DialogProps> = ({ items, onClose, onDone }) => {
  const { people, departments } = useLists('people', 'departments');
  const [f, setF] = useState({ person: '', text: '', department: '', location: '', date: todayYmd(), note: '' });
  const person = people.find(p => p.id === f.person), had = items.some(isWithPerson), kit = items.some(i => i.is_kit);
  const [act, busy] = useAct('assign', items, items.length > 1 ? `${items.length} assets assigned` : 'Asset assigned', onDone);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = person?.name || f.text, department = f.department || person?.department || '';
    if (!await act({ ...(f.person ? { employee_id: f.person } : { assignedTo: f.text }), department: f.department || undefined, location: f.location || undefined, assignmentDate: f.date, note: f.note })) return;
    if (await confirmDialog({ title: 'Print the handover form?', body: `${name} can sign for ${items.length > 1 ? 'these assets' : items[0].name}.`, confirmLabel: 'Print' }) && !await printHandover(items, { name, department }, f.date)) blocked();
  };
  return (
    <Modal title={had ? 'Hand over to somebody else' : 'Assign'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <What items={items} />
        {kit && <Notice>Everything in the kit goes along.</Notice>}
        <PersonPicker label="Give to" people={people} value={f.person} text={f.text} free required autoFocus placeholder="Name of a person or place" onChange={(v, t) => setF({ ...f, person: v, text: t, department: '' })}
          hint={f.text ? `“${f.text}” is not in the staff list. That is fine for a room or a visitor.` : 'Somebody from the staff, or for example “Meeting room 2”'} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Department"><select className={inputCls} value={f.department || person?.department || ''} onChange={e => setF({ ...f, department: e.target.value })}><option value="">None</option>{departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}</select></Field>
          <Field label="Since"><input type="date" required max={todayYmd()} className={inputCls} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Location" hint="Only when it changes"><LocationInput value={f.location} onChange={location => setF({ ...f, location })} /></Field>
          <Field label="Note"><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        <SubmitButton busy={busy} icon="fa-user-plus">{had ? 'Hand over' : items.length > 1 ? `Assign ${items.length} assets` : 'Assign asset'}</SubmitButton>
      </form>
    </Modal>
  );
};

export interface ReturnValues { status: string; location: string; issueType: string; note: string }
/** Where does it go, and is it in order? Also used when a staff request to give something back is handled. */
export const ReturnFields: React.FC<{ value: ReturnValues; onChange: (v: ReturnValues) => void; kit?: boolean }> = ({ value: f, onChange, kit }) => {
  const states: [string, string, string][] = [['AVAILABLE', 'In order', 'Can be given to the next person'], ['BACKUP', 'Keep as a spare', 'Stays in stock as a reserve'], ['FAULTY', 'Damaged', feature('maintenance') ? 'A maintenance ticket is opened' : 'Cannot be handed out']];
  return (
    <>
      <FieldGroup label="Condition">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {states.filter(([v]) => !kit || v !== 'FAULTY').map(([v, l, h]) => (
            <label key={v} className={`flex gap-3 rounded-xl border p-3 cursor-pointer ${f.status === v ? 'border-primary-500 bg-primary-50' : 'border-slate-200 hover:bg-slate-50'}`}>
              <input type="radio" name="condition" className="mt-0.5 accent-primary-600" checked={f.status === v} onChange={() => onChange({ ...f, status: v })} /><span><span className="block text-sm font-semibold text-slate-800">{l}</span><span className="block text-xs text-slate-600">{h}</span></span>
            </label>
          ))}
        </div>
      </FieldGroup>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        {f.status === 'FAULTY' && feature('maintenance') && <Field label="Kind of fault"><select className={inputCls} value={f.issueType} onChange={e => onChange({ ...f, issueType: e.target.value })}><option value="">Not sure</option>{optionsOf('ISSUE_TYPE').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        <Field label="Put it in" hint="Empty: where it is recorded now"><LocationInput value={f.location} onChange={location => onChange({ ...f, location })} /></Field>
        <Field label={f.status === 'FAULTY' ? 'What is wrong' : 'Note'} className={f.status === 'FAULTY' ? 'sm:col-span-2' : ''}><input maxLength={255} required={f.status === 'FAULTY'} className={inputCls} value={f.note} onChange={e => onChange({ ...f, note: e.target.value })} /></Field>
      </div>
    </>
  );
};
export const blankReturn: ReturnValues = { status: 'AVAILABLE', location: '', issueType: '', note: '' };
const ReturnDialog: React.FC<DialogProps> = ({ items, onClose, onDone }) => {
  const [f, setF] = useState(blankReturn);
  const [act, busy] = useAct('return', items, items.length > 1 ? `${items.length} assets are back in stock` : f.status === 'FAULTY' ? 'Taken back as damaged' : 'Returned to stock', onDone);
  return (
    <Modal title="Take back" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); act({ ...f }); }} className="space-y-5">
        <What items={items} />
        {items.some(i => i.is_kit) && <Notice>Everything in the kit comes back as well.</Notice>}
        <ReturnFields value={f} onChange={setF} kit={items.some(i => i.is_kit)} />
        <SubmitButton busy={busy} icon="fa-rotate-left">Take back</SubmitButton>
      </form>
    </Modal>
  );
};

type Gone = 'SOLD' | 'SCRAPPED' | 'LOST';
/** Sell, scrap or write off as lost. */
const DisposeDialog: React.FC<DialogProps> = ({ items, onClose, onDone }) => {
  const [mode, setMode] = useState<Gone>('SOLD'), [f, setF] = useState({ salePrice: '', buyerName: '', buyerContact: '', saleDate: todayYmd(), note: '' });
  const [act, busy] = useAct('dispose', items, { SOLD: 'Sale recorded', SCRAPPED: 'Scrapped', LOST: 'Written off as lost' }[mode], onDone);
  const held = items.filter(i => i.assignedTo), many = items.length > 1;
  return (
    <Modal title="Sell, scrap or write off" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); act({ mode, saleDate: f.saleDate, note: f.note, ...(mode === 'SOLD' ? { salePrice: Number(f.salePrice) || 0, buyerName: f.buyerName, buyerContact: f.buyerContact } : {}) }); }} className="space-y-5">
        <What items={items} />
        <Tabs<Gone> label="What happened" value={mode} onChange={setMode} options={[{ value: 'SOLD', label: 'Sold', icon: 'fa-tag' }, { value: 'SCRAPPED', label: 'Scrapped', icon: 'fa-trash-can' }, { value: 'LOST', label: 'Lost or stolen', icon: 'fa-circle-question' }]} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {mode === 'SOLD' && <>
            <Field label="Sold to"><input required maxLength={255} className={inputCls} value={f.buyerName} onChange={e => setF({ ...f, buyerName: e.target.value })} /></Field>
            <Field label="Phone or address"><input maxLength={255} className={inputCls} value={f.buyerContact} onChange={e => setF({ ...f, buyerContact: e.target.value })} /></Field>
            <Field label={`${many ? 'Price of each' : 'Price'} (${settingsNow().currency_symbol})`} hint={!many && items[0].cost ? `Bought for ${money(items[0].cost)}` : undefined}><input required type="number" min={0} step="0.01" className={inputCls} value={f.salePrice} onChange={e => setF({ ...f, salePrice: e.target.value })} /></Field>
          </>}
          <Field label="On"><input required type="date" max={todayYmd()} className={inputCls} value={f.saleDate} onChange={e => setF({ ...f, saleDate: e.target.value })} /></Field>
          <Field label={mode === 'LOST' ? 'What is known about it' : 'Note'} className={mode === 'SOLD' ? 'sm:col-span-2' : ''}><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        <Notice tone="warning">{many ? 'They leave' : 'It leaves'} the register{held.length ? `, and ${held.length === 1 ? `${held[0].assignedTo} no longer has it` : 'the people who have them no longer do'}` : ''}. The history stays, and it can be put back under “Sold, scrapped, lost”.</Notice>
        <SubmitButton busy={busy} tone={mode === 'SOLD' ? 'primary' : 'danger'} icon="fa-check">{{ SOLD: 'Record the sale', SCRAPPED: many ? 'Scrap them' : 'Scrap asset', LOST: 'Write off as lost' }[mode]}</SubmitButton>
      </form>
    </Modal>
  );
};

/** An order arrived. Serial numbers can be entered at once. */
const ReceiveDialog: React.FC<DialogProps> = ({ items, onClose, onDone }) => {
  const [f, setF] = useState({ location: items[0]?.location || '', warranty: '', note: '' }), [serials, setSerials] = useState<Record<string, string>>(() => Object.fromEntries(items.map(i => [i.id, i.serial || ''])));
  // A delivery can be incomplete: only what is ticked is received, the rest stays on order.
  const [here, setHere] = useState(() => new Set(items.map(i => i.id))), came = items.filter(i => here.has(i.id));
  const [act, busy] = useAct('receive', items, came.length > 1 ? `${came.length} assets received` : 'Received into stock', onDone);
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const given = Object.fromEntries(Object.entries(serials).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)), rest = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
    act(came.length > 1 ? { ...rest, serials: given } : { ...rest, serial: given[came[0].id] }, came.map(i => i.id));
  };
  return (
    <Modal title={items.length > 1 ? `${items.length} assets arrived` : 'It arrived'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {items.length > 1 && <p className="text-sm text-slate-600">Untick what is still missing. It stays on order.</p>}
        <div className="space-y-3">{items.map((i, n) => <div key={i.id} className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 items-center">
          <label className="flex items-center gap-3 text-sm">{items.length > 1 && <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={here.has(i.id)} onChange={e => { const next = new Set(here); if (e.target.checked) next.add(i.id); else next.delete(i.id); setHere(next); }} />}<span><b className="font-semibold text-slate-800">{i.name}</b><span className="block text-xs text-slate-500">{i.id}{i.supplier ? ` · ${i.supplier}` : ''}</span></span></label>
          <input aria-label={`Serial number of ${i.id}`} placeholder="Serial number" maxLength={100} autoFocus={n === 0} disabled={!here.has(i.id)} className={inputCls} value={serials[i.id]} onChange={e => setSerials({ ...serials, [i.id]: e.target.value })} />
        </div>)}</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Put it in"><LocationInput value={f.location} onChange={location => setF({ ...f, location })} /></Field>
          <Field label="Warranty until" hint="Empty: as on the order"><input type="date" className={inputCls} value={f.warranty} onChange={e => setF({ ...f, warranty: e.target.value })} /></Field>
          <Field label="Note" className="sm:col-span-2"><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        <SubmitButton busy={busy} icon="fa-box-open" disabled={!came.length}>{items.length > 1 ? `Receive ${came.length} into stock` : 'Receive into stock'}</SubmitButton>
      </form>
    </Modal>
  );
};

/** Back into the register after a sale or write-off by mistake, or when it turned up again. */
const RestoreDialog: React.FC<DialogProps> = ({ items, onClose, onDone }) => {
  const [f, setF] = useState({ location: items[0]?.location || '', note: '' });
  const [act, busy] = useAct('restore', items, 'Back in stock', onDone);
  return (
    <Modal title={items[0].status === ItemStatus.LOST ? 'Found again' : 'Put back into the register'} size="sm" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); act(f); }} className="space-y-5">
        <What items={items} />
        <Field label="Put it in"><LocationInput value={f.location} onChange={location => setF({ ...f, location })} /></Field>
        <Field label="Note"><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        <SubmitButton busy={busy} icon="fa-rotate-left">Back into stock</SubmitButton>
      </form>
    </Modal>
  );
};

const inMonths = (day: string, n: number) => { const d = parseDate(day) || now(); d.setMonth(d.getMonth() + n); return ymdLocal(d); };
/** The regular service was done. */
const ServicedDialog: React.FC<DialogProps> = ({ items, onClose, onDone }) => {
  const every = Number(items[0].service_months) || 0;
  const [f, setF] = useState({ date: todayYmd(), vendor: '', cost: '', note: '', next: '' });
  const [act, busy] = useAct('serviced', items, 'Service recorded', onDone), next = f.next || (every ? inMonths(f.date, every) : '');
  return (
    <Modal title="Service done" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); act({ date: f.date, vendor: f.vendor, note: f.note, cost: Number(f.cost) || 0, next: next || null }); }} className="space-y-5">
        <What items={items} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="On"><input required type="date" max={todayYmd()} className={inputCls} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Next service on" hint={every ? `Every ${plural(every, 'month')}` : 'Empty: no further service'}><input type="date" min={f.date} className={inputCls} value={next} onChange={e => setF({ ...f, next: e.target.value })} /></Field>
          <Field label="Done by"><input maxLength={255} className={inputCls} value={f.vendor} onChange={e => setF({ ...f, vendor: e.target.value })} /></Field>
          {can('inv.costs') && <Field label={`Cost (${settingsNow().currency_symbol})`}><input type="number" min={0} step="0.01" className={inputCls} value={f.cost} onChange={e => setF({ ...f, cost: e.target.value })} /></Field>}
          <Field label="What was done" className="sm:col-span-2"><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        <SubmitButton busy={busy} icon="fa-check">Record the service</SubmitButton>
      </form>
    </Modal>
  );
};

/** Change the same details of many assets. Only what is filled in is changed. */
const ManyDialog: React.FC<DialogProps> = ({ items, onClose, onDone }) => {
  const { departments, suppliers } = useLists('departments', 'suppliers');
  const [f, setF] = useState<Record<string, string>>({}), set = (k: string, v: string) => setF({ ...f, [k]: v });
  const [act, busy] = useAct('edit', items, `${items.length} assets changed`, onDone);
  const given = Object.entries(f).filter(([, v]) => v !== ''), stock = items.every(i => [ItemStatus.AVAILABLE, ItemStatus.BACKUP, ItemStatus.FAULTY].includes(i.status));
  const pick = (k: string, label: string, options: [string, string][], empty = true) => <Field label={label}><select className={inputCls} value={f[k] ?? ''} onChange={e => set(k, e.target.value)}><option value="">Leave as it is</option>{empty && <option value="-">None</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>;
  return (
    <Modal title={`Change ${plural(items.length, 'asset')}`} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); act(Object.fromEntries(given.map(([k, v]) => [k, v === '-' ? null : v]))); }} className="space-y-5">
        <What items={items} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {pick('category', 'Category', optionsOf('ASSET_CATEGORY').filter(([v]) => v !== 'Kit'), false)}
          <Field label="Location"><LocationInput value={f.location ?? ''} placeholder="Leave as it is" onChange={v => set('location', v)} /></Field>
          {pick('department', 'Department', departments.map(d => [d.name, d.name]))}
          {pick('supplier', 'Supplier', suppliers.map(d => [d.name, d.name]))}
          {stock && pick('status', 'State', [['AVAILABLE', 'Ready to hand out'], ['BACKUP', 'Spare'], ['FAULTY', 'Out of order']], false)}
          <FormField def={{ key: 'warranty', label: 'Warranty until', type: 'date' }} value={f.warranty ?? ''} onChange={v => set('warranty', v)} />
          {feature('maintenance') && <FormField def={{ key: 'service_months', label: 'Service every', type: 'number', unit: 'months', max: 120 }} value={f.service_months ?? ''} onChange={v => set('service_months', String(v))} />}
          {can('inv.costs') && <FormField def={{ key: 'depreciation_rate_yearly', label: 'Loss of value', type: 'number', unit: '% a year', max: 100, step: 0.5 }} value={f.depreciation_rate_yearly ?? ''} onChange={v => set('depreciation_rate_yearly', String(v))} />}
        </div>
        <SubmitButton busy={busy} icon="fa-check" disabled={!given.length}>Change {plural(items.length, 'asset')}</SubmitButton>
      </form>
    </Modal>
  );
};

const KEPT = 'xplocore_labels';
const LabelDialog: React.FC<{ items: InventoryItem[]; onClose: () => void }> = ({ items, onClose }) => {
  const [size, setSize] = useState<LabelSize>(() => (localStorage.getItem(KEPT) === 'roll' ? 'roll' : 'sheet')), [first, setFirst] = useState('1');
  const [print, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem(KEPT, size);
    try { if (await printLabels(items, size, (Number(first) || 1) - 1)) onClose(); else blocked(); } catch (err) { failed(err, 'Could not make the labels'); }
  });
  return (
    <Modal title={`Print ${items.length === 1 ? 'label' : plural(items.length, 'label')}`} size="sm" onClose={onClose}>
      <form onSubmit={print} className="space-y-5">
        <Field label="Paper"><select className={inputCls} value={size} onChange={e => setSize(e.target.value as LabelSize)}>{Object.entries(LABEL_SIZES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        {size === 'sheet' && <Field label="Start at label" hint="For a sheet that was partly used: 1 is top left, 24 bottom right"><input type="number" min={1} max={24} className={inputCls} value={first} onChange={e => setFirst(e.target.value)} /></Field>}
        <Notice>Scanning a label with a phone opens the asset. In the print window choose a scale of 100 % and no margins.</Notice>
        <Button type="submit" icon="fa-print" busy={busy} className="w-full py-3">Print</Button>
      </form>
    </Modal>
  );
};

/**
 * What can be done with an asset right now. `first` is the step people need
 * most; the others go into a menu. Used by the register and the asset window.
 */
export const useAssetActions = (onChanged?: () => void) => {
  const [open, setOpen] = useState<{ kind: Kind; items: InventoryItem[] } | null>(null);
  const remove = useRemove('items');
  const run = (kind: Kind, items: InventoryItem | InventoryItem[]) => setOpen({ kind, items: Array.isArray(items) ? items : [items] });
  const close = () => setOpen(null), done = () => { setOpen(null); onChanged?.(); };
  const allowed = (kind: Kind, i: InventoryItem): boolean => {
    const here = !isGone(i) && i.status !== ItemStatus.PURCHASED;
    switch (kind) {
      case 'edit': return can('inv.manage') || (can('inv.procure') && i.status === ItemStatus.PURCHASED);
      case 'many': return !i.is_kit && !isGone(i) && allowed('edit', i);
      case 'receive': return i.status === ItemStatus.PURCHASED && can(['inv.manage', 'inv.procure']);
      case 'assign': return can('inv.move') && (isInStock(i) || isWithPerson(i));
      case 'return': return can('inv.move') && isWithPerson(i);
      case 'dispose': return here && can('inv.dispose');
      case 'restore': return isGone(i) && can('inv.dispose');
      case 'repair': return here && !i.is_kit && can('inv.maintenance') && feature('maintenance');
      case 'serviced': return allowed('repair', i) && (!!i.service_months || !!i.next_maintenance);
      case 'gatepass': return here && !i.is_kit && can('inv.move') && feature('gatepass');
      case 'labels': return !isGone(i);
    }
  };
  const label = (kind: Kind, i: InventoryItem): [string, string] => ({
    edit: ['Edit', 'fa-pen'], many: ['Change', 'fa-pen'], receive: ['Receive into stock', 'fa-box-open'], assign: isWithPerson(i) ? ['Hand over to somebody else', 'fa-people-arrows'] : ['Assign', 'fa-user-plus'], return: ['Take back', 'fa-rotate-left'],
    dispose: ['Sell, scrap or write off', 'fa-tag'], restore: [i.status === ItemStatus.LOST ? 'Found again' : 'Put back into the register', 'fa-rotate-left'], repair: ['Report a fault', 'fa-screwdriver-wrench'], serviced: ['Service done', 'fa-clipboard-check'],
    gatepass: ['Write a gate pass', 'fa-ticket'], labels: ['Print label', 'fa-qrcode']
  } as Record<Kind, [string, string]>)[kind];
  /** The most useful next step: receive an order, hand out what is in stock, take back what somebody has. */
  const first = (i: InventoryItem): Kind | null => (['receive', 'return', 'assign', 'restore'] as Kind[]).find(k => allowed(k, i)) || null;
  const menu = (i: InventoryItem, without?: Kind | null): MenuItem[] => [
    ...(['receive', 'assign', 'return', 'restore', 'edit', 'repair', 'serviced', 'gatepass', 'labels'] as Kind[]).filter(k => k !== without && allowed(k, i)).map(k => ({ label: label(k, i)[0], icon: label(k, i)[1], onClick: () => run(k, i) })),
    { label: 'Print handover form', icon: 'fa-file-signature', hidden: !i.assignedTo, onClick: async () => { if (!await printHandover([i], { name: i.assignedTo, department: i.department }, i.assignmentDate)) blocked(); } },
    { label: label('dispose', i)[0], icon: 'fa-tag', divider: true, hidden: !allowed('dispose', i), onClick: () => run('dispose', i) },
    {
      label: i.status === ItemStatus.PURCHASED ? 'Cancel the order' : 'Delete', icon: 'fa-trash', tone: 'danger', hidden: !(can('inv.delete') || (can('inv.procure') && i.status === ItemStatus.PURCHASED)),
      onClick: async () => { if (await remove(i.id, i.name, i.status === ItemStatus.PURCHASED ? 'The order is removed and its price no longer counts in the budget.' : 'Only for assets entered by mistake. To keep the history, sell or scrap it instead.')) onChanged?.(); }
    }
  ];
  const props = open && { items: open.items, onClose: close, onDone: done }, one = open?.items[0];
  const dialogs = props && one ? (
    <>
      {open.kind === 'edit' && <AssetForm item={one} onClose={close} onSaved={onChanged} />}
      {open.kind === 'many' && <ManyDialog {...props} />}
      {open.kind === 'receive' && <ReceiveDialog {...props} />}
      {open.kind === 'assign' && <AssignDialog {...props} />}
      {open.kind === 'return' && <ReturnDialog {...props} />}
      {open.kind === 'dispose' && <DisposeDialog {...props} />}
      {open.kind === 'restore' && <RestoreDialog {...props} />}
      {open.kind === 'serviced' && <ServicedDialog {...props} />}
      {open.kind === 'repair' && <TicketForm item={one} onClose={close} onSaved={done} />}
      {open.kind === 'gatepass' && <GatePassForm item={one} onClose={close} onSaved={done} />}
      {open.kind === 'labels' && <LabelDialog items={open.items} onClose={close} />}
    </>
  ) : null;
  return { run, menu, first, label, allowed, dialogs };
};


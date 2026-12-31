import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { FieldDef, InventoryItem, ItemStatus } from '../types.ts';
import { apiService } from '../api.ts';
import { onlyChanges } from '../lib/changes.ts';
import { parseDate, todayYmd, toYmd, ymdLocal } from '../lib/dates.ts';
import { customFieldsOf, customFormFields, lookupsOf, optionsOf } from '../lib/lists.ts';
import { can, feature } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { failed, useLists, useStore, warn } from '../lib/store.tsx';
import { plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import { Field, Notice, SubmitButton, Tabs, inputCls, money } from './ui.tsx';

const TEXT = ['name', 'model', 'category', 'serial', 'supplier', 'department', 'location', 'budget_id', 'cpu', 'ram', 'storage', 'description', 'status'] as const;
const DATES = ['purchaseDate', 'warranty', 'next_maintenance'] as const;
const NUMBERS = ['cost', 'depreciation_rate_yearly', 'service_months'] as const;
const PRICES = ['cost', 'budget_id', 'depreciation_rate_yearly'];
const addMonths = (ymd: string, months: number) => { const d = parseDate(ymd) || new Date(); d.setMonth(d.getMonth() + months); return ymdLocal(d); };
/** Suggestions for the place of an asset: the list of locations. */
export const LocationInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder?: string; id?: string }> = ({ value, onChange, placeholder, id = 'asset-places' }) => (
  <><input maxLength={255} list={id} placeholder={placeholder} className={inputCls} value={value} onChange={e => onChange(e.target.value)} /><datalist id={id}>{optionsOf('LOCATION').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</datalist></>
);

interface Props {
  /** The asset to change; without it a new one is added. */
  item?: InventoryItem;
  /** Start values, for example from the reorder list. */
  seed?: Partial<InventoryItem>; quantity?: number;
  /** Start as an order that has not arrived yet. */
  order?: boolean;
  onClose: () => void; onSaved?: (ids: string[]) => void;
}
/** One form for adding, ordering and changing an asset. */
const AssetForm: React.FC<Props> = ({ item, seed, quantity: wanted = 1, order, onClose, onSaved }) => {
  const { departments, suppliers, budgets } = useLists('departments', 'suppliers', 'budgets'), { changed } = useStore();
  const manage = can('inv.manage'), buy = can('inv.procure') && feature('purchasing'), prices = can('inv.costs'), old: any = item || seed || {}, kit = !!item?.is_kit;
  const [ordered, setOrdered] = useState(!manage || !!order);
  const [f, setF] = useState<any>(() => ({
    ...Object.fromEntries(TEXT.map(k => [k, old[k] || ''])), ...Object.fromEntries(DATES.map(k => [k, toYmd(old[k])])), ...Object.fromEntries(NUMBERS.map(k => [k, old[k] === null || old[k] === undefined ? '' : String(Number(old[k]))])),
    ...(item ? {} : { purchaseDate: todayYmd(), category: old.category || optionsOf('ASSET_CATEGORY').find(([v]) => v !== 'Kit')?.[0] || '', status: ItemStatus.AVAILABLE })
  }));
  const [custom, setCustom] = useState<Record<string, any>>(() => ({ ...(old.custom || {}) }));
  const [quantity, setQuantity] = useState(String(wanted)), [serials, setSerials] = useState('');
  const count = item ? 1 : Math.max(1, Math.floor(Number(quantity)) || 1), many = count > 1, list = serials.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean);
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const bind = (k: string) => ({ className: inputCls, value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(k, e.target.value) });

  const budget = budgets.find(b => b.id === f.budget_id), before = item && item.budget_id === budget?.id ? Number(item.cost || 0) : 0;
  const left = budget ? Number(budget.total_limit || 0) - Number(budget.spent_amount || 0) + before : 0, over = !!budget && Number(budget.total_limit) > 0 && Number(f.cost || 0) * count > left;
  const usualLoss = lookupsOf('ASSET_CATEGORY').find(c => c.value === f.category)?.depreciation ?? settingsNow().default_depreciation ?? 0;
  const hidden = new Set(customFieldsOf('items').filter(x => x.private && !manage).map(x => x.id)), own = kit ? [] : customFormFields('items').filter(x => !hidden.has(x.key));
  const inStock = item ? [ItemStatus.AVAILABLE, ItemStatus.BACKUP, ItemStatus.FAULTY].includes(item.status) : !ordered;

  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const out: any = {};
    for (const k of [...TEXT, ...DATES]) out[k] = String(f[k]).trim() || null;
    for (const k of NUMBERS) out[k] = f[k] === '' ? null : Number(f[k]);
    if (!prices) for (const k of PRICES) delete out[k];
    if (item ? !inStock : ordered) delete out.status;
    if (!item && ordered) out.status = ItemStatus.PURCHASED;
    if (kit) for (const k of Object.keys(out)) if (!['name', 'location', 'department', 'description'].includes(k)) delete out[k];
    const mine = Object.fromEntries(own.filter(x => String(custom[x.key] ?? '') !== String(old.custom?.[x.key] ?? '')).map(x => [x.key, custom[x.key] ?? null]));
    try {
      let ids = item ? [item.id] : [], warning: string | undefined;
      if (item) {
        const patch: any = onlyChanges(item, out);
        if (Object.keys(mine).length) patch.custom = mine;
        if (Object.keys(patch).length) warning = (await apiService.update('items', item.id, patch)).warning;
      } else if (many) { const r = await apiService.createItems({ ...out, custom: mine }, count, list); ids = r.ids; warning = r.warning; }
      else { const r = await apiService.create('items', { ...out, custom: mine }); ids = [r.id]; warning = r.warning; }
      toast.success(item ? 'Saved' : ordered ? `Order recorded${many ? ` (${count} assets)` : ''}` : many ? `${count} assets added` : 'Asset added');
      warn(warning);
      await changed('items');
      onSaved?.(ids);
      onClose();
    } catch (err) { failed(err, 'Could not save'); }
  });

  const grid = 'grid grid-cols-1 sm:grid-cols-2 gap-5', box = `p-4 sm:p-5 border border-slate-200 rounded-xl ${grid}`;
  const choice = (rows: { id: string; name: string }[], k: string) => <><option value="">None</option>{f[k] && !rows.some(r => r.name === f[k]) && <option value={f[k]}>{f[k]}</option>}{rows.map(r => <option key={r.id} value={r.name}>{r.name}</option>)}</>;
  const field = (k: string, def: Omit<FieldDef, 'key'>) => <FormField def={{ key: k, ...def }} value={f[k]} onChange={v => set(k, v)} />;
  if (kit) return (
    <Modal title="Edit kit" onClose={onClose}>
      <form onSubmit={save} className="space-y-6">
        <div className={grid}>{field('name', { label: 'Name of the kit', type: 'text', required: true, max: 255, wide: true })}<Field label="Location"><LocationInput value={f.location} onChange={v => set('location', v)} /></Field><Field label="Department"><select {...bind('department')}>{choice(departments, 'department')}</select></Field>{field('description', { label: 'Notes', type: 'area', rows: 2 })}</div>
        <SubmitButton busy={busy} icon="fa-check">Save</SubmitButton>
      </form>
    </Modal>
  );
  return (
    <Modal title={item ? 'Edit asset' : ordered ? 'New order' : 'New asset'} onClose={onClose}>
      <form onSubmit={save} className="space-y-6">
        {!item && manage && buy && <Tabs label="Is it here already?" value={ordered ? 'order' : 'here'} onChange={v => setOrdered(v === 'order')} options={[{ value: 'here', label: 'Already here', icon: 'fa-box-open' }, { value: 'order', label: 'Ordered, not here yet', icon: 'fa-truck' }]} />}
        <div className={grid}>
          {field('name', { label: 'Name', type: 'text', required: true, max: 255, placeholder: 'e.g. ThinkPad T14' })}
          <Field label="Category"><select {...bind('category')}><option value="">None</option>{optionsOf('ASSET_CATEGORY', f.category || undefined).filter(([v]) => v !== 'Kit').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          {field('model', { label: 'Model', type: 'text', max: 255 })}
          {!item && <Field label="Quantity" hint={many ? `${plural(count, 'separate asset')}, each with its own tag` : undefined}><input type="number" required min={1} max={200} step={1} className={inputCls} value={quantity} onChange={e => setQuantity(e.target.value)} /></Field>}
          {many ? <Field label="Serial numbers" className="sm:col-span-2" hint={`One on each line, ${list.length} of ${count} entered. They can also be added later.`}><textarea rows={4} className={inputCls} value={serials} onChange={e => setSerials(e.target.value)} /></Field>
            : field('serial', { label: 'Serial number', type: 'text', max: 100, hint: ordered && !item ? 'Can be entered when it arrives' : undefined })}
          {inStock && <Field label="State"><select {...bind('status')}><option value="AVAILABLE">Ready to hand out</option><option value="BACKUP">Spare</option><option value="FAULTY">Out of order</option></select></Field>}
          <Field label="Location"><LocationInput value={f.location} onChange={v => set('location', v)} /></Field>
          <Field label="Department"><select {...bind('department')}>{choice(departments, 'department')}</select></Field>
          {own.map(x => <FormField key={x.key} def={x} value={custom[x.key]} onChange={v => setCustom({ ...custom, [x.key]: v })} />)}
        </div>
        <fieldset className={box}>
          <legend className="px-2 text-sm font-semibold text-slate-700">{ordered && !item ? 'Order' : 'Purchase'}</legend>
          <Field label={ordered && !item ? 'Ordered on' : 'Bought on'}><input type="date" {...bind('purchaseDate')} /></Field>
          <Field label="Supplier"><select {...bind('supplier')}>{choice(suppliers, 'supplier')}</select></Field>
          {prices && field('cost', { label: many ? 'Price of each' : 'Price', type: 'number', money: true, step: 0.01 })}
          {prices && (budgets.length > 0 || f.budget_id) && <Field label="Charge to budget"><select {...bind('budget_id')}><option value="">None</option>{f.budget_id && !budget && <option value={f.budget_id}>Present budget</option>}{budgets.map(b => <option key={b.id} value={b.id}>{b.person_name} ({money(Number(b.total_limit || 0) - Number(b.spent_amount || 0))} left)</option>)}</select></Field>}
          {over && <Notice tone={settingsNow().budget_over === 'BLOCK' ? 'danger' : 'warning'} className="sm:col-span-2">This is more than what is left in the budget ({money(left)}).{settingsNow().budget_over === 'BLOCK' && ' It cannot be saved like this.'}</Notice>}
          <Field label="Warranty until" hint={<span className="flex gap-2">{[12, 24, 36].map(m => <button key={m} type="button" onClick={() => set('warranty', addMonths(f.purchaseDate, m))} className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 font-semibold hover:bg-slate-200">{plural(m / 12, 'year')}</button>)}</span>}>
            <input type="date" {...bind('warranty')} />
          </Field>
          {prices && field('depreciation_rate_yearly', { label: 'Loss of value', type: 'number', unit: '% a year', max: 100, step: 0.5, hint: item ? undefined : `Empty: ${Number(usualLoss)} % (from the category)` })}
        </fieldset>
        <details className="rounded-xl border border-slate-200 p-4 sm:p-5" open={!!(f.cpu || f.ram || f.storage || f.description || f.service_months)}>
          <summary className="text-sm font-semibold text-slate-700 cursor-pointer">Service, technical details and notes</summary>
          <div className={`${grid} mt-5`}>
            {feature('maintenance') && field('service_months', { label: 'Service every', type: 'number', unit: 'months', max: 120, hint: 'Empty: no regular service' })}
            {feature('maintenance') && field('next_maintenance', { label: 'Next service on', type: 'date', hint: 'Empty: counted from the purchase' })}
            {field('cpu', { label: 'Processor', type: 'text', max: 100 })}{field('ram', { label: 'Memory', type: 'text', max: 100 })}{field('storage', { label: 'Storage', type: 'text', max: 100 })}
            {field('description', { label: 'Notes', type: 'area', rows: 3 })}
          </div>
        </details>
        <SubmitButton busy={busy} icon="fa-check">{item ? 'Save' : ordered ? 'Record the order' : 'Add to stock'}</SubmitButton>
      </form>
    </Modal>
  );
};
export default AssetForm;

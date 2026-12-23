import React, { useEffect, useMemo, useState } from 'react';
import { ItemStatus, InventoryItem, Supplier, Department, PersonalBudget } from '../types.ts';
import { apiService } from '../api.ts';
import { todayYmd, toYmd, parseDate, ymdLocal } from '../lib/dates.ts';
import { Field, SubmitButton, inputCls, money } from './ui.tsx';

interface PurchaseFormProps {
  /** `batch` is set when several identical assets are added in one go. */
  onSubmit: (item: Partial<InventoryItem>, batch?: { quantity: number; serials: string[] }) => void;
  suppliers: Supplier[];
  departments: Department[];
  budgets?: PersonalBudget[];
  /** Existing asset to edit, or seed values for a new one (see isNew). */
  initialData?: Partial<InventoryItem>;
  /** True when initialData is only a seed (e.g. from Reorder Suggestions). */
  isNew?: boolean;
  /** 'purchase' = on order (PURCHASED); 'direct' = already in stock (AVAILABLE). */
  mode?: 'purchase' | 'direct';
  currencySymbol?: string;
  busy?: boolean;
}

const addMonths = (ymd: string, months: number) => {
  const d = parseDate(ymd) || new Date();
  d.setMonth(d.getMonth() + months);
  return ymdLocal(d);
};

/** One form for ordering, adding and editing an asset. Editing sends only the fields shown here. */
const PurchaseForm: React.FC<PurchaseFormProps> = ({ onSubmit, suppliers, departments, budgets = [], initialData, isNew, mode = 'purchase', currencySymbol = 'Rs.', busy }) => {
  const editing = !!initialData?.id && !isNew;
  const [categories, setCategories] = useState<string[]>(['Computers', 'Networking', 'Peripherals', 'Accessories']);
  useEffect(() => {
    apiService.getLookups('ASSET_CATEGORY')
      .then(rows => { const vals = rows.map(r => r.value).filter(v => v && v !== 'Kit'); if (vals.length) setCategories(vals); })
      .catch(() => {});
  }, []);

  const purchaseDate = toYmd(initialData?.purchaseDate) || todayYmd();
  const [f, setF] = useState({
    name: initialData?.name || '',
    model: initialData?.model || '',
    category: initialData?.category || 'Computers',
    serial: initialData?.serial || '',
    supplier: initialData?.supplier || '',
    department: initialData?.department || '',
    location: initialData?.location || '',
    purchaseDate,
    warranty: toYmd(initialData?.warranty),
    cost: initialData?.cost != null ? String(initialData.cost) : '',
    budget_id: initialData?.budget_id || '',
    low_stock_threshold: String(initialData?.low_stock_threshold ?? 0),
    depreciation_rate_yearly: String(initialData?.depreciation_rate_yearly ?? 0),
    cpu: initialData?.cpu || '', ram: initialData?.ram || '', storage: initialData?.storage || '',
    description: initialData?.description || ''
  });
  const [quantity, setQuantity] = useState('1');
  const [serials, setSerials] = useState('');
  const many = !editing && Number(quantity) > 1;
  const serialList = serials.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const budget = useMemo(() => budgets.find(b => b.id === f.budget_id), [budgets, f.budget_id]);
  const remaining = budget ? Number(budget.total_limit || 0) - Number(budget.spent_amount || 0) + (editing && initialData?.budget_id === budget.id ? Number(initialData?.cost || 0) : 0) : 0;
  const overBudget = !!budget && Number(f.cost || 0) * (Number(quantity) || 1) > remaining;
  const categoryOptions = categories.includes(f.category) ? categories : [f.category, ...categories];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) return;
    const payload: Partial<InventoryItem> = {
      name: f.name.trim(), model: f.model.trim(), category: f.category, serial: f.serial.trim() || null as any,
      supplier: f.supplier || null, department: f.department, location: f.location.trim(),
      purchaseDate: f.purchaseDate, warranty: f.warranty || null as any,
      cost: Number(f.cost) || 0, budget_id: f.budget_id || null as any,
      low_stock_threshold: parseInt(f.low_stock_threshold, 10) || 0,
      depreciation_rate_yearly: Number(f.depreciation_rate_yearly) || 0,
      cpu: f.cpu, ram: f.ram, storage: f.storage, description: f.description
    };
    if (!editing) payload.status = mode === 'direct' ? ItemStatus.AVAILABLE : ItemStatus.PURCHASED;
    if (many) onSubmit(payload, { quantity: Number(quantity), serials: serialList }); else onSubmit(payload);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Field label="Asset name"><input required maxLength={255} className={inputCls} value={f.name} onChange={set('name')} placeholder="e.g. ThinkPad T14" /></Field>
        <Field label="Model"><input maxLength={255} className={inputCls} value={f.model} onChange={set('model')} /></Field>
        <Field label="Category">
          <select className={inputCls} value={f.category} onChange={set('category')}>{categoryOptions.map(c => <option key={c} value={c}>{c}</option>)}</select>
        </Field>
        {!editing && <Field label="Quantity" hint={many ? `${quantity} separate assets are created, each with its own tag` : undefined}><input type="number" required min={1} max={200} step={1} className={inputCls} value={quantity} onChange={e => setQuantity(e.target.value)} /></Field>}
        {many ? (
          <Field label="Serial numbers (optional)" className="md:col-span-2" hint={`One per line, ${serialList.length} of ${quantity} entered`}><textarea rows={3} className={inputCls} value={serials} onChange={e => setSerials(e.target.value)} /></Field>
        ) : (
          <Field label="Serial number" hint={mode === 'purchase' && !editing ? 'Can be added when the item arrives' : undefined}><input maxLength={100} className={inputCls} value={f.serial} onChange={set('serial')} /></Field>
        )}
        <Field label="Supplier">
          <select className={inputCls} value={f.supplier} onChange={set('supplier')}>
            <option value="">— None —</option>
            {suppliers.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Department">
          <select className={inputCls} value={f.department} onChange={set('department')}>
            <option value="">— None —</option>
            {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Location"><input maxLength={255} className={inputCls} value={f.location} onChange={set('location')} /></Field>
        <Field label={`Cost${many ? ' of each' : ''} (${currencySymbol})`}><input type="number" min={0} step="0.01" className={inputCls} value={f.cost} onChange={set('cost')} placeholder="0.00" /></Field>
        <Field label="Purchase date"><input type="date" required className={inputCls} value={f.purchaseDate} onChange={set('purchaseDate')} /></Field>
        <Field label="Warranty until">
          <input type="date" className={inputCls} value={f.warranty} onChange={set('warranty')} />
          <span className="flex gap-2 pt-1">
            {[12, 24, 36].map(m => (
              <button key={m} type="button" onClick={() => setF({ ...f, warranty: addMonths(f.purchaseDate, m) })} className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold hover:bg-slate-200">+{m / 12} yr</button>
            ))}
          </span>
        </Field>
        <Field label="Charge to budget" className="md:col-span-2">
          <select className={inputCls} value={f.budget_id} onChange={set('budget_id')}>
            <option value="">— Not charged to a budget —</option>
            {budgets.map(b => (
              <option key={b.id} value={b.id}>{b.person_name || b.category || b.id} · {money(Number(b.total_limit || 0) - Number(b.spent_amount || 0), currencySymbol)} remaining</option>
            ))}
          </select>
          {overBudget && <span className="block text-xs font-bold text-rose-700 ml-1">This cost exceeds what is left in the budget ({money(remaining, currencySymbol)}).</span>}
        </Field>
        <Field label="Low-stock alert at" hint="Alert when available units in this category fall to this number (0 = off)">
          <input type="number" min={0} step={1} className={inputCls} value={f.low_stock_threshold} onChange={set('low_stock_threshold')} />
        </Field>
        <Field label="Depreciation (% per year)"><input type="number" min={0} max={100} step="0.1" className={inputCls} value={f.depreciation_rate_yearly} onChange={set('depreciation_rate_yearly')} /></Field>
      </div>

      <details className="rounded-2xl border border-slate-100 bg-slate-50/50 p-4" open={!!(f.cpu || f.ram || f.storage || f.description)}>
        <summary className="text-xs font-bold text-slate-500 cursor-pointer">Specifications & notes</summary>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
          <Field label="CPU"><input className={inputCls} value={f.cpu} onChange={set('cpu')} /></Field>
          <Field label="RAM"><input className={inputCls} value={f.ram} onChange={set('ram')} /></Field>
          <Field label="Storage"><input className={inputCls} value={f.storage} onChange={set('storage')} /></Field>
          <Field label="Notes" className="md:col-span-3"><textarea rows={2} className={inputCls} value={f.description} onChange={set('description')} /></Field>
        </div>
      </details>

      <SubmitButton busy={busy} icon={editing ? 'fa-save' : 'fa-cart-plus'}>
        {editing ? 'Save changes' : mode === 'direct' ? 'Add to stock' : 'Record purchase order'}
      </SubmitButton>
    </form>
  );
};

export default PurchaseForm;

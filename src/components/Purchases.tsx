import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus } from '../types.ts';
import { apiService } from '../api.ts';
import { daysBetween, formatDate, todayYmd, toYmd } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { can } from '../lib/permissions.ts';
import { go, useOpened } from '../lib/route.ts';
import { isActiveAsset, stockByCategory } from '../lib/stock.ts';
import { failed, useLists, useStore } from '../lib/store.tsx';
import { matchesSearch, plural } from '../lib/text.ts';
import { useAssetActions } from './AssetActions.tsx';
import AssetForm from './AssetForm.tsx';
import { confirmDialog } from './Confirm.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, Menu, PageActions, SearchBox, TableWrap, Tabs, money, usePaged, useSorted } from './ui.tsx';

/** Things ordered together: the same asset from the same supplier on the same day. */
interface Order { key: string; name: string; supplier: string; date: string; category: string; budget: string; total: number; items: InventoryItem[] }
const orders = (items: InventoryItem[], budgets: Map<string, string>): Order[] => {
  const map = new Map<string, Order>();
  for (const i of items) {
    if (i.status !== ItemStatus.PURCHASED) continue;
    const date = toYmd(i.purchaseDate), key = [i.name, i.model, i.supplier, date, i.budget_id].join('|');
    const o = map.get(key) || { key, name: i.name, supplier: i.supplier || '', date, category: i.category, budget: budgets.get(i.budget_id || '') || '', total: 0, items: [] };
    o.items.push(i); o.total += Number(i.cost) || 0;
    map.set(key, o);
  }
  return Array.from(map.values());
};

const Orders: React.FC<{ list: Order[] }> = ({ list }) => {
  const [search, setSearch] = useState(''), { run, dialogs } = useAssetActions(), { changed } = useStore(), prices = can('inv.costs');
  const { rows, th } = useSorted(list.filter(o => matchesSearch(search, [o.name, o.supplier, o.budget, labelOf('ASSET_CATEGORY', o.category), o.items.map(i => i.id)])), (o, k) => (k === 'count' ? o.items.length : (o as any)[k]), 'date', true), paged = usePaged(rows);
  const cancel = async (o: Order) => {
    if (!await confirmDialog({ title: `Cancel this order of ${o.name}?`, body: `${plural(o.items.length, 'asset')} ${o.items.length === 1 ? 'is' : 'are'} removed and no longer count in the budget.`, tone: 'danger', confirmLabel: 'Cancel the order' })) return;
    try { for (const i of o.items) await apiService.del('items', i.id); toast.success('Order cancelled'); } catch (e) { failed(e); }
    await changed('items');
  };
  return (
    <>
      <SearchBox value={search} onChange={setSearch} label="Search orders" placeholder="Asset, supplier…" />
      <Card flush>
        <TableWrap label="Orders">
          <table className="data-table">
            <thead><tr>{th('name', 'Ordered')}{th('count', 'Number', 'num')}{th('supplier', 'Supplier')}{th('date', 'On')}{th('budget', 'Budget')}{prices && th('total', 'Price', 'num')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(o => { const days = daysBetween(o.date || todayYmd(), todayYmd()); return (
                <tr key={o.key}>
                  <td><span className="font-semibold text-slate-800">{o.name}</span><span className="block text-xs text-slate-500">{[o.category && labelOf('ASSET_CATEGORY', o.category), o.items.length === 1 ? o.items[0].id : `${o.items[0].id} and ${o.items.length - 1} more`].filter(Boolean).join(' · ')}</span></td>
                  <td className="num">{o.items.length}</td><td>{o.supplier || '—'}</td><td className="whitespace-nowrap">{formatDate(o.date)}{days > 0 && <span className="block text-xs text-slate-500">{plural(days, 'day')} ago</span>}</td><td>{o.budget || '—'}</td>
                  {prices && <td className="num">{o.total ? money(o.total) : '—'}</td>}
                  <td className="text-right"><span className="inline-flex gap-2"><Button size="sm" tone="secondary" onClick={() => run('receive', o.items)}>It arrived</Button><Menu label={`Actions for ${o.name}`} items={[
                    { label: 'Edit', icon: 'fa-pen', onClick: () => (o.items.length === 1 ? run('edit', o.items[0]) : run('many', o.items)) }, { label: 'Print labels', icon: 'fa-qrcode', onClick: () => run('labels', o.items) },
                    { label: 'Cancel the order', icon: 'fa-ban', tone: 'danger', divider: true, onClick: () => { cancel(o); } }
                  ]} /></span></td>
                </tr>); })}
              {!rows.length && <EmptyRow span={7} icon="fa-truck" title={search ? 'Nothing found' : 'Nothing is on order'} hint={search ? undefined : 'Record what you buy here. When it arrives, one press puts it into stock.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {dialogs}
    </>
  );
};

/** Categories with too few left, and what to buy. */
const Reorder: React.FC<{ items: InventoryItem[]; onOrder: (seed: Partial<InventoryItem>, quantity: number) => void }> = ({ items, onOrder }) => {
  const rows = useMemo(() => stockByCategory(items).filter(s => s.threshold !== null).map(s => {
    const all = items.filter(i => isActiveAsset(i) && i.category === s.category), paid = all.map(i => Number(i.cost) || 0).filter(Boolean);
    const often = (k: 'supplier' | 'name' | 'model') => { const n = new Map<string, number>(); for (const i of all) if (i[k]) n.set(i[k]!, (n.get(i[k]!) || 0) + 1); return Array.from(n).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };
    const price = paid.length ? Math.round(paid.reduce((a, b) => a + b, 0) / paid.length) : 0;
    return { ...s, supplier: often('supplier'), name: often('name'), model: often('model'), price, buy: s.low ? Math.max(0, 2 * Math.max(1, s.threshold!) - s.available - s.onOrder) : 0 };
  }).sort((a, b) => Number(b.low) - Number(a.low) || a.label.localeCompare(b.label)), [items]);
  const prices = can('inv.costs');
  return (
    <Card flush>
      <TableWrap label="What to buy">
        <table className="data-table">
          <thead><tr><th>Category</th><th className="num">In stock</th><th className="num">Remind at</th><th className="num">On order</th><th className="num">Buy</th><th>Usual supplier</th>{prices && <th className="num">About</th>}<th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.category}>
                <td className="font-semibold text-slate-800">{r.label}</td><td className={`num ${r.low ? 'text-rose-700 font-semibold' : ''}`}>{r.available}</td><td className="num">{r.threshold}</td><td className="num">{r.onOrder || '—'}</td>
                <td className="num font-semibold">{r.buy || (r.low ? 'Ordered' : 'Enough')}</td><td>{r.supplier || '—'}</td>{prices && <td className="num">{r.buy && r.price ? money(r.buy * r.price) : '—'}</td>}
                <td className="text-right">{r.buy > 0 && <Button size="sm" tone="secondary" icon="fa-cart-plus" onClick={() => onOrder({ category: r.category, supplier: r.supplier, name: r.name, model: r.model, ...(prices && r.price ? { cost: r.price } : {}) }, r.buy)}>Order</Button>}</td>
              </tr>
            ))}
            {!rows.length && <EmptyRow span={8} icon="fa-cart-plus" title="No reminders are set" hint={<>For every category you can say how many must be in stock.{can('system.lists') && <> <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => go('lists', 'asset-categories')}>Set the numbers</button></>}</>} />}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
};

/** What is on order, and what should be ordered. */
const Purchases: React.FC<{ sub?: string }> = ({ sub }) => {
  const { items, budgets, ready } = useLists('items', 'budgets');
  const [form, setForm] = useState<{ seed?: Partial<InventoryItem>; quantity?: number } | null>(null), part = sub === 'reorder' ? 'reorder' : 'orders';
  const list = useMemo(() => orders(items, new Map(budgets.map(b => [b.id, b.person_name]))), [items, budgets]), low = useMemo(() => stockByCategory(items).filter(s => s.low).length, [items]);
  useOpened(sub, s => (s === 'new' ? setForm({}) : false), ready);
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      <PageActions><Button icon="fa-plus" onClick={() => setForm({})}>New order</Button></PageActions>
      <Tabs label="Purchases" value={part} onChange={v => go('purchases', v === 'reorder' ? v : '')} options={[{ value: 'orders', label: `On order (${list.length})`, icon: 'fa-truck' }, { value: 'reorder', label: 'To buy', icon: 'fa-cart-plus', count: low }]} />
      {part === 'orders' ? <Orders list={list} /> : <Reorder items={items} onOrder={(seed, quantity) => setForm({ seed, quantity })} />}
      {form && <AssetForm order seed={form.seed} quantity={form.quantity} onClose={() => setForm(null)} onSaved={() => go('purchases')} />}
    </div>
  );
};
export default Purchases;

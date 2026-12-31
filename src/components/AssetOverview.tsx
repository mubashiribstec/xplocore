import React, { useEffect, useMemo, useState } from 'react';
import { InventoryItem, ItemStatus, Movement } from '../types.ts';
import { apiService } from '../api.ts';
import { labelOf } from '../lib/lists.ts';
import { go } from '../lib/route.ts';
import { isActiveAsset, isInStock, isWithPerson, lowStock } from '../lib/stock.ts';
import { useLists } from '../lib/store.tsx';
import PageSkeleton from './Skeleton.tsx';
import { daysBetween, formatDateTime, todayYmd } from '../lib/dates.ts';
import { Button, Card, EmptyRow, EmptyState, StatusBadge, TableWrap } from './ui.tsx';

const Donut: React.FC<{ slices: { label: string; value: number; stroke: string; dot: string }[] }> = ({ slices }) => {
  const total = slices.reduce((a, s) => a + s.value, 0);
  const R = 60, C = 2 * Math.PI * R;
  let used = 0;
  return (
    <div className="flex items-center gap-6">
      <svg viewBox="-80 -80 160 160" className="w-32 h-32 shrink-0" role="img" aria-label={slices.map(s => `${s.label}: ${s.value}`).join(', ')}>
        <circle r={R} className="fill-none stroke-slate-100" strokeWidth={16} />
        {slices.map(s => {
          const len = total ? (s.value / total) * C : 0;
          const el = <circle key={s.label} r={R} fill="none" strokeWidth={16} className={s.stroke} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-used} transform="rotate(-90)" />;
          used += len;
          return el;
        })}
        <text textAnchor="middle" dy="0.35em" className="fill-slate-800 font-bold text-2xl">{total}</text>
      </svg>
      <ul className="flex-1 space-y-2 text-sm">
        {slices.map(s => <li key={s.label} className="flex justify-between gap-3"><span className="flex items-center gap-2 text-slate-700"><span className={`w-3 h-3 rounded ${s.dot}`} />{s.label}</span><span className="font-semibold text-slate-800">{s.value}</span></li>)}
      </ul>
    </div>
  );
};

const Bars: React.FC<{ rows: [string, number][] }> = ({ rows }) => {
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return (
    <ul className="space-y-3">
      {rows.map(([name, n]) => (
        <li key={name} className="text-sm">
          <div className="flex justify-between mb-1"><span className="text-slate-700">{name}</span><span className="font-semibold text-slate-800">{n}</span></div>
          <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-primary-500 rounded-full" style={{ width: `${(n / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
};
const topBy = (items: InventoryItem[], key: (i: InventoryItem) => string) => {
  const m = new Map<string, number>();
  items.forEach(i => m.set(key(i), (m.get(key(i)) || 0) + 1));
  return Array.from(m).sort((a, b) => b[1] - a[1]).slice(0, 6);
};

/** Overview of the asset register: everything that is neither a kit nor sold, scrapped or lost. */
const Dashboard: React.FC = () => {
  const { items: all, ready } = useLists('items'), items = useMemo(() => all.filter(isActiveAsset), [all]);
  const [recent, setRecent] = useState<Movement[] | null>(null);
  useEffect(() => { apiService.getPaginated<Movement>('movements', 1, 6).then(r => setRecent(r.data)).catch(() => setRecent([])); }, []);

  const n = useMemo(() => ({
    assigned: items.filter(isWithPerson).length, stock: items.filter(isInStock).length,
    faulty: items.filter(i => i.status === ItemStatus.FAULTY).length, ordered: items.filter(i => i.status === ItemStatus.PURCHASED).length
  }), [items]);
  const low = useMemo(() => lowStock(all), [all]);
  const warranty = useMemo(() => items.filter(i => { const d = i.warranty ? daysBetween(todayYmd(), i.warranty) : -1; return d >= 0 && d <= 30; }).length, [items]);
  const cards: [string, number, string, string][] = [
    ['Assigned', n.assigned, 'fa-user-check', 'bg-blue-50 text-blue-700'], ['In stock', n.stock, 'fa-box', 'bg-amber-50 text-amber-700'],
    ['Faulty', n.faulty, 'fa-tools', 'bg-rose-50 text-rose-700'], ['On order', n.ordered, 'fa-truck', 'bg-slate-100 text-slate-600']
  ];

  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map(([label, value, icon, tone]) => (
          <div key={label} className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4">
            <span className={`w-11 h-11 rounded-xl hidden sm:flex items-center justify-center ${tone}`}><i className={`fas ${icon}`} aria-hidden="true"></i></span>
            <div><p className="text-sm text-slate-500">{label}</p><p className="text-2xl font-bold text-slate-800 poppins">{value.toLocaleString()}</p></div>
          </div>
        ))}
      </div>

      {!items.length ? <Card><EmptyState icon="fa-cube" title="No assets yet" hint="Add an asset or record a purchase to get started." action={<Button onClick={() => go('items')}>Open the asset register</Button>} /></Card> : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <Card title="Status">
            <Donut slices={[
              { label: 'Assigned', value: n.assigned, stroke: 'stroke-blue-500', dot: 'bg-blue-500' }, { label: 'In stock', value: n.stock, stroke: 'stroke-amber-500', dot: 'bg-amber-500' },
              { label: 'Faulty', value: n.faulty, stroke: 'stroke-rose-500', dot: 'bg-rose-500' }, { label: 'On order', value: n.ordered, stroke: 'stroke-slate-400', dot: 'bg-slate-400' }]} />
          </Card>
          <Card title="By category"><Bars rows={topBy(items, i => (i.category ? labelOf('ASSET_CATEGORY', i.category) : 'Other'))} /></Card>
          <Card title="By department"><Bars rows={topBy(items, i => i.department || 'No department')} /></Card>
        </div>
      )}

      {(low.length > 0 || warranty > 0) && (
        <Card title="Needs attention" icon="fa-triangle-exclamation">
          <ul className="space-y-2 text-sm text-slate-700">
            {low.map(c => <li key={c.category}><b>{c.label}</b>: {c.available} in stock, reminder at {c.threshold}</li>)}
            {warranty > 0 && <li>{warranty} {warranty === 1 ? 'warranty ends' : 'warranties end'} within 30 days</li>}
          </ul>
        </Card>
      )}

      <Card flush title="Latest movements" actions={<Button size="sm" tone="secondary" onClick={() => go('movements')}>See all</Button>}>
        <TableWrap>
          <table className="data-table">
            <thead><tr><th>When</th><th>Asset</th><th>From</th><th>To</th><th>What happened</th></tr></thead>
            <tbody>
              {recent?.map(m => <tr key={m.id}><td className="whitespace-nowrap">{formatDateTime(m.date)}</td><td className="font-semibold text-slate-800">{m.item}</td><td>{m.from || '—'}</td><td>{m.to || '—'}</td><td><StatusBadge status={m.status} /></td></tr>)}
              {recent && !recent.length && <EmptyRow span={5} icon="fa-exchange-alt" title="No movements yet" />}
            </tbody>
          </table>
        </TableWrap>
      </Card>
    </div>
  );
};

export default Dashboard;

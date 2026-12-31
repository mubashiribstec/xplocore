import React, { useState } from 'react';
import { InventoryItem, ItemStatus } from '../types.ts';
import { formatDate } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { can } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { isGone } from '../lib/stock.ts';
import { useLists } from '../lib/store.tsx';
import { matchesSearch } from '../lib/text.ts';
import { useAssetActions } from './AssetActions.tsx';
import AssetWindow from './AssetWindow.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Card, EmptyRow, Menu, PageActions, Button, SearchBox, Stat, StatusBadge, TableWrap, money, usePaged, useSorted } from './ui.tsx';

/** Assets that left the register. They can be put back. */
const GoneAssets: React.FC<{ sub?: string }> = ({ sub }) => {
  const { items, ready } = useLists('items'), [show, setShow] = useState<ItemStatus | ''>(''), [search, setSearch] = useState(''), { menu, dialogs } = useAssetActions(), prices = can('inv.costs');
  const gone = items.filter(isGone), list = gone.filter(i => (!show || i.status === show) && matchesSearch(search, [i.name, i.id, i.serial, i.buyerName, i.buyerContact, labelOf('ASSET_CATEGORY', i.category)]));
  const { rows, th } = useSorted(list, (i, k) => (k === 'cost' || k === 'salePrice' ? Number(i[k]) || 0 : (i as any)[k]), 'saleDate', true), paged = usePaged(rows);
  const stat = (s: ItemStatus, label: string, hint?: string) => <Stat label={label} value={gone.filter(i => i.status === s).length} hint={hint} active={show === s} onClick={() => setShow(show === s ? '' : s)} />;
  const sum = (l: InventoryItem[], k: 'cost' | 'salePrice') => l.reduce((s, i) => s + (Number(i[k]) || 0), 0);
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      {can('reports.view') && <PageActions><Button tone="secondary" icon="fa-chart-column" onClick={() => go('reports', 'disposed')}>Report by period</Button></PageActions>}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {stat(ItemStatus.SOLD, 'Sold', prices ? `for ${money(sum(gone.filter(i => i.status === ItemStatus.SOLD), 'salePrice'))}` : undefined)}
        {stat(ItemStatus.SCRAPPED, 'Scrapped', prices ? `bought for ${money(sum(gone.filter(i => i.status === ItemStatus.SCRAPPED), 'cost'))}` : undefined)}
        {stat(ItemStatus.LOST, 'Lost', prices ? `bought for ${money(sum(gone.filter(i => i.status === ItemStatus.LOST), 'cost'))}` : undefined)}
      </div>
      <SearchBox value={search} onChange={setSearch} label="Search" placeholder="Asset, buyer, serial number…" />
      <Card flush>
        <TableWrap label="Sold, scrapped and lost">
          <table className="data-table">
            <thead><tr>{th('name', 'Asset')}{th('status', 'What happened')}{th('saleDate', 'On')}{th('buyerName', 'Buyer')}{prices && th('cost', 'Bought for', 'num')}{prices && th('salePrice', 'Sold for', 'num')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(i => (
                <tr key={i.id}>
                  <td><button type="button" onClick={() => go('sales', i.id)} className="text-left font-semibold text-slate-800 hover:text-primary-700">{i.name}</button><span className="block text-xs text-slate-500">{[i.id, i.serial].filter(Boolean).join(' · ')}</span></td>
                  <td><StatusBadge status={i.status} /></td><td className="whitespace-nowrap">{formatDate(i.saleDate)}</td><td>{i.buyerName || '—'}{i.buyerContact && <span className="block text-xs text-slate-500">{i.buyerContact}</span>}</td>
                  {prices && <td className="num">{Number(i.cost) ? money(i.cost) : '—'}</td>}{prices && <td className="num">{i.status === ItemStatus.SOLD ? money(i.salePrice) : '—'}</td>}
                  <td className="text-right"><Menu label={`Actions for ${i.name}`} items={menu(i)} /></td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={7} icon="fa-tags" title={gone.length ? 'Nothing found' : 'Nothing was sold, scrapped or lost'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {sub && <AssetWindow key={sub} id={sub} onClose={() => go('sales')} />}
      {dialogs}
    </div>
  );
};
export default GoneAssets;

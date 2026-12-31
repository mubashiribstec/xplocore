import React, { useEffect, useState } from 'react';
import { AssetOverviewData, Movement } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { labelOf } from '../lib/lists.ts';
import { go } from '../lib/route.ts';
import { formatDateTime, monthLabel, monthShort, todayYmd } from '../lib/dates.ts';
import { plural } from '../lib/text.ts';
import AssetAlerts from './AssetAlerts.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Bar, Bars, ChartCard, TimeChart, short, shortMoney } from './Charts.tsx';
import { Button, Card, EmptyRow, EmptyState, Stat, StatusBadge, TableWrap, money } from './ui.tsx';

const AGES: [string, (y: number | null) => boolean][] = [['Under 1 year', y => y === 0], ['1 year', y => y === 1], ['2 years', y => y === 2], ['3 years', y => y === 3], ['4 years', y => y === 4], ['5 years or more', y => y !== null && y > 4], ['Not known', y => y === null]];

/** The asset register at a glance: everything that is neither a kit nor sold, scrapped or lost. */
const AssetOverview: React.FC = () => {
  const [data, setData] = useState<AssetOverviewData | null>(null), [error, setError] = useState(''), [recent, setRecent] = useState<Movement[] | null>(null);
  useEffect(() => {
    apiService.getAssetOverview().then(setData).catch(e => setError(e.message || 'Could not load this page'));
    apiService.getPaginated<Movement>('movements', 1, 6).then(r => setRecent(r.data)).catch(() => setRecent([]));
  }, []);
  if (error) return <Card><EmptyState icon="fa-plug" title={error} /></Card>;
  if (!data) return <PageSkeleton />;
  if (!data.total) return <Card><EmptyState icon="fa-cube" title="No assets yet" hint="Add an asset or record an order, and this page shows what you have." action={<Button onClick={() => go('items', can(['inv.manage', 'inv.procure']) ? 'new' : '')}>Open the asset register</Button>} /></Card>;

  const { states, value } = data, name = (id: string) => (id ? labelOf('ASSET_CATEGORY', id) : 'No category');
  const kinds: Bar[] = data.categories.filter(c => c.n > c.order).map(c => ({
    key: c.id, label: name(c.id), values: [c.people, c.stock, c.broken], more: c.order ? [{ name: 'more on order', value: String(c.order) }] : undefined, onClick: c.id ? () => go('items', `category/${c.id}`) : undefined
  }));
  const places: Bar[] = data.departments.map(d => ({ key: d.name || '', label: d.name || 'No department', values: [d.n], onClick: d.name ? () => go('items', `department/${d.name}`) : undefined }));
  const ages = AGES.map(([label, fits]) => ({ key: label, label, values: [data.ages.filter(a => fits(a.years)).reduce((n, a) => n + a.n, 0)] })).filter(a => a.values[0]);
  const spent = !!value && data.bought.some(m => m.cost), repairs = data.repairs?.some(m => m.n) ? data.repairs : null;
  const months = (list: AssetOverviewData['bought'], cost: boolean, one: string) => list.map(m => ({ label: monthShort(m.month), title: monthLabel(m.month), values: [cost ? m.cost || 0 : m.n], more: cost ? [{ value: String(m.n), name: m.n === 1 ? one : `${one}s` }] : m.cost ? [{ value: money(m.cost), name: 'paid' }] : undefined }));
  const costRows = (list: AssetOverviewData['bought']) => list.map(m => [monthLabel(m.month), m.n, ...(value ? [money(m.cost)] : [])]);
  return (
    <div className="space-y-5">
      <div className={`grid grid-cols-2 gap-3 ${value ? 'lg:grid-cols-3 xl:grid-cols-6' : 'lg:grid-cols-4'}`}>
        <Stat label="With staff" value={states.people.toLocaleString()} onClick={() => go('items', 'show/people')} />
        <Stat label="In stock" value={states.stock.toLocaleString()} onClick={() => go('items', 'show/stock')} />
        <Stat label="Out of order" value={states.broken.toLocaleString()} onClick={() => go('items', 'show/broken')} />
        <Stat label="On order" value={states.order.toLocaleString()} onClick={() => go('items', 'show/order')} />
        {value && <Stat label="Paid for them" value={<span title={money(value.cost)}>{shortMoney(value.cost)}</span>} hint={plural(data.total, 'asset')} />}
        {value && <Stat label="Worth today" value={<span title={money(value.today)}>{shortMoney(value.today)}</span>} hint={value.cost ? `${Math.round((value.today / value.cost) * 100)} % of the price` : undefined} />}
      </div>
      <div className="xl:columns-2 gap-5 *:break-inside-avoid *:mb-5">
        <ChartCard title="What there is" sub="Assets per category" names={['With staff', 'In stock', 'Out of order']} head={['Category', 'With staff', 'In stock', 'Out of order', 'On order']} rows={data.categories.map(c => [name(c.id), c.people, c.stock, c.broken, c.order])}>
          <Bars bars={kinds} names={['with staff', 'in stock', 'out of order']} />
        </ChartCard>
        <AssetAlerts alerts={data.alerts} today={todayYmd()} />
        <ChartCard title={spent ? 'Spent on assets' : 'Assets bought'} sub="Per month, by date of purchase" head={['Month', 'Assets', ...(value ? ['Price'] : [])]} rows={data.bought.some(m => m.n) ? costRows(data.bought) : []}>
          <TimeChart about={spent ? 'Money spent on assets per month' : 'Assets bought per month'} points={months(data.bought, spent, 'asset')} names={[spent ? 'spent' : 'bought']} format={spent ? shortMoney : undefined} axis={short} />
        </ChartCard>
        <ChartCard title="Where they are" sub="Assets per department" head={['Department', 'Assets']} rows={data.departments.map(d => [d.name || 'No department', d.n])}><Bars bars={places} names={['assets']} /></ChartCard>
        <ChartCard title="How old they are" sub="Years since the purchase, without orders" head={['Age', 'Assets']} rows={ages.map(a => [a.label, a.values[0]])}><Bars bars={ages} names={['assets']} /></ChartCard>
        {repairs && <ChartCard title="Repairs" sub="New tickets per month" head={['Month', 'Tickets', ...(value ? ['Cost'] : [])]} rows={costRows(repairs)}><TimeChart about="New repair tickets per month" points={months(repairs, false, 'ticket')} names={['tickets']} /></ChartCard>}
      </div>
      <Card flush title="Latest movements" icon="fa-exchange-alt" actions={<Button size="sm" tone="secondary" onClick={() => go('movements')}>See all</Button>}>
        <TableWrap>
          <table className="data-table">
            <thead><tr><th>Asset</th><th>What happened</th><th>From</th><th>To</th><th>When</th></tr></thead>
            <tbody>
              {recent?.map(m => <tr key={m.id}><td className="font-semibold text-slate-800">{m.item}</td><td><StatusBadge status={m.status} /></td><td>{m.from || '—'}</td><td>{m.to || '—'}</td><td className="whitespace-nowrap">{formatDateTime(m.date)}</td></tr>)}
              {recent && !recent.length && <EmptyRow span={5} icon="fa-exchange-alt" title="No movements yet" />}
            </tbody>
          </table>
        </TableWrap>
      </Card>
    </div>
  );
};
export default AssetOverview;

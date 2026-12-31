import React, { useState } from 'react';
import { HomeData } from '../types.ts';
import { can, feature } from '../lib/permissions.ts';
import { formatDate, soon } from '../lib/dates.ts';
import { go } from '../lib/route.ts';
import { Button, Card, Row, RowList } from './ui.tsx';

const FIRST = 6, MOST = 20;        // the server sends at most 20 of each kind
/** What somebody should look at: overdue passes, low stock, late repairs, services, warranties and licences that end. */
const AssetAlerts: React.FC<{ alerts: NonNullable<HomeData['inventory']>; today: string }> = ({ alerts, today }) => {
  const [all, setAll] = useState(false);
  const rows = [
    ...(alerts.overdue_passes || []).map(p => <Row key={`p${p.id}`} title={`${p.itemName} is overdue`} sub={`With ${p.personName}, expected back ${formatDate(p.expectedReturn)}`}><Button size="sm" tone="secondary" onClick={() => go('gate_pass', p.id)}>Open</Button></Row>),
    ...(alerts.low_stock || []).map(s => <Row key={s.category} title={`${s.label}: only ${s.available} left`} sub={`You are reminded at ${s.threshold}`}>{can('inv.procure') && feature('purchasing') && <Button size="sm" tone="secondary" onClick={() => go('purchases', 'reorder')}>Order</Button>}</Row>),
    ...(alerts.repairs || []).map(r => <Row key={`r${r.id}`} title={`${r.name}: repair is late`} sub={`${r.vendor ? `At ${r.vendor}, should` : 'Should'} have been ready ${formatDate(r.date)}`}>{can('inv.maintenance') && <Button size="sm" tone="secondary" onClick={() => go('maintenance', r.id)}>Open</Button>}</Row>),
    ...(alerts.services || []).map(s => <Row key={`v${s.id}`} title={`${s.name}: service`} sub={soon(today, s.date)}><Button size="sm" tone="secondary" onClick={() => go('items', s.id)}>Open</Button></Row>),
    ...(alerts.warranties || []).map(w => <Row key={`w${w.id}`} title={`${w.name}: warranty ends`} sub={soon(today, w.warranty)}><Button size="sm" tone="secondary" onClick={() => go('items', w.id)}>Open</Button></Row>),
    ...(alerts.licences || []).map(l => <Row key={`l${l.id}`} title={`${l.name}: licence ends`} sub={soon(today, l.date)}><Button size="sm" tone="secondary" onClick={() => go('licenses')}>Open</Button></Row>)
  ];
  const number = `${rows.length}${Object.values(alerts).some(l => l && l.length >= MOST) ? '+' : ''}`;
  return (
    <Card title={rows.length ? `Asset alerts (${number})` : 'Asset alerts'} icon="fa-triangle-exclamation">
      {!rows.length && <p className="text-sm text-slate-500">Everything is in order.</p>}
      <RowList>{all ? rows : rows.slice(0, FIRST)}</RowList>
      {rows.length > FIRST && <p className="pt-3 mt-3 border-t border-slate-100"><Button size="sm" tone="secondary" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${rows.length}`}</Button></p>}
    </Card>
  );
};
export default AssetAlerts;

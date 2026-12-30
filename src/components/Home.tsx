import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { HomeData, SystemSettings, User } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { labelOf } from '../lib/lists.ts';
import { daysBetween, formatDate, formatDateTime, formatTime } from '../lib/dates.ts';
import { Button, Card, EmptyState, StatusBadge, statusText } from './ui.tsx';
import { askRejectReason } from './Confirm.tsx';
import PageSkeleton from './Skeleton.tsx';

const Row: React.FC<{ title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode }> = ({ title, sub, children }) => (
  <li className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
    <div className="min-w-0"><p className="text-sm font-semibold text-slate-800">{title}</p>{sub && <p className="text-xs text-slate-500 mt-0.5">{sub}</p>}</div>
    {children && <div className="flex gap-2 shrink-0">{children}</div>}
  </li>
);
const List: React.FC<{ children: React.ReactNode }> = ({ children }) => <ul className="divide-y divide-slate-100">{children}</ul>;

/** First screen for everyone: what I need to do today. The server only sends what the role may see. */
const Home: React.FC<{ currentUser: User; settings: SystemSettings; onNavigate: (tab: string) => void; onLowStock: (n: number) => void }> = ({ currentUser, onNavigate, onLowStock }) => {
  const [data, setData] = useState<HomeData | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    try { const d = await apiService.getHome(); setData(d); setFailed(''); if (d.inventory?.low_stock) onLowStock(d.inventory.low_stock.length); }
    catch (e: any) { setFailed(e.message || 'Could not load this page'); }
  }, [onLowStock]);
  useEffect(() => { load(); }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); toast.success(done); await load(); }
    catch (e: any) { toast.error(e.message || 'That did not work'); }
    finally { setBusy(''); }
  };

  if (failed && !data) return <Card><EmptyState icon="fa-plug" title={failed} action={<Button onClick={load}>Try again</Button>} /></Card>;
  if (!data) return <PageSkeleton />;
  const { me, approvals, inventory, away } = data;
  const open = me.attendance?.open, today = me.attendance?.today;
  const hour = Number(data.now.slice(11, 13));
  const waiting = (approvals?.leave?.length || 0) + (approvals?.removals?.length || 0);
  const stockAlerts = inventory ? (inventory.low_stock?.length || 0) + (inventory.overdue_passes?.length || 0) + (inventory.warranties?.length || 0) : 0;

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xl font-bold text-slate-800 poppins">Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {currentUser.full_name}</p>
            <p className="text-sm text-slate-500 mt-1">
              {formatDate(data.today)}
              {me.attendance && (open ? ` · checked in at ${formatTime(open.check_in)}` : today?.check_out ? ` · worked ${formatTime(today.check_in)} – ${formatTime(today.check_out)}` : today ? ` · ${statusText(today.status)}` : ' · not checked in yet')}
            </p>
          </div>
          {me.attendance && (open
            ? <Button tone="secondary" icon="fa-sign-out-alt" busy={busy === 'out'} onClick={() => act('out', () => apiService.checkOut(), 'Checked out')}>Check out</Button>
            : !today && <Button icon="fa-sign-in-alt" busy={busy === 'in'} onClick={() => act('in', () => apiService.checkIn(), 'Checked in')}>Check in</Button>)}
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {approvals && (
          <Card title={waiting ? `Waiting for your decision (${waiting})` : 'Waiting for your decision'} icon="fa-inbox">
            {!waiting && <p className="text-sm text-slate-500">Nothing is waiting for you.</p>}
            <List>
              {approvals.leave?.map(l => (
                <Row key={l.id} title={`${l.username} · ${labelOf('LEAVE_TYPE', l.leave_type)}`} sub={`${formatDate(l.start_date)} – ${formatDate(l.end_date)}, ${l.days} day${Number(l.days) === 1 ? '' : 's'}${l.reason ? ` · ${l.reason}` : ''}`}>
                  <Button size="sm" tone="success" disabled={!!busy} onClick={() => act(l.id, () => apiService.decideLeave(l.id, 'APPROVED'), 'Leave approved')}>Approve</Button>
                  <Button size="sm" tone="secondary" disabled={!!busy} onClick={async () => { const note = await askRejectReason(l.username); if (note !== null) act(l.id, () => apiService.decideLeave(l.id, 'REJECTED', note), 'Leave rejected'); }}>Reject</Button>
                </Row>
              ))}
              {approvals.removals?.map(r => (
                <Row key={r.id} title={`${r.requested_by} · remove an attendance record`} sub={r.reason}>
                  <Button size="sm" tone="success" disabled={!!busy} onClick={() => act(r.id, () => apiService.decideAttendanceDelete(r.id, 'APPROVED'), 'Record removed')}>Approve</Button>
                  <Button size="sm" tone="secondary" disabled={!!busy} onClick={() => act(r.id, () => apiService.decideAttendanceDelete(r.id, 'REJECTED'), 'Request rejected')}>Reject</Button>
                </Row>
              ))}
            </List>
          </Card>
        )}

        {me.balances && (
          <Card title="My leave" icon="fa-calendar-alt" actions={<Button size="sm" tone="secondary" onClick={() => onNavigate('leaves')}>Request leave</Button>}>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {me.balances.map(b => (
                <div key={b.leave_type} className="rounded-xl bg-slate-50 p-3">
                  <p className="text-xs text-slate-600">{labelOf('LEAVE_TYPE', b.leave_type)}</p>
                  <p className="text-2xl font-bold text-slate-800">{b.remaining_days}</p>
                  <p className="text-xs text-slate-500">of {b.total_days} days left</p>
                </div>
              ))}
            </div>
            {!!me.requests?.length && <div className="mt-4 pt-4 border-t border-slate-100"><List>{me.requests.map(r => <Row key={r.id} title={`${formatDate(r.start_date)} – ${formatDate(r.end_date)}`} sub={labelOf('LEAVE_TYPE', r.leave_type)}><StatusBadge status={r.status} /></Row>)}</List></div>}
          </Card>
        )}

        <Card title="Announcements" icon="fa-bullhorn" actions={<Button size="sm" tone="secondary" onClick={() => onNavigate('announcements')}>See all</Button>}>
          {!data.announcements.length && <p className="text-sm text-slate-500">No announcements.</p>}
          <List>{data.announcements.map(a => (
            <Row key={a.id} title={<>{!!a.pinned && <i className="fas fa-thumbtack text-amber-700 mr-2" role="img" aria-label="Pinned"></i>}{a.title}</>} sub={<><span className="line-clamp-2 whitespace-pre-line text-slate-600">{a.body}</span>{a.posted_by_name || 'System'} · {formatDateTime(a.posted_at)}</>} />
          ))}</List>
        </Card>

        {inventory && (
          <Card title="Asset alerts" icon="fa-cube">
            {!stockAlerts && <p className="text-sm text-slate-500">Stock, gate passes and warranties are all in order.</p>}
            <List>
              {inventory.overdue_passes?.map(p => <Row key={p.id} title={`${p.itemName} is overdue`} sub={`With ${p.personName}, expected back ${formatDate(p.expectedReturn)}`}><Button size="sm" tone="secondary" onClick={() => onNavigate('gate_pass')}>Open</Button></Row>)}
              {inventory.low_stock?.map(s => <Row key={s.category} title={`${s.category} is running low`} sub={`${s.available} in stock, minimum ${s.threshold}`}>{can('inv.procure') && <Button size="sm" tone="secondary" onClick={() => onNavigate('reorder')}>Reorder</Button>}</Row>)}
              {inventory.warranties?.map(w => <Row key={w.id} title={w.name} sub={`Warranty ends ${formatDate(w.warranty)} (${daysBetween(data.today, w.warranty)} days)`} />)}
            </List>
          </Card>
        )}

        {away && (
          <Card title="On leave today" icon="fa-umbrella-beach">
            {!away.length && <p className="text-sm text-slate-500">Nobody is on leave today.</p>}
            <List>{away.map((a, i) => <Row key={i} title={a.username} sub={`${labelOf('LEAVE_TYPE', a.leave_type)}, until ${formatDate(a.end_date)}`} />)}</List>
          </Card>
        )}

        {!!me.assets.length && (
          <Card title="Equipment I have" icon="fa-laptop">
            <List>{me.assets.map(a => <Row key={a.id} title={a.name} sub={`${a.id}${a.serial ? ` · ${a.serial}` : ''}${a.assignmentDate ? ` · since ${formatDate(a.assignmentDate)}` : ''}`} />)}</List>
          </Card>
        )}

        {!!data.holidays.length && (
          <Card title="Coming holidays" icon="fa-calendar-day">
            <List>{data.holidays.map(h => <Row key={h.date} title={h.label} sub={formatDate(h.date)} />)}</List>
          </Card>
        )}
      </div>
    </div>
  );
};
export default Home;

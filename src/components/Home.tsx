import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { AttendanceRecord, HomeData, LeaveRequest, Loan, SystemSettings, User } from '../types.ts';
import { apiService } from '../api.ts';
import { can, feature } from '../lib/permissions.ts';
import { labelOf } from '../lib/lists.ts';
import { daysBetween, formatDate, formatDateTime, formatTime, monthLabel } from '../lib/dates.ts';
import { go } from '../lib/route.ts';
import { plural } from '../lib/text.ts';
import { Button, Card, EmptyState, Notice, Row, RowList, Stat, StatusBadge, money, statusText } from './ui.tsx';
import { askRejectReason, confirmDialog, promptDialog } from './Confirm.tsx';
import { CorrectionForm, correctionText, decideCorrection, mayAskCorrection } from './Corrections.tsx';
import { loanName } from './Loans.tsx';
import { RequestBadge, ownTitle, requestTitle } from './requestText.tsx';
import PageSkeleton from './Skeleton.tsx';

const Quiet: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-sm text-slate-500">{children}</p>;
/** "Fri, 2 Jan 2027 · in 3 days" */
const soon = (today: string, date: string) => { const n = daysBetween(today, date); return `${formatDate(date)} · ${n < 0 ? `${plural(-n, 'day')} ago` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`}`; };

const STEPS: Record<NonNullable<HomeData['setup']>[number]['id'], [string, string, string, string?]> = {
  company: ['Enter the company name and address', 'Printed on payslips, letters and gate passes', 'settings', 'company'],
  region: ['Choose the time zone and currency', 'Check-in times and "today" follow the time zone', 'settings', 'region'],
  departments: ['Add your departments', 'Used for access, reports and budgets', 'departments'],
  staff: ['Add your staff', 'One by one, or all at once from Excel', 'employees'],
  holidays: ['Enter the holidays', 'So they are not counted as absence or leave', 'lists', 'holidays'],
  email: ['Set up e-mail', 'For password links and messages to staff', 'settings', 'email']
};

/** First screen for everyone: what I need to do today. The server only sends what the role may see. */
const Home: React.FC<{ currentUser: User; settings: SystemSettings; /** For the small numbers in the menu. */ onCounted: (n: { low: number; requests: number }) => void }> = ({ currentUser, settings, onCounted }) => {
  const [data, setData] = useState<HomeData | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState('');
  const [correct, setCorrect] = useState<AttendanceRecord | null>(null);
  const load = useCallback(async () => {
    try { const d = await apiService.getHome(); setData(d); setFailed(''); onCounted({ low: d.inventory?.low_stock?.length || 0, requests: d.approvals?.requests?.length || 0 }); }
    catch (e: any) { setFailed(e.message || 'Could not load this page'); }
  }, [onCounted]);
  useEffect(() => {
    load();
    // A screen left open overnight must not show yesterday.
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); if (done) toast.success(done); await load(); }
    catch (e: any) { toast.error(e.message || 'That did not work', { duration: 7000 }); }
    finally { setBusy(''); }
  };
  const declineLeave = async (l: LeaveRequest) => { const note = await askRejectReason(l.username); if (note !== null) act(l.id, () => apiService.decideLeave(l.id, 'REJECTED', note), 'Leave declined'); };
  const approveLoan = async (l: Loan) => {
    if (await confirmDialog({ title: `Approve ${money(l.amount)} for ${l.employee_name}?`, body: `${money(Math.min(l.instalment, l.amount))} is taken from each salary, first in ${monthLabel(l.start_month)}. To change this, open the request under Payroll.`, confirmLabel: 'Approve' })) act(l.id, () => apiService.decideLoan(l.id, 'APPROVED'), `${loanName(l)} approved`);
  };
  const declineLoan = async (l: Loan) => {
    const note = await promptDialog({ title: `Decline the request of ${l.employee_name}?`, tone: 'danger', confirmLabel: 'Decline', input: { label: 'Reason (the person sees this)', optional: true } });
    if (note !== null) act(l.id, () => apiService.decideLoan(l.id, 'REJECTED', { note: note || undefined }), 'Request declined');
  };

  if (failed && !data) return <Card><EmptyState icon="fa-plug" title={failed} action={<Button onClick={load}>Try again</Button>} /></Card>;
  if (!data) return <PageSkeleton />;
  const { me, approvals, inventory, away, team, people, setup } = data;
  const clocks = !!me.attendance && settings.self_checkin !== false, open = me.attendance?.open, today = me.attendance?.today, forgotten = me.attendance?.forgotten;
  const hour = Number(data.now.slice(11, 13));
  const waiting = (approvals?.leave?.length || 0) + (approvals?.corrections?.length || 0) + (approvals?.loans?.length || 0) + (approvals?.requests?.length || 0);
  const alerts = inventory ? (inventory.low_stock?.length || 0) + (inventory.overdue_passes?.length || 0) + (inventory.warranties?.length || 0) + (inventory.licences?.length || 0) + (inventory.services?.length || 0) + (inventory.repairs?.length || 0) : 0;
  const confirm = settings.confirm_receipt ? me.assets.filter(a => !a.confirmed_at && !(a.kit_parent_id && me.assets.some(k => k.id === a.kit_parent_id))) : [];
  const hr = [...(people?.leaving || []).map(p => ({ ...p, text: 'Last day' })), ...(people?.probation || []).map(p => ({ ...p, text: 'Probation ends' })), ...(people?.documents || []).map(p => ({ ...p, text: `${p.what} expires` }))].sort((a, b) => a.date.localeCompare(b.date));
  const state = !me.attendance ? '' : open ? ` · checked in at ${formatTime(open.check_in)}` : today?.check_out ? ` · worked ${formatTime(today.check_in)} to ${formatTime(today.check_out)}` : today ? ` · ${statusText(today.status)}` : clocks ? ' · not checked in yet' : '';

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xl font-bold text-slate-800 poppins">Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {currentUser.full_name}</p>
            <p className="text-sm text-slate-500 mt-1">{formatDate(data.today)}{state}</p>
          </div>
          {clocks && (open
            ? <Button tone="secondary" icon="fa-right-from-bracket" busy={busy === 'out'} onClick={() => act('out', async () => { const r = await apiService.checkOut(); toast.success(`Checked out after ${(r.minutes / 60).toFixed(1)} hours`); }, '')}>Check out</Button>
            : !today && <Button icon="fa-right-to-bracket" busy={busy === 'in'} onClick={() => act('in', () => apiService.checkIn(), 'Checked in')}>Check in</Button>)}
        </div>
      </Card>

      {forgotten && (
        <Notice tone="warning" action={mayAskCorrection() && <Button size="sm" onClick={() => setCorrect(forgotten)}>Enter when you left</Button>}>
          You did not check out on {formatDate(forgotten.date)} (in at {formatTime(forgotten.check_in)}). {mayAskCorrection() ? '' : 'Please tell your manager when you left.'}
        </Notice>
      )}
      {me.to_acknowledge.map(a => (
        <Notice key={a.id} tone="warning" action={<Button size="sm" onClick={() => go('announcements', a.id)}>Read and confirm</Button>}>Please read <b>{a.title}</b> and confirm that you have read it.</Notice>
      ))}

      {confirm.length > 0 && <Notice tone="warning" action={<Button size="sm" onClick={() => go('my-assets')}>Look and confirm</Button>}>You were given {confirm.length === 1 ? <b>{confirm[0].name}</b> : `${confirm.length} things`}. Please confirm that you have {confirm.length === 1 ? 'it' : 'them'}.</Notice>}

      {setup && (
        <Card title={`First steps (${setup.filter(s => s.done).length} of ${setup.length} done)`} icon="fa-flag-checkered" actions={<Button size="sm" tone="secondary" onClick={() => act('setup', () => apiService.updateSettings({ setup_hidden: true }), 'Hidden')}>Hide this list</Button>}>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {setup.map(s => {
              const [title, hint, tab, sub] = STEPS[s.id];
              return (
                <li key={s.id}>
                  <button type="button" onClick={() => go(tab, sub)} className="w-full h-full text-left flex items-start gap-3 rounded-xl border border-slate-200 p-3.5 hover:bg-slate-50">
                    <i className={`fas ${s.done ? 'fa-circle-check text-emerald-700' : 'fa-circle text-slate-300'} mt-0.5`} role="img" aria-label={s.done ? 'Done' : 'To do'}></i>
                    <span className="min-w-0"><span className={`block text-sm font-semibold ${s.done ? 'text-slate-500' : 'text-slate-800'}`}>{title}</span><span className="block text-xs text-slate-500 mt-0.5">{hint}</span></span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {approvals && (
          <Card title={waiting ? `Waiting for your decision (${waiting})` : 'Waiting for your decision'} icon="fa-inbox">
            {!waiting && <Quiet>Nothing is waiting for you.</Quiet>}
            <RowList>
              {approvals.leave?.map(l => (
                <Row key={l.id} title={`${l.username}: ${labelOf('LEAVE_TYPE', l.leave_type)}`} sub={<>{formatDate(l.start_date)}{l.end_date !== l.start_date && ` to ${formatDate(l.end_date)}`}, {Number(l.days) === 0.5 ? 'half a day' : plural(l.days || 0, 'day')}{l.first_approved_by && ' · approved by the manager'}{l.reason && <span className="block">“{l.reason}”</span>}</>}>
                  <Button size="sm" tone="success" disabled={!!busy} onClick={() => act(l.id, async () => { const r = await apiService.decideLeave(l.id, 'APPROVED'); toast.success(r.first_approved ? 'Approved. HR gives the final approval.' : 'Leave approved'); }, '')}>Approve</Button>
                  <Button size="sm" tone="secondary" disabled={!!busy} onClick={() => declineLeave(l)}>Decline</Button>
                </Row>
              ))}
              {approvals.corrections?.map(c => (
                <Row key={c.id} title={`${c.requested_by}: attendance`} sub={<>{correctionText(c)}<span className="block">“{c.reason}”</span></>}>
                  <Button size="sm" tone="success" disabled={!!busy} onClick={async () => { if (await decideCorrection(c, 'APPROVED')) load(); }}>Approve</Button>
                  <Button size="sm" tone="secondary" disabled={!!busy} onClick={async () => { if (await decideCorrection(c, 'REJECTED')) load(); }}>Decline</Button>
                </Row>
              ))}
              {approvals.loans?.map(l => (
                <Row key={l.id} title={`${l.employee_name}: ${loanName(l).toLowerCase()} of ${money(l.amount)}`} sub={l.reason && `“${l.reason}”`}>
                  <Button size="sm" tone="success" disabled={!!busy} onClick={() => approveLoan(l)}>Approve</Button>
                  <Button size="sm" tone="secondary" disabled={!!busy} onClick={() => declineLoan(l)}>Decline</Button>
                </Row>
              ))}
              {approvals.requests?.map(r => (
                <Row key={r.id} title={<>{r.person_name}: {requestTitle(r).replace(/^[A-Z]/, c => c.toLowerCase())}{r.urgency === 'HIGH' && <> <StatusBadge status="FAULTY" label="Urgent" /></>}</>} sub={r.details && `“${r.details.slice(0, 160)}”`}>
                  <Button size="sm" tone="secondary" onClick={() => go('requests', r.id)}>Handle</Button>
                </Row>
              ))}
            </RowList>
          </Card>
        )}

        {team && (
          <Card title="My team today" icon="fa-users" actions={<Button size="sm" tone="secondary" onClick={() => go('attendance')}>Open the day</Button>}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Stat label="At work" value={team.in} hint={team.late ? `${team.late} came late` : undefined} />
              <Stat label="Finished" value={team.done} />
              <Stat label="On leave" value={team.on_leave} />
              <Stat label="Not here" value={team.waiting.length + team.absent} hint={team.off ? `${team.off} have a day off` : undefined} />
            </div>
            {!!team.waiting.length && <p className="text-sm text-slate-600 mt-4"><b className="font-semibold text-slate-800">Not checked in:</b> {team.waiting.slice(0, 8).join(', ')}{team.waiting.length > 8 && ` and ${team.waiting.length - 8} more`}</p>}
          </Card>
        )}

        {me.balances && (
          <Card title="My leave" icon="fa-calendar-alt" actions={<Button size="sm" tone="secondary" onClick={() => go('leaves', 'new')}>Ask for leave</Button>}>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {me.balances.map(b => <Stat key={b.leave_type} label={labelOf('LEAVE_TYPE', b.leave_type)} value={b.remaining_days} hint={`of ${Number(b.total_days) + Number(b.carried_days || 0)} days left`} />)}
            </div>
            {!!me.requests?.length && <div className="mt-4 pt-4 border-t border-slate-100"><RowList>{me.requests.map(r => <Row key={r.id} title={`${formatDate(r.start_date)}${r.end_date !== r.start_date ? ` to ${formatDate(r.end_date)}` : ''}`} sub={labelOf('LEAVE_TYPE', r.leave_type)}><StatusBadge status={r.status} /></Row>)}</RowList></div>}
          </Card>
        )}

        {feature('announcements') && (
          <Card title="Announcements" icon="fa-bullhorn" actions={<Button size="sm" tone="secondary" onClick={() => go('announcements')}>See all</Button>}>
            {!data.announcements.length && <Quiet>No announcements.</Quiet>}
            <RowList>{data.announcements.map(a => (
              <Row key={a.id} title={<>{!!a.pinned && <i className="fas fa-thumbtack text-amber-700 mr-2" role="img" aria-label="Pinned"></i>}{a.title}</>} sub={<><span className="line-clamp-2 whitespace-pre-line text-slate-600">{a.body}</span>{a.posted_by_name || 'System'} · {formatDateTime(a.posted_at)}</>} />
            ))}</RowList>
          </Card>
        )}

        {!!hr.length && (
          <Card title="Staff matters" icon="fa-user-check">
            <RowList>{hr.map((p, i) => <Row key={i} title={`${p.name}: ${p.text.charAt(0).toLowerCase()}${p.text.slice(1)}`} sub={soon(data.today, p.date)}>{can('hr.view') && <Button size="sm" tone="secondary" onClick={() => go('employees', p.id)}>Open</Button>}</Row>)}</RowList>
          </Card>
        )}

        {inventory && (
          <Card title="Asset alerts" icon="fa-cube">
            {!alerts && <Quiet>Everything is in order.</Quiet>}
            <RowList>
              {inventory.overdue_passes?.map(p => <Row key={p.id} title={`${p.itemName} is overdue`} sub={`With ${p.personName}, expected back ${formatDate(p.expectedReturn)}`}><Button size="sm" tone="secondary" onClick={() => go('gate_pass', p.id)}>Open</Button></Row>)}
              {inventory.low_stock?.map(s => <Row key={s.category} title={`${s.label}: only ${s.available} left`} sub={`You are reminded at ${s.threshold}`}>{can('inv.procure') && feature('purchasing') && <Button size="sm" tone="secondary" onClick={() => go('purchases', 'reorder')}>Order</Button>}</Row>)}
              {inventory.repairs?.map(r => <Row key={r.id} title={`${r.name}: repair is late`} sub={`${r.vendor ? `At ${r.vendor}, should` : 'Should'} have been ready ${formatDate(r.date)}`}>{can('inv.maintenance') && <Button size="sm" tone="secondary" onClick={() => go('maintenance', r.id)}>Open</Button>}</Row>)}
              {inventory.services?.map(s => <Row key={s.id} title={`${s.name}: service`} sub={soon(data.today, s.date)}><Button size="sm" tone="secondary" onClick={() => go('items', s.id)}>Open</Button></Row>)}
              {inventory.warranties?.map(w => <Row key={w.id} title={`${w.name}: warranty ends`} sub={soon(data.today, w.warranty)}><Button size="sm" tone="secondary" onClick={() => go('items', w.id)}>Open</Button></Row>)}
              {inventory.licences?.map(l => <Row key={l.id} title={`${l.name}: licence ends`} sub={soon(data.today, l.date)}><Button size="sm" tone="secondary" onClick={() => go('licenses')}>Open</Button></Row>)}
            </RowList>
          </Card>
        )}

        {away && (
          <Card title="On leave today" icon="fa-umbrella-beach" actions={<Button size="sm" tone="secondary" onClick={() => go('leaves', 'calendar')}>Calendar</Button>}>
            {!away.length && <Quiet>Nobody is on leave today.</Quiet>}
            <RowList>{away.map((a, i) => <Row key={i} title={a.username} sub={`${labelOf('LEAVE_TYPE', a.leave_type)}${a.half_day ? ', half a day' : `, until ${formatDate(a.end_date)}`}`} />)}</RowList>
          </Card>
        )}

        {(!!me.assets.length || !!me.asked.length) && (
          <Card title="My assets" icon="fa-laptop" actions={<Button size="sm" tone="secondary" onClick={() => go('my-assets')}>{feature('requests') ? 'Report or ask' : 'Details'}</Button>}>
            {!!me.assets.length && <RowList>{me.assets.slice(0, 6).map(a => <Row key={a.id} title={a.name} sub={`${a.id}${a.serial ? ` · ${a.serial}` : ''}${a.assignmentDate ? ` · since ${formatDate(a.assignmentDate)}` : ''}`} />)}</RowList>}
            {me.assets.length > 6 && <p className="pt-3 text-xs text-slate-500">and {me.assets.length - 6} more</p>}
            {!!me.asked.length && <div className={me.assets.length ? 'mt-4 pt-4 border-t border-slate-100' : ''}><RowList>{me.asked.map(r => <Row key={r.id} title={ownTitle(r)} sub={formatDate(r.created_at)}><RequestBadge status={r.status} /></Row>)}</RowList></div>}
          </Card>
        )}

        {!!me.loans.length && (
          <Card title="My advances and loans" icon="fa-hand-holding-dollar" actions={<Button size="sm" tone="secondary" onClick={() => go('my-payslips')}>Details</Button>}>
            <RowList>{me.loans.map(l => <Row key={l.id} title={`${loanName(l)} of ${money(l.amount)}`} sub={l.status === 'ACTIVE' ? `${money(l.balance)} still open` : 'Waiting for a decision'}><StatusBadge status={l.status} /></Row>)}</RowList>
          </Card>
        )}

        {(!!data.holidays.length || !!people?.birthdays?.length) && (
          <Card title={people?.birthdays?.length ? 'Holidays and birthdays' : 'Coming holidays'} icon="fa-calendar-day">
            <RowList>
              {people?.birthdays?.map((b, i) => <Row key={`b${i}`} title={<><i className="fas fa-cake-candles text-rose-700 mr-2" aria-hidden="true"></i>{b.name}</>} sub={`Birthday · ${soon(data.today, b.date)}`} />)}
              {data.holidays.map(h => <Row key={h.date} title={h.label} sub={soon(data.today, h.date)} />)}
            </RowList>
          </Card>
        )}
      </div>
      {correct && <CorrectionForm record={correct} onClose={() => setCorrect(null)} onSaved={() => { setCorrect(null); load(); }} />}
    </div>
  );
};
export default Home;

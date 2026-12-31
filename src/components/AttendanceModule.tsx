import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AttendanceCorrection, AttendanceRecord, AttendanceSummary, Employee, HomeData, SystemSettings, User } from '../types.ts';
import { apiService } from '../api.ts';
import { can, seesOthers } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { useLists } from '../lib/store.tsx';
import { html, raw } from '../lib/html.ts';
import { printPaper } from '../lib/papers.ts';
import { addDaysYmd, formatDate, formatTime, monthKey, monthLabel, parseDate, todayYmd, toYmd } from '../lib/dates.ts';
import { matchesSearch, plural, statusText } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { useLatest } from '../lib/useLatest.ts';
import { confirmDialog } from './Confirm.tsx';
import { CorrectionForm, CorrectionList, mayAskCorrection } from './Corrections.tsx';
import { PersonMonth, TeamMonth } from './AttendanceMonth.tsx';
import DaySheet from './DaySheet.tsx';
import Modal from './Modal.tsx';
import { Button, Card, EmptyRow, Field, Menu, MonthPicker, Notice, PageActions, SearchBox, StatusBadge, SubmitButton, TableWrap, Tabs, inputCls, usePaged, useSorted } from './ui.tsx';

const STATUSES: AttendanceRecord['status'][] = ['PRESENT', 'LATE', 'HALF-DAY', 'ABSENT', 'ON-LEAVE'];
const hoursOf = (r: AttendanceRecord) => {
  const a = parseDate(r.check_in), b = parseDate(r.check_out);
  return a && b ? Math.max(0, (b.getTime() - a.getTime()) / 3600000) : 0;
};
type View = 'day' | 'month' | 'list';
type OwnDay = NonNullable<HomeData['me']['attendance']>;

const AttendanceModule: React.FC<{ currentUser: User; settings: SystemSettings; sub?: string }> = ({ currentUser, settings, sub }) => {
  const { employees } = useLists('employees');
  const manage = can('hr.attendance.manage'), others = seesOthers() || manage, clocks = settings.self_checkin !== false;
  const today = todayYmd();
  const [month, setMonth] = useState(monthKey());
  const first: View = manage ? 'day' : 'month', view: View = sub === 'month' || sub === 'list' ? sub : first;
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [requests, setRequests] = useState<AttendanceCorrection[]>([]);
  const [own, setOwn] = useState<OwnDay | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ record?: AttendanceRecord; employee_id?: string; date?: string } | null>(null);
  const [correct, setCorrect] = useState<{ record?: AttendanceRecord } | null>(null);
  const [person, setPerson] = useState<string | null>(null);

  const latest = useLatest();
  const load = useCallback(async () => {
    try {
      const [y, m] = month.split('-').map(Number);
      const all = await latest(Promise.all([
        apiService.getAttendance({ from: `${month}-01`, to: `${month}-${new Date(y, m, 0).getDate()}` }), apiService.getAttendanceSummary(month),
        apiService.getCorrections('PENDING').catch(() => []), apiService.getOwnDay().catch(() => null)
      ]));
      if (!all) return;
      const [rec, sum, req, me] = all;
      setRecords(rec); setSummary(sum); setRequests(req); setOwn(me);
    } catch (e: any) { toast.error(e.message || 'Could not load attendance'); }
  }, [month, latest]);
  useEffect(() => { load(); }, [load]);

  const isMine = useCallback((r: { user_id?: string | null; employee_id?: string | null }) => r.user_id === currentUser.id || (!!currentUser.employee_id && r.employee_id === currentUser.employee_id), [currentUser.id, currentUser.employee_id]);
  const mine = requests.filter(isMine), waiting = manage ? requests.filter(r => !isMine(r)) : [];
  const unfinished = useMemo(() => (manage ? records.filter(r => r.check_in && !r.check_out && toYmd(r.date) < addDaysYmd(today, -1)) : []), [records, manage, today]);
  const list = useMemo(() => records.filter(r => matchesSearch(search, [r.username, r.status, r.note])), [records, search]);
  const { rows: ordered, th } = useSorted(list, (r, k) => (k === 'date' ? toYmd(r.date) : k === 'hours' ? hoursOf(r) || '' : k === 'status' ? statusText(r.status) : k === 'in' ? r.check_in?.slice(11) : k === 'out' ? r.check_out?.slice(11) : r.username)), paged = usePaged(ordered);
  const people = summary?.rows || [];
  const me = people.find(isMine), alone = !others || (people.length === 1 && !!me);
  const opened = person ? people.find(r => r.employee_id === person) : null;
  const recordsOf = (r: { employee_id: string; user_id: string | null }) => records.filter(x => x.employee_id === r.employee_id || (!!r.user_id && x.user_id === r.user_id));

  const [checkIn, checkingIn] = useAsyncAction(async () => {
    try { const r = await apiService.checkIn(); toast.success(`Checked in at ${formatTime(r.check_in)}${r.status === 'LATE' ? ' (late)' : ''}`); await load(); }
    catch (e: any) { toast.error(e.message || 'Check-in failed', { duration: 7000 }); }
  });
  const [checkOut, checkingOut] = useAsyncAction(async () => {
    try { const r = await apiService.checkOut(); toast.success(`Checked out after ${(r.minutes / 60).toFixed(1)} hours`); await load(); }
    catch (e: any) { toast.error(e.message || 'Check-out failed', { duration: 7000 }); }
  });
  const remove = async (r: AttendanceRecord) => {
    if (!await confirmDialog({ title: 'Delete this entry?', body: `${r.username}, ${formatDate(r.date)}`, tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.del('attendance', r.id); toast.success('Entry deleted'); await load(); }
    catch (e: any) { toast.error(e.message || 'Could not delete', { duration: 7000 }); }
  };
  const print = async () => {
    if (!summary) return;
    const cols: [string, (r: AttendanceSummary['rows'][number]) => unknown][] = [['Working days', r => r.working_days], ['Present', r => r.present], ['On days off', r => r.days_off_worked], ['Late', r => r.late], ['Half day', r => r.half_day], ['Leave', r => r.on_leave], ['Unpaid leave', r => r.unpaid_leave], ['Absent', r => r.absent], ['Hours', r => Number(r.hours).toFixed(1)], ['Overtime', r => (Number(r.overtime) + Number(r.overtime_off)).toFixed(1)]];
    const ok = await printPaper({
      title: `Attendance ${monthLabel(month)}`, heading: 'Attendance', sub: monthLabel(month), styles: '.right{text-align:right}',
      body: html`<table><thead><tr><th>Name</th><th>Department</th>${cols.map(([n]) => raw(html`<th class="right">${n}</th>`))}</tr></thead><tbody>${people.filter(r => r.is_active || r.records > 0).map(r => raw(html`<tr><td>${r.name}</td><td>${r.department || ''}</td>${cols.map(([, f]) => raw(html`<td class="right">${f(r)}</td>`))}</tr>`))}</tbody></table>`
    });
    if (!ok) toast.error('Allow pop-ups to print');
  };

  const state = own?.open ? `Checked in at ${formatTime(own.open.check_in)}${toYmd(own.open.date) === today ? '' : ` on ${formatDate(own.open.date)}`}` : own?.today ? (own.today.check_out ? `Worked ${formatTime(own.today.check_in)} to ${formatTime(own.today.check_out)}` : statusText(own.today.status)) : 'Not checked in yet';
  const day = (date: string, record?: AttendanceRecord) => setEditing(record ? { record } : { employee_id: opened?.employee_id, date });

  return (
    <div className="space-y-5">
      <PageActions>
        {mayAskCorrection() && <Button tone="secondary" icon="fa-calendar-plus" onClick={() => setCorrect({})}>Add a missing day</Button>}
        <Menu label="More" items={[
          { label: 'Record attendance for one person', icon: 'fa-user-pen', onClick: () => setEditing({}), hidden: !manage },
          { label: 'Print month', icon: 'fa-print', onClick: print, hidden: !others },
          { label: 'Export as CSV', icon: 'fa-file-csv', onClick: () => apiService.exportCsv('attendance').catch(e => toast.error(e.message)), hidden: !can('data.export') },
          { label: 'Holidays', icon: 'fa-umbrella-beach', onClick: () => go('lists', 'holidays'), hidden: !can('hr.calendar') },
          { label: 'Shifts', icon: 'fa-clock', onClick: () => go('lists', 'shifts'), hidden: !can('hr.calendar') }
        ]} />
      </PageActions>

      {clocks && own && (
        <Card>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div><p className="font-bold text-slate-800">{state}</p><p className="text-sm text-slate-500 mt-0.5">{formatDate(today)}{summary && !summary.server_stamped ? ' · times come from this device until an administrator confirms the time zone' : ''}</p></div>
            {own.open ? <Button tone="secondary" icon="fa-right-from-bracket" busy={checkingOut} onClick={() => checkOut()}>Check out</Button> : !own.today && <Button icon="fa-right-to-bracket" busy={checkingIn} onClick={() => checkIn()}>Check in</Button>}
          </div>
        </Card>
      )}
      {own?.forgotten && (
        <Notice tone="warning" action={mayAskCorrection() && <Button size="sm" onClick={() => setCorrect({ record: own.forgotten! })}>Enter when you left</Button>}>
          You did not check out on {formatDate(own.forgotten.date)} (in at {formatTime(own.forgotten.check_in)}).
        </Notice>
      )}
      {mine.length > 0 && <Card title="My requests" icon="fa-hourglass-half"><CorrectionList rows={mine} records={records} mine={() => true} onChanged={load} /></Card>}
      {waiting.length > 0 && <Card title={`Corrections to decide (${waiting.length})`} icon="fa-inbox"><CorrectionList rows={waiting} records={records} mine={() => false} onChanged={load} /></Card>}
      {unfinished.length > 0 && (
        <Card title={`Without a check-out (${unfinished.length})`} icon="fa-clock">
          <ul className="divide-y divide-slate-100 max-h-64 overflow-y-auto custom-scrollbar">
            {unfinished.map(r => <li key={r.id} className="py-2.5 first:pt-0 flex items-center justify-between gap-3 text-sm"><span><b className="font-semibold text-slate-800">{r.username}</b> <span className="text-slate-500">· {formatDate(r.date)}, in at {formatTime(r.check_in)}</span></span><Button size="sm" tone="secondary" onClick={() => setEditing({ record: r })}>Enter the time</Button></li>)}
          </ul>
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<View> label="View" value={view} onChange={v => go('attendance', v === first ? '' : v)} options={[...(manage ? [{ value: 'day' as const, label: 'Day', icon: 'fa-list-check' }] : []), { value: 'month', label: 'Month', icon: 'fa-calendar-days' }, { value: 'list', label: 'List', icon: 'fa-list' }]} />
        {view !== 'day' && <div className="flex flex-wrap items-center gap-3">{!alone && <SearchBox value={search} onChange={setSearch} label="Find a person" placeholder="Name…" className="w-full sm:w-48" />}<MonthPicker value={month} onChange={setMonth} max={monthKey()} /></div>}
      </div>

      {view === 'day' ? <DaySheet today={today} stamp={`${own?.today?.id || ''}|${own?.today?.check_out || ''}`} onSaved={load} /> : !summary ? <Card><p className="py-10 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-2xl" aria-label="Loading"></i></p></Card> : view === 'month' ? (
        <Card flush>
          {alone && me ? <PersonMonth row={me} month={month} today={today} records={recordsOf(me)} onDay={mayAskCorrection() ? (_d, r) => r && setCorrect({ record: r }) : undefined} />
            : <TeamMonth rows={people} month={month} today={today} search={search} onOpen={r => setPerson(r.employee_id)} />}
        </Card>
      ) : (
        <Card flush>
          <TableWrap label="Attendance entries">
            <table className="data-table">
              <thead><tr>{th('date', 'Date')}{!alone && th('name', 'Name')}{th('in', 'In')}{th('out', 'Out')}{th('hours', 'Hours', 'num')}{th('status', 'Status')}<th>Note</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {paged.rows.map(r => {
                  const asked = requests.some(q => q.attendance_id === r.id);
                  return (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap">{formatDate(r.date)}</td>{!alone && <td className="font-semibold text-slate-800">{r.username}</td>}
                      <td>{formatTime(r.check_in)}</td><td>{formatTime(r.check_out)}</td><td className="num">{hoursOf(r) ? hoursOf(r).toFixed(1) : '—'}</td><td><StatusBadge status={r.status} /></td>
                      <td className="max-w-56 truncate" title={r.note || undefined}>{r.note || ''}</td>
                      <td className="text-right">
                        {manage && !isMine(r) ? <Menu label={`Actions for ${r.username}, ${formatDate(r.date)}`} items={[{ label: 'Edit', icon: 'fa-pen', onClick: () => setEditing({ record: r }) }, { label: 'Delete', icon: 'fa-trash', tone: 'danger', onClick: () => remove(r) }]} />
                          : isMine(r) && (asked ? <span className="text-xs text-amber-800">Correction asked</span> : mayAskCorrection() && <Button size="sm" tone="secondary" onClick={() => setCorrect({ record: r })}>Correct</Button>)}
                      </td>
                    </tr>
                  );
                })}
                {!list.length && <EmptyRow span={8} icon="fa-calendar-xmark" title={search ? 'Nothing found' : `Nothing recorded in ${monthLabel(month)}`} />}
              </tbody>
            </table>
          </TableWrap>
          {paged.pager}
          {list.length > 0 && <p className="px-5 py-3 border-t border-slate-100 text-xs text-slate-500">{plural(list.length, 'entry', 'entries')}, {list.reduce((s, r) => s + hoursOf(r), 0).toFixed(1)} hours</p>}
        </Card>
      )}

      {opened && (
        <Modal size="lg" title={`${opened.name}, ${monthLabel(month)}`} onClose={() => setPerson(null)}>
          <div className="-m-5 sm:-m-6"><PersonMonth row={opened} month={month} today={today} records={recordsOf(opened)} onDay={manage && !isMine(opened) ? day : undefined} /></div>
        </Modal>
      )}
      {editing && <EntryForm {...editing} employees={employees} today={today} settings={settings} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {correct && <CorrectionForm record={correct.record} onClose={() => setCorrect(null)} onSaved={() => { setCorrect(null); load(); }} />}
    </div>
  );
};

/** Entry made or corrected by someone with "Record attendance". */
const EntryForm: React.FC<{ record?: AttendanceRecord; employee_id?: string; date?: string; employees: Employee[]; today: string; settings: SystemSettings; onClose: () => void; onSaved: () => void }> = ({ record, employee_id, date, employees, today, settings, onClose, onSaved }) => {
  const staff = useMemo(() => employees.filter(e => e.is_active !== false).sort((a, b) => a.name.localeCompare(b.name)), [employees]);
  const clock = (v?: string | null) => (v ? String(v).slice(11, 16) : '');
  const [f, setF] = useState({
    employee_id: record?.employee_id || employee_id || '', date: record ? toYmd(record.date) : date || today, status: record?.status || 'PRESENT',
    in: record ? clock(record.check_in) : settings.working_hours_start || '09:00', out: record ? clock(record.check_out) : settings.working_hours_end || '17:00', note: record?.note || ''
  });
  const timed = ['PRESENT', 'LATE', 'HALF-DAY'].includes(f.status);
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    // A check-out earlier than the check-in means the shift ended after midnight.
    const outDay = f.in && f.out && f.out < f.in ? addDaysYmd(f.date, 1) : f.date;
    const body = { date: f.date, status: f.status, note: f.note.trim() || null, check_in: timed && f.in ? `${f.date} ${f.in}:00` : null, check_out: timed && f.out ? `${outDay} ${f.out}:00` : null };
    try {
      if (record) await apiService.update('attendance', record.id, body); else await apiService.create('attendance', { ...body, employee_id: f.employee_id });
      toast.success('Attendance saved');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save', { duration: 7000 }); }
  });
  return (
    <Modal size="sm" title={record ? `${record.username}, ${formatDate(record.date)}` : 'Record attendance'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {!record && <Field label="Person"><select required className={inputCls} value={f.employee_id} onChange={e => setF({ ...f, employee_id: e.target.value })}><option value="">Choose a person…</option>{staff.map(e => <option key={e.id} value={e.id}>{e.name}{e.department ? `, ${e.department}` : ''}</option>)}</select></Field>}
        <div className="grid grid-cols-2 gap-4">
          <Field label="Date"><input required type="date" max={today} className={inputCls} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Status"><select className={inputCls} value={f.status} onChange={e => setF({ ...f, status: e.target.value as AttendanceRecord['status'] })}>{STATUSES.map(s => <option key={s} value={s}>{statusText(s)}</option>)}</select></Field>
          {timed && <Field label="Came at"><input type="time" className={inputCls} value={f.in} onChange={e => setF({ ...f, in: e.target.value })} /></Field>}
          {timed && <Field label="Left at" hint={f.date === today ? 'Empty = still at work' : undefined}><input type="time" className={inputCls} value={f.out} onChange={e => setF({ ...f, out: e.target.value })} /></Field>}
        </div>
        <Field label="Note"><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        <SubmitButton busy={busy} icon="fa-check">Save</SubmitButton>
      </form>
    </Modal>
  );
};
export default AttendanceModule;

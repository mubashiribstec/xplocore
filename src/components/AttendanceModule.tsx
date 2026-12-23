import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { confirmDialog, promptDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { AttendanceRecord, AttendanceDeleteRequest, AttendanceSummary, User, Employee, SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { html, raw, printDocument } from '../lib/html.ts';
import { parseDate, formatDate, formatTime, formatDateTime, todayYmd, addDaysYmd, monthKey, monthLabel, ymdLocal } from '../lib/dates.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import Modal from './Modal.tsx';
import DaySheet from './DaySheet.tsx';
import HolidayManager from './HolidayManager.tsx';
import ShiftManager from './ShiftManager.tsx';
import { Button, Field, SubmitButton, StatusBadge, inputCls, TableWrap } from './ui.tsx';

interface AttendanceModuleProps {
  currentUser: User;
  allUsers: User[];
  employees: Employee[];
  settings: SystemSettings;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUSES: AttendanceRecord['status'][] = ['PRESENT', 'LATE', 'HALF-DAY', 'ABSENT', 'ON-LEAVE'];
// Calendar codes sent by the server (see server/services/attendance.js).
const DOT: Record<string, { mark: string; cls: string; label: string }> = {
  P: { mark: 'P', cls: 'bg-emerald-100 text-emerald-800', label: 'Present' }, L: { mark: 'L', cls: 'bg-amber-100 text-amber-900', label: 'Late' },
  D: { mark: '½', cls: 'bg-violet-100 text-violet-800', label: 'Half day' }, V: { mark: 'V', cls: 'bg-blue-100 text-blue-800', label: 'On leave' },
  U: { mark: 'U', cls: 'bg-slate-200 text-slate-800', label: 'Unpaid leave' }, A: { mark: 'A', cls: 'bg-rose-100 text-rose-800', label: 'Absent' },
  H: { mark: 'H', cls: 'bg-cyan-100 text-cyan-900', label: 'Holiday' }, O: { mark: '·', cls: 'text-slate-500', label: 'Day off' }
};
const pad = (n: number) => String(n).padStart(2, '0');

/** Hours between two wall-clock date-times (0 when either is missing). */
const hoursBetween = (start?: string | null, end?: string | null) => {
  const a = parseDate(start), b = parseDate(end);
  if (!a || !b) return 0;
  return Math.max(0, (b.getTime() - a.getTime()) / 3600000);
};

const AttendanceModule: React.FC<AttendanceModuleProps> = ({ currentUser, employees, settings }) => {
  const canManage = can('hr.attendance.manage');
  const today = todayYmd();
  const [month, setMonth] = useState(monthKey());
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [requests, setRequests] = useState<AttendanceDeleteRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'matrix' | 'list' | 'day'>(canManage ? 'day' : 'matrix');
  const [dialog, setDialog] = useState<'' | 'holidays' | 'shifts'>('');
  const [ledgerLimit, setLedgerLimit] = useState(50);
  const [editing, setEditing] = useState<{ record?: AttendanceRecord } | null>(null);

  const [year, monthIdx] = month.split('-').map(Number);
  const daysInMonth = new Date(year, monthIdx, 0).getDate();
  const dayNumbers = useMemo(() => Array.from({ length: daysInMonth }, (_, i) => i + 1), [daysInMonth]);
  const years = useMemo(() => { const y = new Date().getFullYear(); return Array.from({ length: 6 }, (_, i) => y - 4 + i); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // The month plus the day before it, so last night's open session is always included.
      const from = addDaysYmd(`${month}-01`, -1);
      const to = `${month}-${pad(daysInMonth)}`;
      const [rec, sum, req] = await Promise.all([
        apiService.getAttendance({ from, to }),
        apiService.getAttendanceSummary(month),
        apiService.get<AttendanceDeleteRequest>('attendance_delete_requests', { status: 'PENDING' }).catch(() => [])
      ]);
      setRecords(rec);
      setSummary(sum);
      setRequests(req);
    } catch (err: any) {
      toast.error(err.message || 'Could not load attendance');
    } finally { setLoading(false); }
  }, [month, daysInMonth]);
  useEffect(() => { load(); }, [load]);

  const isMine = useCallback((r: { user_id?: string | null; employee_id?: string | null }) =>
    r.user_id === currentUser.id || (!!currentUser.employee_id && r.employee_id === currentUser.employee_id), [currentUser.id, currentUser.employee_id]);

  const monthRecords = useMemo(() => records.filter(r => ymdLocal(r.date).startsWith(month)), [records, month]);
  const myRecords = useMemo(() => records.filter(isMine), [records, isMine]);
  // Only a session from today or last night can still be closed by its owner.
  const openSession = useMemo(() => myRecords.find(r => r.check_in && !r.check_out && ymdLocal(r.date) >= addDaysYmd(today, -1)), [myRecords, today]);
  const checkedInToday = useMemo(() => myRecords.some(r => ymdLocal(r.date) === today), [myRecords, today]);
  const missingCheckout = useMemo(() => records.filter(r => r.check_in && !r.check_out && ymdLocal(r.date) < addDaysYmd(today, -1)), [records, today]);

  const hoursByPerson = useMemo(() => {
    const weekStart = addDaysYmd(today, -((new Date().getDay() + 6) % 7));       // Monday
    const map = new Map<string, { month: number; week: number }>();
    for (const r of monthRecords) {
      const h = hoursBetween(r.check_in, r.check_out);
      for (const key of [r.employee_id && `e:${r.employee_id}`, r.user_id && `u:${r.user_id}`]) {
        if (!key) continue;
        const slot = map.get(key) || { month: 0, week: 0 };
        slot.month += h;
        if (ymdLocal(r.date) >= weekStart) slot.week += h;
        map.set(key, slot);
      }
    }
    return map;
  }, [monthRecords, today]);
  const hoursFor = (row: { employee_id: string; user_id: string | null }) =>
    hoursByPerson.get(`e:${row.employee_id}`) || (row.user_id ? hoursByPerson.get(`u:${row.user_id}`) : undefined) || { month: 0, week: 0 };
  const myHours = hoursByPerson.get(`u:${currentUser.id}`) || { month: 0, week: 0 };

  const [checkIn, checkingIn] = useAsyncAction(async () => {
    try {
      const r = await apiService.checkIn();
      toast.success(`Checked in at ${formatTime(r.check_in)}${r.status === 'LATE' ? ' (late)' : ''}`);
      await load();
    } catch (err: any) { toast.error(err.message || 'Check-in failed'); }
  });
  const [checkOut, checkingOut] = useAsyncAction(async () => {
    try {
      const r = await apiService.checkOut();
      toast.success(`Checked out — ${(r.minutes / 60).toFixed(1)} hours`);
      await load();
    } catch (err: any) { toast.error(err.message || 'Check-out failed'); }
  });

  const removeRecord = async (r: AttendanceRecord) => {
    if (!await confirmDialog({ title: 'Delete this attendance record?', body: `${r.username}, ${formatDate(r.date)}`, tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.del('attendance', r.id); toast.success('Record deleted'); await load(); }
    catch (err: any) { toast.error(err.message || 'Delete failed'); }
  };
  const requestRemoval = async (r: AttendanceRecord) => {
    const reason = await promptDialog({ title: 'Ask to remove this record', body: `Your record for ${formatDate(r.date)}. A manager decides.`, confirmLabel: 'Send request', input: { label: 'Reason' } });
    if (!reason || !reason.trim()) return;
    try { await apiService.requestAttendanceDelete(r.id, reason.trim()); toast.success('Request sent for review'); await load(); }
    catch (err: any) { toast.error(err.message || 'Could not send the request'); }
  };
  const decide = async (req: AttendanceDeleteRequest, status: 'APPROVED' | 'REJECTED') => {
    try { await apiService.decideAttendanceDelete(req.id, status); toast.success(`Request ${status.toLowerCase()}`); await load(); }
    catch (err: any) { toast.error(err.message || 'Could not update the request'); }
  };

  const printSummary = async () => {
    if (!summary) return;
    const rows = summary.rows.filter(r => r.is_active);
    const ok = await printDocument({
      title: `Attendance ${monthLabel(month)}`,
      body: html`<h1>${settings.software_name || 'Attendance'} — Attendance Summary</h1>
        <p class="muted">${monthLabel(month)} · printed ${formatDateTime(new Date())} by ${currentUser.full_name}</p>
        <table><thead><tr><th>Name</th><th>Department</th><th class="right">Working days</th><th class="right">Present</th><th class="right">Late</th>
        <th class="right">Half day</th><th class="right">Leave</th><th class="right">Unpaid leave</th><th class="right">Absent</th><th class="right">Hours</th></tr></thead><tbody>
        ${rows.map(r => raw(html`<tr><td>${r.name}</td><td>${r.department || ''}</td><td class="right">${r.working_days}</td><td class="right">${r.present}</td>
          <td class="right">${r.late}</td><td class="right">${r.half_day}</td><td class="right">${r.on_leave}</td><td class="right">${r.unpaid_leave}</td>
          <td class="right">${r.absent}</td><td class="right">${hoursFor(r).month.toFixed(1)}</td></tr>`))}
        </tbody></table>`
    });
    if (!ok) toast.error('Allow pop-ups to print the summary');
  };

  const requestFor = (attendanceId: string) => requests.find(q => q.attendance_id === attendanceId);

  return (
    <div className="space-y-5 animate-fadeIn">
      <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-6">
          <div className="w-11 h-11 bg-primary-50 rounded-2xl flex items-center justify-center text-primary-600 text-lg border border-primary-100"><i className="fas fa-clock-rotate-left"></i></div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">My attendance today</h3>
            <p className="text-slate-600 text-sm">
              {openSession ? `Checked in at ${formatTime(openSession.check_in)} (${formatDate(openSession.date)})` : checkedInToday ? 'Today is complete' : 'You have not checked in today'}
              {summary && !summary.server_stamped ? ' · times come from this device until an admin confirms the time zone' : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {openSession ? (
            <button type="button" onClick={checkOut} disabled={checkingOut} className="px-4 py-2.5 bg-rose-600 text-white rounded-xl font-bold text-sm hover:bg-rose-700 transition flex items-center gap-2 disabled:opacity-60">
              <i className="fas fa-sign-out-alt"></i> Check Out
            </button>
          ) : (
            <button type="button" onClick={checkIn} disabled={checkingIn || checkedInToday} className="px-4 py-2.5 bg-primary-600 text-white rounded-xl font-bold text-sm hover:bg-primary-700 transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">
              <i className="fas fa-sign-in-alt"></i> Check In
            </button>
          )}
          {canManage && <><Button tone="secondary" icon="fa-calendar-day" onClick={() => setDialog('holidays')}>Holidays</Button><Button tone="secondary" icon="fa-business-time" onClick={() => setDialog('shifts')}>Shifts</Button></>}
        </div>
      </div>

      {canManage && requests.length > 0 && (
        <div className="bg-white border border-amber-200 rounded-2xl p-5 space-y-3">
          <p className="text-amber-700 text-xs font-bold"><i className="fas fa-inbox mr-2"></i>{requests.length} removal request{requests.length === 1 ? '' : 's'} waiting</p>
          {requests.map(q => {
            const rec = records.find(r => r.id === q.attendance_id);
            return (
              <div key={q.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-amber-50/50 border border-amber-100 rounded-xl">
                <div className="text-xs">
                  <p className="font-bold text-slate-800">{q.requested_by}{rec ? ` · ${formatDate(rec.date)} (${formatTime(rec.check_in)} → ${formatTime(rec.check_out)})` : ''}</p>
                  <p className="text-slate-500">“{q.reason}” · {formatDateTime(q.timestamp)}</p>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button type="button" onClick={() => decide(q, 'APPROVED')} className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-xs font-bold">Delete record</button>
                  <button type="button" onClick={() => decide(q, 'REJECTED')} className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-lg text-xs font-bold">Reject</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {canManage && missingCheckout.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-3">
          <p className="text-amber-700 text-xs font-bold"><i className="fas fa-clock mr-2"></i>{missingCheckout.length} check-in{missingCheckout.length === 1 ? '' : 's'} without a check-out</p>
          <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar">
            {missingCheckout.map(s => (
              <div key={s.id} className="flex items-center justify-between p-3 bg-white border border-amber-100 rounded-xl">
                <p className="text-xs"><b className="text-slate-800">{s.username}</b> <span className="text-slate-500">· {formatDate(s.date)} · in at {formatTime(s.check_in)}</span></p>
                <button type="button" onClick={() => setEditing({ record: s })} className="px-3 py-1.5 bg-amber-700 text-white rounded-lg text-xs font-bold hover:bg-amber-700">Set check-out</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className={`${viewMode === 'day' ? 'lg:col-span-4 !p-3' : 'lg:col-span-2'} bg-white p-6 rounded-2xl border border-slate-100 shadow-sm flex flex-wrap items-center justify-between gap-3`}>
          {viewMode !== 'day' && <div className="flex items-center gap-3">
            <select aria-label="Month" value={monthIdx - 1} onChange={e => setMonth(`${year}-${pad(Number(e.target.value) + 1)}`)} className="bg-white rounded-xl px-4 py-2 font-bold text-slate-700 text-sm">
              {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
            </select>
            <select aria-label="Year" value={year} onChange={e => setMonth(`${e.target.value}-${pad(monthIdx)}`)} className="bg-white rounded-xl px-4 py-2 font-bold text-slate-700 text-sm">
              {(years.includes(year) ? years : [year, ...years]).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>}
          <div className="flex items-center gap-2">
            <div className="flex bg-slate-50 p-1 rounded-xl border border-slate-200">
              {canManage && <button type="button" onClick={() => setViewMode('day')} className={`px-4 py-2.5 rounded-lg text-sm font-bold transition ${viewMode === 'day' ? 'bg-primary-600 text-white' : 'text-slate-500'}`}>Day</button>}
              <button type="button" onClick={() => setViewMode('matrix')} className={`px-4 py-2.5 rounded-lg text-sm font-bold transition ${viewMode === 'matrix' ? 'bg-primary-600 text-white' : 'text-slate-500'}`}>Month</button>
              <button type="button" onClick={() => setViewMode('list')} className={`px-4 py-2.5 rounded-lg text-sm font-bold transition ${viewMode === 'list' ? 'bg-primary-600 text-white' : 'text-slate-500'}`}>List</button>
            </div>
            <button type="button" onClick={printSummary} title="Print monthly summary" aria-label="Print monthly summary" className="px-3 py-2 bg-blue-50 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold hover:bg-blue-600 hover:text-white transition"><i className="fas fa-print"></i></button>
            {canManage && (
              <button type="button" onClick={() => apiService.exportCsv('attendance').catch(e => toast.error(e.message))} title="Export to CSV" aria-label="Export to CSV" className="px-3 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold hover:bg-emerald-700 hover:text-white transition"><i className="fas fa-file-csv"></i></button>
            )}
          </div>
        </div>
        {viewMode !== 'day' && <>
        <div className="bg-white px-6 py-4 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-center">
          <span className="text-xs text-slate-500 font-bold">My hours this week</span>
          <span className="text-2xl font-bold text-primary-600">{myHours.week.toFixed(1)}</span>
        </div>
        <div className="bg-white px-6 py-4 rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-center">
          <span className="text-xs text-slate-500 font-bold">My hours in {MONTHS[monthIdx - 1]}</span>
          <span className="text-2xl font-bold text-primary-600">{myHours.month.toFixed(1)}</span>
        </div>
        </>}
      </div>

      {loading && !summary ? (
        <div className="bg-white rounded-2xl border border-slate-100 p-16 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-2xl"></i></div>
      ) : viewMode === 'day' ? <DaySheet today={today} onSaved={load} /> : viewMode === 'matrix' ? (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden animate-slideUp">
          <TableWrap stack={false}>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-xs font-bold text-slate-500">
                  <th className="sticky left-0 bg-slate-50 px-4 py-3 z-10 min-w-[130px]">Person</th>
                  {dayNumbers.map(d => <th key={d} className="px-0 py-3 text-center min-w-[24px]">{d}</th>)}
                  <th className="px-2 py-3 text-center">Hours</th>
                  <th className="px-3 py-3 text-right min-w-[110px]">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {(summary?.rows || []).filter(r => r.is_active || r.present > 0).map(row => (
                  <tr key={row.employee_id} className="hover:bg-slate-50 transition group">
                    <td className="sticky left-0 bg-white group-hover:bg-slate-50 px-4 py-2 z-10 border-r border-slate-50">
                      <p className="text-xs font-bold text-slate-700">{row.name}</p>
                      <p className="text-xs text-slate-500">{row.department || ''}</p>
                    </td>
                    {dayNumbers.map(d => {
                      const code = row.days?.[d] || '';
                      const dot = DOT[code];
                      return (
                        <td key={d} className="px-0 py-2 text-center">
                          <div title={dot ? `${d} ${MONTHS[monthIdx - 1]}: ${dot.label}` : undefined} className={`w-5 h-5 rounded mx-auto flex items-center justify-center text-xs font-semibold ${dot ? dot.cls : ''}`}>{dot ? dot.mark : ''}</div>
                        </td>
                      );
                    })}
                    <td className="px-2 py-2 text-center text-xs font-bold text-primary-700">{hoursFor(row).month.toFixed(1)}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 rounded text-xs font-bold" title="Present">{row.present}P</span>
                        {row.late > 0 && <span className="px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded text-xs font-bold" title="Late">{row.late}L</span>}
                        {row.on_leave + row.unpaid_leave > 0 && <span className="px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded text-xs font-bold" title="On leave">{row.on_leave + row.unpaid_leave}V</span>}
                        <span className="px-1.5 py-0.5 bg-rose-50 text-rose-700 rounded text-xs font-bold" title="Absent">{row.absent}A</span>
                      </div>
                    </td>
                  </tr>
                ))}
                {summary && summary.rows.length === 0 && <tr><td colSpan={dayNumbers.length + 3} className="py-16 text-center text-slate-500 font-bold text-xs">No staff records in your scope</td></tr>}
              </tbody>
            </table>
          </TableWrap>
          <div className="px-6 py-3 border-t border-slate-50 flex flex-wrap gap-4 text-xs text-slate-500 font-bold">
            {Object.entries(DOT).map(([k, v]) => <span key={k} className="flex items-center gap-1.5"><span className={`w-5 h-5 rounded flex items-center justify-center font-semibold ${v.cls}`}>{v.mark}</span>{v.label}</span>)}
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
          <TableWrap>
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-slate-500 text-xs font-bold">
                <tr>
                  <th className="px-6 py-5">Date</th><th className="px-6 py-5">Person</th><th className="px-6 py-5">Time</th>
                  <th className="px-6 py-5">Hours</th><th className="px-6 py-5 text-center">Status</th><th className="px-6 py-5 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {monthRecords.slice(0, ledgerLimit).map(record => {
                  const hours = hoursBetween(record.check_in, record.check_out);
                  const pending = requestFor(record.id);
                  return (
                    <tr key={record.id} className="hover:bg-slate-50/50">
                      <td className="px-6 py-4 text-xs font-bold">{formatDate(record.date)}</td>
                      <td className="px-6 py-4 text-xs text-primary-600 font-bold">{record.username}</td>
                      <td className="px-6 py-4 text-xs text-slate-500">{formatTime(record.check_in)} <i className="fas fa-arrow-right mx-1 opacity-20"></i> {formatTime(record.check_out)}</td>
                      <td className="px-6 py-4 text-xs font-bold text-slate-700">{hours > 0 ? hours.toFixed(1) : '-'}</td>
                      <td className="px-6 py-4 text-center"><StatusBadge status={record.status} /></td>
                      <td className="px-6 py-4">
                        <div className="flex justify-center gap-2">
                          {canManage ? (
                            <>
                              <button type="button" onClick={() => setEditing({ record })} title="Edit" aria-label="Edit" className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 flex items-center justify-center"><i className="fas fa-edit text-xs"></i></button>
                              <button type="button" onClick={() => removeRecord(record)} title="Delete" aria-label="Delete" className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-500 hover:text-white transition flex items-center justify-center"><i className="fas fa-trash-alt text-xs"></i></button>
                            </>
                          ) : isMine(record) ? (
                            pending
                              ? <span className="text-xs font-bold text-amber-700">Removal requested</span>
                              : <button type="button" onClick={() => requestRemoval(record)} className="px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 font-bold text-xs border border-amber-100 hover:bg-amber-100">Request removal</button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {monthRecords.length === 0 && <tr><td colSpan={6} className="py-16 text-center text-slate-500 font-bold text-xs">No attendance recorded in {monthLabel(month)}</td></tr>}
              </tbody>
            </table>
          </TableWrap>
          {monthRecords.length > ledgerLimit && (
            <div className="p-4 text-center border-t border-slate-50">
              <button type="button" onClick={() => setLedgerLimit(l => l + 100)} className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-600">Show more ({monthRecords.length - ledgerLimit} left)</button>
            </div>
          )}
        </div>
      )}

      <HolidayManager isOpen={dialog === 'holidays'} onClose={() => { setDialog(''); load(); }} />
      <ShiftManager isOpen={dialog === 'shifts'} onClose={() => { setDialog(''); load(); }} />
      {editing && (
        <AttendanceEntryModal
          record={editing.record} employees={employees} today={today}
          defaultStart={settings.working_hours_start || '09:00'} defaultEnd={settings.working_hours_end || '17:00'}
          onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }}
        />
      )}
    </div>
  );
};

interface EntryProps {
  record?: AttendanceRecord;
  employees: Employee[];
  today: string;
  defaultStart: string;
  defaultEnd: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Manual entry / correction by someone with "Manage attendance". */
const AttendanceEntryModal: React.FC<EntryProps> = ({ record, employees, today, defaultStart, defaultEnd, onClose, onSaved }) => {
  const staff = useMemo(() => employees.filter(e => e.is_active !== false).sort((a, b) => a.name.localeCompare(b.name)), [employees]);
  const hm = (v?: string | null) => (v ? String(v).slice(11, 16) : '');
  const [f, setF] = useState({
    employee_id: record?.employee_id || '',
    date: record ? ymdLocal(record.date) : today,
    status: record?.status || 'PRESENT',
    checkIn: record ? hm(record.check_in) : defaultStart,
    checkOut: record ? hm(record.check_out) : defaultEnd,
    note: record?.note || ''
  });
  const timed = f.status === 'PRESENT' || f.status === 'LATE' || f.status === 'HALF-DAY';

  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    // A check-out earlier than the check-in means the shift ended after midnight.
    const outDate = timed && f.checkIn && f.checkOut && f.checkOut < f.checkIn ? addDaysYmd(f.date, 1) : f.date;
    const body = {
      date: f.date, status: f.status, note: f.note || null,
      check_in: timed && f.checkIn ? `${f.date} ${f.checkIn}:00` : null,
      check_out: timed && f.checkOut ? `${outDate} ${f.checkOut}:00` : null
    };
    try {
      if (record) await apiService.update('attendance', record.id, body);
      else await apiService.create('attendance', { ...body, employee_id: f.employee_id });
      toast.success('Attendance saved');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save'); }
  });

  return (
    <Modal title={record ? `Edit attendance — ${record.username}` : 'Log attendance for staff'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {!record && (
          <Field label="Staff member">
            <select required className={inputCls} value={f.employee_id} onChange={e => setF({ ...f, employee_id: e.target.value })}>
              <option value="">— Choose —</option>
              {staff.map(e => <option key={e.id} value={e.id}>{e.name}{e.department ? ` · ${e.department}` : ''}{e.user_id ? '' : ' (no login)'}</option>)}
            </select>
          </Field>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="Date"><input required type="date" max={today} className={inputCls} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Status">
            <select className={inputCls} value={f.status} onChange={e => setF({ ...f, status: e.target.value as AttendanceRecord['status'] })}>
              {STATUSES.map(s => <option key={s} value={s}>{s.replace('-', ' ')}</option>)}
            </select>
          </Field>
          {timed && (
            <>
              <Field label="Check-in"><input type="time" className={inputCls} value={f.checkIn} onChange={e => setF({ ...f, checkIn: e.target.value })} /></Field>
              <Field label="Check-out" hint="Leave empty if still at work"><input type="time" className={inputCls} value={f.checkOut} onChange={e => setF({ ...f, checkOut: e.target.value })} /></Field>
            </>
          )}
        </div>
        <Field label="Note (optional)"><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        <SubmitButton busy={busy} icon="fa-check">Save attendance</SubmitButton>
      </form>
    </Modal>
  );
};

export default AttendanceModule;

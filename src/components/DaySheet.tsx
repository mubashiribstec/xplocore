import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { DaySheetData } from '../types.ts';
import { apiService } from '../api.ts';
import { addDaysYmd, formatDate } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { matchesSearch } from '../lib/text.ts';
import { Button, Card, EmptyRow, IconButton, Notice, SearchBox, TableWrap, inputCls } from './ui.tsx';

type Line = { status: string; check_in: string; check_out: string };
const CHOICES: [string, string][] = [['PRESENT', 'Present'], ['LATE', 'Late'], ['HALF-DAY', 'Half day'], ['ABSENT', 'Absent'], ['ON-LEAVE', 'On leave']];
const timed = (s: string) => s === 'PRESENT' || s === 'LATE' || s === 'HALF-DAY';

/** One day for the whole team: see who is in, and fill in people who do not check in themselves. */
const DaySheet: React.FC<{ today: string; /** Changes when entries were changed outside this sheet. */ stamp?: string; onSaved: () => void }> = ({ today, stamp, onSaved }) => {
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<DaySheetData | null>(null);
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [busy, setBusy] = useState(false);
  const [dept, setDept] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const load = useCallback(async (d: string) => {
    try {
      const r = await apiService.getDaySheet(d);
      setData(r); setLines({});
    } catch (e: any) { toast.error(e.message || 'Could not load the day'); }
  }, []);
  useEffect(() => { setErrors({}); load(date); }, [date, stamp, load]);

  const rows = useMemo(() => (data?.rows || []).filter(r => (!dept || r.department === dept) && matchesSearch(search, [r.name, r.department])), [data, dept, search]);
  const depts = useMemo(() => Array.from(new Set((data?.rows || []).map(r => r.department).filter(Boolean))) as string[], [data]);
  const saved = (r: DaySheetData['rows'][number]): Line => ({ status: r.record?.status || '', check_in: r.record?.check_in || '', check_out: r.record?.check_out || '' });
  const lineOf = (r: DaySheetData['rows'][number]) => lines[r.employee_id] || saved(r);
  const set = (r: DaySheetData['rows'][number], patch: Partial<Line>) => setLines(prev => {
    const next = { ...lineOf(r), ...patch };
    // Fill the shift times when someone is marked present, and drop them for absences.
    if (patch.status && timed(patch.status) && !next.check_in) { next.check_in = r.shift_start; if (date !== today) next.check_out = r.shift_end; }
    if (patch.status && !timed(patch.status)) { next.check_in = ''; next.check_out = ''; }
    return { ...prev, [r.employee_id]: next };
  });
  const open = rows.filter(r => !r.self && !r.locked && !lineOf(r).status && r.working && !r.leave), locked = rows.filter(r => r.locked).length;
  const markPresent = () => open.forEach(r => set(r, { status: 'PRESENT' }));
  const changed = Object.keys(lines).filter(id => lines[id].status);

  const save = async () => {
    setBusy(true);
    try {
      const r = await apiService.saveDaySheet(date, changed.map(employee_id => ({ employee_id, ...lines[employee_id] })));
      setErrors(Object.fromEntries(r.errors.map(e => [e.employee_id, e.error])));
      if (r.errors.length) toast.error(`${r.saved} saved, ${r.errors.length} not saved. See the notes in red.`);
      else toast.success(`Attendance saved for ${r.saved} ${r.saved === 1 ? 'person' : 'people'}`);
      await load(date);
      onSaved();
    } catch (e: any) { toast.error(e.message || 'Could not save'); }
    finally { setBusy(false); }
  };

  const count = (f: (s: string, r: DaySheetData['rows'][number]) => boolean) => (data?.rows || []).filter(r => f(lineOf(r).status, r)).length;
  const summary: [string, number][] = [
    ['In', count(s => timed(s))], ['Late', count(s => s === 'LATE')], ['On leave', count((s, r) => s === 'ON-LEAVE' || (!s && !!r.leave && !r.leave.half_day))],
    ['Absent', count(s => s === 'ABSENT')], ['Not recorded', count((s, r) => !s && r.working && !(r.leave && !r.leave.half_day))]
  ];

  return (
    <Card flush>
      <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-center gap-3">
        <IconButton icon="fa-chevron-left" label="Day before" onClick={() => setDate(addDaysYmd(date, -1))} />
        <input type="date" aria-label="Day" max={today} value={date} onChange={e => e.target.value && setDate(e.target.value)} className={`${inputCls} !w-44`} />
        <IconButton icon="fa-chevron-right" label="Day after" disabled={date >= today} onClick={() => setDate(addDaysYmd(date, 1))} />
        {depts.length > 1 && (
          <select aria-label="Department" className={`${inputCls} !w-48`} value={dept} onChange={e => setDept(e.target.value)}>
            <option value="">All departments</option>{depts.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        )}
        {(data?.rows.length || 0) > 12 && <SearchBox value={search} onChange={setSearch} label="Find a person" placeholder="Name…" className="w-full sm:w-48" />}
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Button tone="secondary" icon="fa-user-check" disabled={!open.length} onClick={markPresent}>Mark the rest present{open.length ? ` (${open.length})` : ''}</Button>
          <Button icon="fa-save" busy={busy} disabled={!changed.length} onClick={save}>Save{changed.length ? ` (${changed.length})` : ''}</Button>
        </div>
      </div>
      <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
        {summary.map(([label, n]) => <span key={label}><b className="text-slate-800">{n}</b> {label.toLowerCase()}</span>)}
        {data?.holiday && <span className="font-semibold text-cyan-800">Holiday</span>}
      </div>
      {locked > 0 && <div className="p-4 border-b border-slate-100"><Notice>{locked === rows.length ? `${formatDate(date)} is already paid` : `For ${locked} ${locked === 1 ? 'person' : 'people'} this day is already paid`}, so the attendance is locked. To change it, undo the payslip under Payroll first.</Notice></div>}
      <TableWrap label="Attendance of the day">
        <table className="data-table">
          <thead><tr><th>Name</th><th>Department</th><th>Attendance</th><th>In</th><th>Out</th></tr></thead>
          <tbody>
            {rows.map(r => {
              const l = lineOf(r);
              return (
                <tr key={r.employee_id} className={lines[r.employee_id] ? 'bg-primary-50/40' : ''}>
                  <td><span className="font-semibold text-slate-800">{r.name}</span>{r.locked && <i className="fas fa-lock text-xs text-slate-500 ml-2" role="img" aria-label="Already paid"></i>}{errors[r.employee_id] && <span className="block text-xs text-rose-700">{errors[r.employee_id]}</span>}</td>
                  <td>{r.department || '—'}</td>
                  <td>
                    <select aria-label={`Attendance of ${r.name}`} disabled={r.self || r.locked} title={r.self ? 'You cannot record your own attendance' : r.locked ? 'Already paid' : undefined} className={`${inputCls} !w-40 !py-2`} value={l.status} onChange={e => set(r, { status: e.target.value })}>
                      <option value="" disabled={!!r.record}>{r.leave ? `Leave: ${labelOf('LEAVE_TYPE', r.leave.type)}${r.leave.half_day ? ' (half)' : ''}` : r.working ? 'Not recorded' : data?.holiday ? 'Holiday' : 'Day off'}</option>
                      {CHOICES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                    </select>
                  </td>
                  {(['check_in', 'check_out'] as const).map(k => (
                    <td key={k}><input type="time" aria-label={`${k === 'check_in' ? 'Check-in' : 'Check-out'} of ${r.name}`} disabled={r.self || r.locked || !timed(l.status)} className={`${inputCls} !w-32 !py-2`} value={l[k]} onChange={e => set(r, { [k]: e.target.value })} /></td>
                  ))}
                </tr>
              );
            })}
            {data && !rows.length && <EmptyRow span={5} icon="fa-users" title="No staff for this day" />}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
};
export default DaySheet;

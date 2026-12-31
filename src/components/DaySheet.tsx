import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { DaySheetData } from '../types.ts';
import { apiService } from '../api.ts';
import { addDaysYmd, formatDate } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { matchesSearch } from '../lib/text.ts';
import { mayLeave, useUnsaved } from '../lib/unsaved.ts';
import { useLatest } from '../lib/useLatest.ts';
import { Button, Card, EmptyRow, IconButton, Notice, SearchBox, TableWrap, inputCls, usePaged } from './ui.tsx';

type Line = { status: string; check_in: string; check_out: string };
const CHOICES: [string, string][] = [['PRESENT', 'Present'], ['LATE', 'Late'], ['HALF-DAY', 'Half day'], ['ABSENT', 'Absent'], ['ON-LEAVE', 'On leave']];
const timed = (s: string) => s === 'PRESENT' || s === 'LATE' || s === 'HALF-DAY';

type Person = DaySheetData['rows'][number];
/** The numbers above the list, which also filter it. */
const GROUPS: Record<'In' | 'Late' | 'On leave' | 'Absent' | 'Not recorded', (status: string, r: Person) => boolean> = {
  In: s => timed(s), Late: s => s === 'LATE', 'On leave': (s, r) => s === 'ON-LEAVE' || (!s && !!r.leave && !r.leave.half_day),
  Absent: s => s === 'ABSENT', 'Not recorded': (s, r) => !s && r.working && !(r.leave && !r.leave.half_day)
};

/** One day for the whole team: see who is in, and fill in people who do not check in themselves. */
const DaySheet: React.FC<{ today: string; /** Changes when entries were changed outside this sheet. */ stamp?: string; onSaved: () => void }> = ({ today, stamp, onSaved }) => {
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<DaySheetData | null>(null);
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [busy, setBusy] = useState(false);
  const [dept, setDept] = useState(''), [show, setShow] = useState<keyof typeof GROUPS | ''>('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const latest = useLatest();
  const load = useCallback(async (d: string) => {
    try {
      const r = await latest(apiService.getDaySheet(d));
      if (r) { setData(r); setLines({}); }
    } catch (e: any) { toast.error(e.message || 'Could not load the day'); }
  }, [latest]);
  useEffect(() => { setErrors({}); setShow(''); load(date); }, [date, stamp, load]);

  const depts = useMemo(() => Array.from(new Set((data?.rows || []).map(r => r.department).filter(Boolean))) as string[], [data]);
  const saved = (r: Person): Line => ({ status: r.record?.status || '', check_in: r.record?.check_in || '', check_out: r.record?.check_out || '' });
  const lineOf = (r: Person) => lines[r.employee_id] || saved(r);
  // A filter goes by what is saved, so nobody disappears while their line is being filled in. Problems come first.
  const rows = (data?.rows || []).filter(r => (!dept || r.department === dept) && (!show || GROUPS[show](saved(r).status, r)) && matchesSearch(search, [r.name, r.department]))
    .sort((a, b) => Number(!!errors[b.employee_id]) - Number(!!errors[a.employee_id]));
  const paged = usePaged(rows);
  const set = (r: Person, patch: Partial<Line>) => setLines(prev => {
    const next = { ...lineOf(r), ...patch };
    // Fill the shift times when someone is marked present, and drop them for absences.
    if (patch.status && timed(patch.status) && !next.check_in) { next.check_in = r.shift_start; if (date !== today) next.check_out = r.shift_end; }
    if (patch.status && !timed(patch.status)) { next.check_in = ''; next.check_out = ''; }
    return { ...prev, [r.employee_id]: next };
  });
  const open = rows.filter(r => !r.self && !r.locked && !lineOf(r).status && r.working && !r.leave), locked = rows.filter(r => r.locked).length;
  const markPresent = () => open.forEach(r => set(r, { status: 'PRESENT' }));
  const changed = Object.keys(lines).filter(id => lines[id].status);
  useUnsaved(changed.length > 0);
  const openDay = async (d: string) => { if (await mayLeave()) setDate(d); };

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


  return (
    <Card flush>
      <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-center gap-3">
        <IconButton icon="fa-chevron-left" label="Day before" onClick={() => openDay(addDaysYmd(date, -1))} />
        <input type="date" aria-label="Day" max={today} value={date} onChange={e => e.target.value && openDay(e.target.value)} className={`${inputCls} !w-44`} />
        <IconButton icon="fa-chevron-right" label="Day after" disabled={date >= today} onClick={() => openDay(addDaysYmd(date, 1))} />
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
      <div className="px-4 py-2 border-b border-slate-100 flex flex-wrap items-center gap-1 text-sm text-slate-600">
        {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map(g => (
          <button key={g} type="button" aria-pressed={show === g} onClick={() => setShow(show === g ? '' : g)} className={`px-2.5 py-1.5 rounded-lg ${show === g ? 'bg-primary-50 text-primary-800 ring-1 ring-primary-200' : 'hover:bg-slate-100'}`}>
            <b className="text-slate-800">{data ? data.rows.filter(r => GROUPS[g](lineOf(r).status, r)).length : '…'}</b> {g.toLowerCase()}
          </button>
        ))}
        {data?.holiday && <span className="px-2.5 font-semibold text-cyan-800">Holiday</span>}
      </div>
      {locked > 0 && <div className="p-4 border-b border-slate-100"><Notice>{locked === rows.length ? `${formatDate(date)} is already paid` : `For ${locked} ${locked === 1 ? 'person' : 'people'} this day is already paid`}, so the attendance is locked. To change it, undo the payslip under Payroll first.</Notice></div>}
      <TableWrap label="Attendance of the day">
        <table className="data-table">
          <thead><tr><th>Name</th><th>Department</th><th>Attendance</th><th>In</th><th>Out</th></tr></thead>
          <tbody>
            {paged.rows.map(r => {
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
            {data && !rows.length && <EmptyRow span={5} icon="fa-users" title={show || dept || search ? 'Nobody found' : 'No staff for this day'} />}
          </tbody>
        </table>
      </TableWrap>
      {paged.pager}
    </Card>
  );
};
export default DaySheet;

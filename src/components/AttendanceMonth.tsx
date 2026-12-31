import React from 'react';
import { AttendanceRecord, AttendanceSummary } from '../types.ts';
import { formatTime, toYmd, weekStart } from '../lib/dates.ts';
import { matchesSearch, plural } from '../lib/text.ts';
import { EmptyRow, Stat, TableWrap } from './ui.tsx';

type PersonRow = AttendanceSummary['rows'][number];
// Day codes sent by the server (see server/services/timesheet.js).
const CODE: Record<string, { mark: string; cls: string; label: string }> = {
  P: { mark: 'P', cls: 'bg-emerald-100 text-emerald-800', label: 'Present' }, L: { mark: 'L', cls: 'bg-amber-100 text-amber-900', label: 'Late' },
  D: { mark: '½', cls: 'bg-violet-100 text-violet-800', label: 'Half day' }, V: { mark: 'V', cls: 'bg-blue-100 text-blue-800', label: 'On leave' },
  U: { mark: 'U', cls: 'bg-slate-200 text-slate-800', label: 'Unpaid leave' }, A: { mark: 'A', cls: 'bg-rose-100 text-rose-800', label: 'Absent' },
  H: { mark: 'H', cls: 'bg-cyan-100 text-cyan-900', label: 'Holiday' }, O: { mark: '·', cls: 'text-slate-500', label: 'Day off' }
};
const Legend: React.FC = () => (
  <ul className="px-5 py-3 border-t border-slate-100 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600">
    {Object.entries(CODE).map(([k, v]) => <li key={k} className="flex items-center gap-1.5"><span className={`w-5 h-5 rounded flex items-center justify-center font-semibold ${v.cls}`} aria-hidden="true">{v.mark}</span>{v.label}</li>)}
  </ul>
);
const extra = (r: PersonRow) => Number(r.overtime || 0) + Number(r.overtime_off || 0);
const daysOf = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); };

/** The month of one person as a calendar, with the times of each day. */
export const PersonMonth: React.FC<{ row: PersonRow; month: string; today: string; records: AttendanceRecord[]; onDay?: (date: string, record?: AttendanceRecord) => void }> = ({ row, month, today, records, onDay }) => {
  const [y, m] = month.split('-').map(Number), first = weekStart(), lead = (new Date(y, m - 1, 1).getDay() - first + 7) % 7;
  const names = Array.from({ length: 7 }, (_, i) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][(first + i) % 7]);
  const byDay = new Map(records.map(r => [toYmd(r.date), r]));
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysOf(month) }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  return (
    <div>
      <div className="p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <Stat label="Present" value={row.present} hint={[row.late && `${row.late} late`, row.days_off_worked && `${row.days_off_worked} more on days off`].filter(Boolean).join(', ') || undefined} />
        <Stat label="Half days" value={row.half_day} />
        <Stat label="Leave" value={row.on_leave + row.unpaid_leave} hint={row.unpaid_leave ? `${row.unpaid_leave} unpaid` : undefined} />
        <Stat label="Absent" value={row.absent} />
        <Stat label="Hours" value={Number(row.hours).toFixed(1)} />
        <Stat label="Overtime" value={extra(row).toFixed(1)} hint={row.overtime_off ? `${row.overtime_off} on days off` : 'hours'} />
      </div>
      <table className="w-full table-fixed border-t border-slate-100" aria-label={`Attendance of ${row.name}`}>
        <thead><tr>{names.map(n => <th key={n} className="py-2 text-xs font-semibold text-slate-600 bg-slate-50">{n}</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: cells.length / 7 }, (_, w) => (
            <tr key={w}>
              {cells.slice(w * 7, w * 7 + 7).map((d, i) => {
                if (!d) return <td key={i} className="border-t border-l first:border-l-0 border-slate-100 bg-slate-50/50"></td>;
                const date = `${month}-${String(d).padStart(2, '0')}`, code = CODE[row.days?.[d] || ''], rec = byDay.get(date);
                const inner = (
                  <>
                    <span className="flex items-center justify-between gap-1"><span className={`text-xs ${date === today ? 'font-bold text-white bg-primary-600 rounded-full w-6 h-6 flex items-center justify-center' : 'text-slate-600'}`}>{d}</span>{code && <span className={`min-w-5 h-5 px-1 rounded text-xs font-semibold flex items-center justify-center ${code.cls}`} title={code.label}><span aria-hidden="true">{code.mark}</span><span className="sr-only">{code.label}</span></span>}</span>
                    {rec?.check_in && <span className="block mt-1 text-[11px] leading-tight text-slate-600"><span className="block">{formatTime(rec.check_in)}</span><span className="block">{rec.check_out ? formatTime(rec.check_out) : 'open'}</span></span>}
                  </>
                );
                return (
                  <td key={i} className="border-t border-l first:border-l-0 border-slate-100 align-top h-16 sm:h-20 p-0">
                    {onDay && date <= today && (rec || date < today) ? <button type="button" aria-label={`${d}: ${code?.label || 'nothing recorded'}`} onClick={() => onDay(date, rec)} className="w-full h-full p-1.5 sm:p-2 text-left align-top flex flex-col hover:bg-slate-50">{inner}</button> : <div className="p-1.5 sm:p-2">{inner}</div>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <Legend />
    </div>
  );
};

/** One line per person, one column per day. */
export const TeamMonth: React.FC<{ rows: PersonRow[]; month: string; today: string; search: string; onOpen: (r: PersonRow) => void }> = ({ rows, month, today, search, onOpen }) => {
  const days = Array.from({ length: daysOf(month) }, (_, i) => i + 1), [y, m] = month.split('-').map(Number);
  const shown = rows.filter(r => (r.is_active || r.records > 0) && matchesSearch(search, [r.name, r.department]));
  return (
    <>
      <TableWrap stack={false} label="Attendance of the month">
        <table className="w-full text-left text-sm border-collapse">
          <thead>
            <tr className="bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="sticky left-0 bg-slate-50 px-4 py-3 z-10 min-w-36">Name</th>
              {days.map(d => <th key={d} className={`px-0 py-3 text-center min-w-6 ${`${month}-${String(d).padStart(2, '0')}` === today ? 'text-primary-700 font-bold' : ''}`}><span className="block">{d}</span><span className="block text-[10px] font-normal text-slate-500">{'SMTWTFS'[new Date(y, m - 1, d).getDay()]}</span></th>)}
              <th className="px-3 py-3 text-right">Present</th><th className="px-3 py-3 text-right">Late</th><th className="px-3 py-3 text-right">Leave</th><th className="px-3 py-3 text-right">Absent</th><th className="px-3 py-3 text-right">Hours</th><th className="px-4 py-3 text-right">Overtime</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.employee_id} className="border-t border-slate-100 hover:bg-slate-50 group">
                <td className="sticky left-0 bg-white group-hover:bg-slate-50 px-4 py-2 z-10">
                  <button type="button" onClick={() => onOpen(r)} className="text-left hover:underline"><span className="block font-semibold text-slate-800 whitespace-nowrap">{r.name}</span><span className="block text-xs text-slate-500">{r.department || '—'}</span></button>
                </td>
                {days.map(d => { const c = CODE[r.days?.[d] || '']; return <td key={d} className="px-0 py-2 text-center">{c && <span title={`${d}: ${c.label}`} className={`w-5 h-5 rounded mx-auto flex items-center justify-center text-xs font-semibold ${c.cls}`}>{c.mark}</span>}</td>; })}
                {[r.present, r.late, r.on_leave + r.unpaid_leave, r.absent, Number(r.hours).toFixed(1)].map((v, i) => <td key={i} className={`px-3 py-2 text-right tabular-nums ${i === 3 && Number(v) ? 'font-semibold text-rose-700' : 'text-slate-700'}`}>{v}</td>)}
                <td className="px-4 py-2 text-right tabular-nums text-slate-700">{extra(r) ? extra(r).toFixed(1) : '—'}</td>
              </tr>
            ))}
            {!shown.length && <EmptyRow span={days.length + 7} icon="fa-users" title={search ? 'Nobody found' : 'No staff to show'} />}
          </tbody>
        </table>
      </TableWrap>
      <div className="flex flex-wrap items-center justify-between"><Legend /><p className="px-5 pb-3 text-xs text-slate-500">{plural(shown.length, 'person', 'people')}. Press a name to see the times.</p></div>
    </>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { LeaveCalendar as CalendarData } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, monthKey, todayYmd, ymdLocal } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { can } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { plural } from '../lib/text.ts';
import { Card, EmptyState, MonthPicker, StatusBadge, TableWrap } from './ui.tsx';

type Entry = CalendarData['rows'][number];

/** Who is away on which day. What a person may see of others is set under Settings. */
const LeaveCalendar: React.FC = () => {
  const [month, setMonth] = useState(monthKey());
  const [data, setData] = useState<CalendarData | null>(null);
  useEffect(() => {
    let alive = true;
    apiService.getLeaveCalendar(month).then(d => { if (alive) setData(d); }).catch(e => toast.error(e.message || 'Could not load the calendar'));
    return () => { alive = false; };
  }, [month]);

  const people = useMemo(() => {
    const m = new Map<string, { name: string; department?: string | null; self: boolean; entries: Entry[] }>();
    for (const r of data?.rows || []) {
      const p = m.get(r.person) || { name: r.username, department: r.department, self: r.self, entries: [] };
      p.entries.push(r); m.set(r.person, p);
    }
    return Array.from(m.values()).sort((a, b) => Number(b.self) - Number(a.self) || a.name.localeCompare(b.name));
  }, [data]);
  const [y, m] = month.split('-').map(Number), days = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const today = todayYmd(), holidays = new Set(data?.holidays || []);
  const what = (e: Entry) => `${e.leave_type ? labelOf('LEAVE_TYPE', e.leave_type) : 'Away'}${e.half_day ? ', half a day' : ''}${e.status === 'PENDING' ? ' (waiting)' : ''}`;
  const alone = !can('hr.leaves.approve') && (settingsNow().leave_visible || 'NONE') === 'NONE';

  return (
    <Card title="Who is away" icon="fa-calendar-days" flush actions={<MonthPicker value={month} onChange={setMonth} />}>
      {!data ? <p className="py-10 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-2xl" aria-label="Loading"></i></p> : !people.length ? (
        <EmptyState icon="fa-umbrella-beach" title="Nobody is away this month" hint={alone ? 'You see your own leave here.' : undefined} />
      ) : (
        <>
          <TableWrap stack={false} label="Leave calendar" className="hidden sm:block">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="sticky left-0 bg-slate-50 px-4 py-3 z-10 min-w-40">Name</th>
                  {days.map(d => <th key={d} title={holidays.has(d) ? 'Holiday' : undefined} className={`px-0 py-2 text-center min-w-7 ${d === today ? 'text-primary-700 font-bold' : ''} ${holidays.has(d) ? 'bg-cyan-50 text-cyan-900' : ''}`}><span className="block">{Number(d.slice(8))}</span><span className="block text-[10px] font-normal">{'SMTWTFS'[new Date(y, m - 1, Number(d.slice(8))).getDay()]}</span></th>)}
                </tr>
              </thead>
              <tbody>
                {people.map(p => (
                  <tr key={p.name + p.entries[0].id} className="border-t border-slate-100">
                    <td className="sticky left-0 bg-white px-4 py-2 z-10"><span className="block font-semibold text-slate-800 whitespace-nowrap">{p.name}{p.self && ' (you)'}</span><span className="block text-xs text-slate-500">{p.department || '—'}</span></td>
                    {days.map(d => {
                      const e = p.entries.find(x => ymdLocal(x.start_date) <= d && ymdLocal(x.end_date) >= d);
                      const first = e && (ymdLocal(e.start_date) === d || d === days[0]), last = e && (ymdLocal(e.end_date) === d || d === days[days.length - 1]);
                      return (
                        <td key={d} className={`p-0 py-2 ${holidays.has(d) ? 'bg-cyan-50/60' : ''}`}>
                          {e && <span title={what(e)} className={`block h-6 border-y ${first ? 'border-l rounded-l-md ml-0.5' : ''} ${last ? 'border-r rounded-r-md mr-0.5' : ''} ${e.status === 'PENDING' ? 'bg-amber-50 border-dashed border-amber-500' : 'bg-blue-200 border-blue-300'}`}><span className="sr-only">{what(e)}</span></span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <ul className="sm:hidden divide-y divide-slate-100">
            {people.flatMap(p => p.entries).sort((a, b) => a.start_date.localeCompare(b.start_date)).map(e => (
              <li key={e.id} className="px-5 py-3 flex items-start justify-between gap-3">
                <span><b className="block font-semibold text-slate-800">{e.username}</b><span className="block text-sm text-slate-600">{formatDate(e.start_date)}{ymdLocal(e.start_date) !== ymdLocal(e.end_date) && ` to ${formatDate(e.end_date)}`}</span><span className="block text-xs text-slate-500">{what(e)}</span></span>
                <StatusBadge status={e.status} />
              </li>
            ))}
          </ul>
          <div className="px-5 py-3 border-t border-slate-100 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600">
            <span className="flex items-center gap-1.5"><span className="w-6 h-4 rounded bg-blue-200 border border-blue-300" aria-hidden="true"></span>Approved</span>
            <span className="flex items-center gap-1.5"><span className="w-6 h-4 rounded bg-amber-50 border border-dashed border-amber-500" aria-hidden="true"></span>Waiting for a decision</span>
            <span className="flex items-center gap-1.5"><span className="w-6 h-4 rounded bg-cyan-50 border border-cyan-200" aria-hidden="true"></span>Holiday</span>
            <span className="ml-auto text-slate-500">{plural(people.length, 'person', 'people')}</span>
          </div>
        </>
      )}
    </Card>
  );
};
export default LeaveCalendar;

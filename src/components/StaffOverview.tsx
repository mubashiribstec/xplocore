import React, { useEffect, useState } from 'react';
import { StaffOverviewData } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { labelOf } from '../lib/lists.ts';
import { go } from '../lib/route.ts';
import { formatDate, monthLabel, monthShort } from '../lib/dates.ts';
import PageSkeleton from './Skeleton.tsx';
import { Bars, ChartCard, TimeChart, WITH_PROBLEM, short, shortMoney } from './Charts.tsx';
import { Button, Card, EmptyState, Stat, money } from './ui.tsx';

const YEARS: [string, (y: number | null) => boolean][] = [['Under 1 year', y => y === 0], ['1 year', y => y === 1], ['2 years', y => y === 2], ['3 to 4 years', y => y === 3 || y === 4], ['5 to 9 years', y => y !== null && y > 4 && y < 10], ['10 years or more', y => y !== null && y > 9], ['Not known', y => y === null]];
const sum = (rows: { n: number }[]) => rows.reduce((a, r) => a + r.n, 0);

/** The people at a glance: how many there are, who comes and goes, attendance, leave and pay. */
const StaffOverview: React.FC = () => {
  const [data, setData] = useState<StaffOverviewData | null>(null), [error, setError] = useState('');
  useEffect(() => { apiService.getStaffOverview().then(setData).catch(e => setError(e.message || 'Could not load this page')); }, []);
  if (error) return <Card><EmptyState icon="fa-plug" title={error} /></Card>;
  if (!data) return <PageSkeleton />;
  if (!data.total) return <Card><EmptyState icon="fa-users" title="No staff yet" hint="Add the people who work for you, and this page shows how the team changes." action={<Button onClick={() => go('employees', can('hr.employees.manage') ? 'new' : '')}>Open the staff list</Button>} /></Card>;

  const joined = data.months.reduce((a, m) => a + m.joined, 0), left = data.months.reduce((a, m) => a + m.left, 0), usual = sum(data.months) / data.months.length, today = data.days?.[data.days.length - 1];
  const teams = data.departments.map(d => ({ key: d.name || '', label: d.name || 'No department', values: [d.n], onClick: d.name ? () => go('employees', `department/${d.name}`) : undefined }));
  const service = YEARS.map(([label, fits]) => ({ key: label, label, values: [sum(data.service.filter(s => fits(s.years)))] })).filter(s => s.values[0]);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Staff" value={data.total.toLocaleString()} hint="today" onClick={() => go('employees')} />
        <Stat label="Joined" value={joined.toLocaleString()} hint="in twelve months" />
        <Stat label="Left" value={left.toLocaleString()} hint={usual ? `${Math.round((left / usual) * 100)} % of the staff in twelve months` : 'in twelve months'} />
        {today && <Stat label="Came in today" value={today.n.toLocaleString()} hint={today.late ? `${today.late} came late` : undefined} onClick={() => go('attendance')} />}
      </div>
      <div className="xl:columns-2 gap-5 *:break-inside-avoid *:mb-5">
        <ChartCard title="Number of staff" sub="At the end of each month" head={['Month', 'Staff', 'Joined', 'Left']} rows={data.months.map(m => [monthLabel(m.month), m.n, m.joined, m.left])}>
          <TimeChart line about="Number of staff at the end of each month" names={['staff']} points={data.months.map(m => ({ label: monthShort(m.month), title: monthLabel(m.month), values: [m.n], more: [{ value: String(m.joined), name: 'joined' }, { value: String(m.left), name: 'left' }] }))} />
        </ChartCard>
        <ChartCard title="Departments" sub="Staff in each of them" head={['Department', 'Staff']} rows={data.departments.map(d => [d.name || 'No department', d.n])}><Bars bars={teams} names={['staff']} /></ChartCard>
        {data.days && (
          <ChartCard title="Attendance" sub="People who came in, last 30 days" names={['On time', 'Late']} colors={WITH_PROBLEM} head={['Day', 'On time', 'Late']} rows={sum(data.days) ? data.days.map(d => [formatDate(d.date), d.n - d.late, d.late]) : []}>
            <TimeChart about="People who came in per day" names={['on time', 'late']} colors={WITH_PROBLEM} points={data.days.map(d => ({ label: `${Number(d.date.slice(8))} ${monthShort(d.date.slice(0, 7))}`, title: formatDate(d.date), values: [d.n - d.late, d.late] }))} />
          </ChartCard>
        )}
        <ChartCard title="Time with the company" sub="Years since they joined" head={['Years', 'Staff']} rows={service.map(s => [s.label, s.values[0]])}><Bars bars={service} names={['staff']} /></ChartCard>
        {data.leave && <ChartCard title="Leave" sub="Approved days that began in the last twelve months" head={['Type', 'Days']} rows={data.leave.map(l => [labelOf('LEAVE_TYPE', l.type), l.n])}><Bars bars={data.leave.map(l => ({ key: l.type, label: labelOf('LEAVE_TYPE', l.type), values: [l.n] }))} names={['days']} format={n => n.toLocaleString()} /></ChartCard>}
        {data.pay && (
          <ChartCard title="Pay" sub="Paid out for each month" head={['Month', 'People', 'Paid']} rows={data.pay.some(m => m.n) ? data.pay.map(m => [monthLabel(m.month), m.n, money(m.cost)]) : []}>
            <TimeChart about="Paid out for each month" names={['paid']} format={shortMoney} axis={short} points={data.pay.map(m => ({ label: monthShort(m.month), title: monthLabel(m.month), values: [m.cost || 0], more: [{ value: String(m.n), name: m.n === 1 ? 'person' : 'people' }] }))} />
          </ChartCard>
        )}
      </div>
    </div>
  );
};
export default StaffOverview;

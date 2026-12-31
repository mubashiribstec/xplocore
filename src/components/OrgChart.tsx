import React, { useMemo, useState } from 'react';
import { can } from '../lib/permissions.ts';
import { below, buildChart, only, Person } from '../lib/orgchart.ts';
import { go } from '../lib/route.ts';
import { useLists } from '../lib/store.tsx';
import { plural } from '../lib/text.ts';
import PageSkeleton from './Skeleton.tsx';
import { Avatar, Button, Card, EmptyState, Notice, PageActions, SearchBox } from './ui.tsx';

const Branch: React.FC<{ person: Person; shut: Set<string>; onToggle: (id: string) => void }> = ({ person: p, shut, onToggle }) => {
  const open = !shut.has(p.id), many = below(p);
  return (
    <li>
      <div className="flex items-center gap-3 py-2">
        {p.under.length ? <button type="button" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} the people under ${p.name}`} onClick={() => onToggle(p.id)} className="w-8 h-8 shrink-0 rounded-lg text-slate-500 hover:bg-slate-100"><i className={`fas fa-chevron-${open ? 'down' : 'right'} text-xs`} aria-hidden="true"></i></button> : <span className="w-8 shrink-0" />}
        <Avatar name={p.name} />
        <div className="min-w-0">
          {p.record && can('hr.view') ? <button type="button" onClick={() => go('employees', p.record)} className="text-left text-sm font-semibold text-slate-800 hover:text-primary-700">{p.name}</button> : <p className="text-sm font-semibold text-slate-800">{p.name}</p>}
          <p className="text-xs text-slate-500">{[p.job, p.department, many && plural(many, 'person', 'people')].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      {open && p.under.length > 0 && <ul className="ml-4 pl-4 sm:pl-7 border-l border-slate-200">{p.under.map(c => <Branch key={c.id} person={c} shut={shut} onToggle={onToggle} />)}</ul>}
    </li>
  );
};

const OrgChart: React.FC = () => {
  const { directory, employees, ready } = useLists('directory', 'employees'), [search, setSearch] = useState(''), [shut, setShut] = useState<Set<string>>(new Set());
  const { top, loops, total } = useMemo(() => buildChart(directory, employees), [directory, employees]), shown = useMemo(() => only(top, search.trim()), [top, search]);
  if (!ready) return <PageSkeleton />;
  const linked = top.some(p => p.under.length), bosses = (l: Person[]): string[] => l.flatMap(p => (p.under.length ? [p.id, ...bosses(p.under)] : []));
  return (
    <div className="space-y-5">
      {linked && <PageActions><Button tone="secondary" icon={shut.size ? 'fa-angles-down' : 'fa-angles-up'} onClick={() => setShut(shut.size ? new Set() : new Set(bosses(top)))}>{shut.size ? 'Open all' : 'Close all'}</Button></PageActions>}
      {loops.length > 0 && <Notice tone="warning">{loops.map(p => p.name).join(' and ')} report to each other. Correct the manager on one of the staff records; until then they stand at the top.</Notice>}
      {!linked && total > 1 && <Notice>Nobody has a manager yet. Choose “Manager” or “Team lead” on a staff record, and the chart is drawn from it.</Notice>}
      {total > 8 && <SearchBox value={search} onChange={setSearch} label="Find a person" placeholder="Name, job or department…" />}
      <Card>{shown.length ? <ul className="-my-2 overflow-x-auto">{shown.map(p => <Branch key={p.id} person={p} shut={search ? new Set() : shut} onToggle={id => setShut(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />)}</ul> : <EmptyState icon="fa-sitemap" title={total ? 'Nobody found' : 'No staff yet'} />}</Card>
    </div>
  );
};
export default OrgChart;

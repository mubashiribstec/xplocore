
import React, { useMemo, useState, useEffect } from 'react';
import { Employee, User } from '../types.ts';

interface OrgChartProps {
  employees: Employee[];
  allUsers: User[];
}

interface Node {
  id: string;
  name: string;
  role: string;
  department: string;
  designation?: string;
  isAccount: boolean;
  children: Node[];
}

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';

const OrgChart: React.FC<OrgChartProps> = ({ employees, allUsers }) => {
  const [filter, setFilter] = useState('');
  const [expandedAll, setExpandedAll] = useState(true);

  const { roots, total, cycles } = useMemo(() => {
    // Build a normalised people list from both users and employees.
    // Users are the primary source (they have manager_id/team_lead_id);
    // employees without a matching user surface as leaf nodes under their
    // department's first manager OR loose at the root.
    type Person = {
      id: string; name: string; role: string;
      manager_id?: string; team_lead_id?: string; department: string;
      designation?: string; isAccount: boolean;
    };
    const people: Person[] = [];
    const userKey = (u: User) => u.id;

    allUsers.forEach(u => people.push({
      id: userKey(u),
      name: u.full_name || u.username,
      role: u.role,
      manager_id: u.manager_id,
      team_lead_id: u.team_lead_id,
      department: u.department || '—',
      designation: u.designation,
      isAccount: true
    }));

    const accounts = new Set(allUsers.map(u => u.id));
    employees.forEach(e => {
      if ((e.user_id && accounts.has(e.user_id)) || e.is_active === false) return; // already represented as a user
      people.push({
        id: `emp-${e.id}`,
        name: e.name,
        role: e.role || 'STAFF',
        manager_id: e.manager_id,
        team_lead_id: e.team_lead_id,
        department: e.department || '—',
        designation: undefined,
        isAccount: false
      });
    });

    // Apply filter (matches name / role / department / designation).
    const q = filter.trim().toLowerCase();
    const visible = !q
      ? people
      : people.filter(p =>
          [p.name, p.role, p.department, p.designation || ''].some(s => s.toLowerCase().includes(q))
        );

    const byId = new Map(visible.map(p => [p.id, p]));
    const nodeOf = (p: Person): Node => ({
      id: p.id,
      name: p.name,
      role: p.role,
      department: p.department,
      designation: p.designation,
      isAccount: p.isAccount,
      children: []
    });
    const nodes = new Map<string, Node>();
    visible.forEach(p => nodes.set(p.id, nodeOf(p)));

    // Cycle detection: walk up the manager / team-lead chain for each person
    // and refuse to make them a child of any ancestor that already transitively
    // reports to them. Anyone caught in a cycle is treated as a root (so the
    // chart still shows them once, no recursion blow-up).
    const cycleVictims = new Set<string>();
    const effectiveParentOf = (p: Person): string | null => {
      const direct = (p.manager_id && byId.has(p.manager_id)) ? p.manager_id
        : (p.team_lead_id && byId.has(p.team_lead_id)) ? p.team_lead_id
        : null;
      if (!direct) return null;
      // Only people who are part of the loop themselves are cut loose; those who
      // merely report into it keep their place below their manager.
      const seen = new Set<string>();
      for (let cur: string | null = direct; cur && !seen.has(cur);) {
        if (cur === p.id) { cycleVictims.add(p.id); return null; }
        seen.add(cur);
        const up: Person | undefined = byId.get(cur);
        cur = !up ? null : (up.manager_id && byId.has(up.manager_id)) ? up.manager_id : (up.team_lead_id && byId.has(up.team_lead_id)) ? up.team_lead_id : null;
      }
      return direct;
    };

    const rootList: Node[] = [];
    visible.forEach(p => {
      const parentId = effectiveParentOf(p);
      if (parentId && nodes.has(parentId)) {
        nodes.get(parentId)!.children.push(nodes.get(p.id)!);
      } else {
        rootList.push(nodes.get(p.id)!);
      }
    });

    // Defence in depth: even after cycle pruning, the render path uses a
    // visited set so a programmatically constructed bad tree can't recurse
    // forever.
    const seenRender = new Set<string>();
    const sortRec = (n: Node) => {
      if (seenRender.has(n.id)) { n.children = []; return; }
      seenRender.add(n.id);
      n.children.sort((a, b) => a.name.localeCompare(b.name));
      n.children.forEach(sortRec);
    };
    rootList.sort((a, b) => a.name.localeCompare(b.name));
    rootList.forEach(sortRec);

    return { roots: rootList, total: visible.length, cycles: cycleVictims.size };
  }, [allUsers, employees, filter]);

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between bg-white p-5 rounded-2xl border border-slate-100 shadow-sm gap-4">
        <div className="flex items-center gap-6">
          <div className={`w-11 h-11 bg-primary-50 rounded-2xl flex items-center justify-center text-primary-600 text-lg border border-primary-100`}>
            <i className="fas fa-sitemap"></i>
          </div>
          <div>
            <p className="text-slate-600 text-sm">{total} people · derived from manager / team-lead links</p>
          </div>
        </div>
        <div className="flex gap-2">
          <input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Filter…" aria-label="Filter people"
            className="px-4 py-3 bg-white border border-slate-300 rounded-xl text-xs w-48"
          />
          <button type="button"
            onClick={() => setExpandedAll(v => !v)}
            className="px-4 py-3 bg-slate-50 text-slate-600 border border-slate-200 rounded-xl text-xs font-bold hover:bg-slate-100"
          >
            {expandedAll ? 'Collapse all' : 'Expand all'}
          </button>
        </div>
      </div>

      {cycles > 0 && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-5 py-3 flex items-center gap-3 text-xs font-bold">
          <i className="fas fa-exclamation-triangle"></i>
          <span>
            Detected {cycles} reporting cycle{cycles === 1 ? '' : 's'} (someone's manager-chain loops back to them).
            Those people are shown at the top of the chart instead of nested — fix the manager / team-lead links in Accounts.
          </span>
        </div>
      )}

      {roots.length === 0 ? (
        <div className="p-16 bg-white rounded-2xl border border-slate-100 text-center text-slate-500 italic">
          No people match this filter.
        </div>
      ) : (
        <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm overflow-x-auto">
          <div className="min-w-fit">
            {roots.map(r => <Branch key={r.id} node={r} depth={0} alwaysExpanded={expandedAll} />)}
          </div>
        </div>
      )}
    </div>
  );
};

const Branch: React.FC<{ node: Node; depth: number; alwaysExpanded: boolean }> = ({ node, depth, alwaysExpanded }) => {
  // "Expand all" / "Collapse all" set every branch; each one can still be toggled on its own afterwards.
  const [open, setOpen] = useState(alwaysExpanded);
  useEffect(() => { setOpen(alwaysExpanded); }, [alwaysExpanded]);
  const expanded = open;
  return (
    <div className="relative">
      <div className="flex items-center gap-3 py-2" style={{ paddingLeft: depth * 28 }}>
        {node.children.length > 0 ? (
          <button type="button"
            onClick={() => setOpen(v => !v)}
            className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center text-xs"
            title={expanded ? 'Collapse' : 'Expand'} aria-label={expanded ? 'Collapse' : 'Expand'}
          >
            <i className={`fas fa-chevron-${expanded ? 'down' : 'right'}`}></i>
          </button>
        ) : (
          <span className="w-6" />
        )}
        <div className={`w-9 h-9 rounded-xl bg-primary-50 text-primary-600 border border-primary-100 flex items-center justify-center font-bold text-xs`}>
          {initials(node.name)}
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <p className="text-sm font-bold text-slate-800">{node.name}</p>
            <span className={`text-xs font-bold px-1.5 py-0.5 rounded bg-primary-50 text-primary-600 border border-primary-100`}>{node.role}</span>
            {!node.isAccount && (
              <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-100">No account</span>
            )}
          </div>
          <p className="text-xs text-slate-500 font-bold">
            {node.designation ? `${node.designation} · ` : ''}{node.department}
          </p>
        </div>
        {node.children.length > 0 && (
          <span className="text-xs font-bold text-slate-500 bg-slate-50 border border-slate-100 rounded-full px-2 py-0.5">
            {node.children.length}
          </span>
        )}
      </div>
      {expanded && node.children.length > 0 && (
        <div className="border-l border-slate-100 ml-3">
          {node.children.map(c => <Branch key={c.id} node={c} depth={depth + 1} alwaysExpanded={alwaysExpanded} />)}
        </div>
      )}
    </div>
  );
};

export default OrgChart;

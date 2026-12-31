import { Employee, User } from '../types.ts';
import { matchesSearch } from './text.ts';

export interface Person { id: string; name: string; job: string; department: string; boss: string; /** Number of the staff record. */ record?: string; under: Person[] }

/** Who reports to whom, from the manager (or else the team lead) of each person. */
export const buildChart = (accounts: Pick<User, 'id' | 'full_name' | 'department' | 'designation' | 'manager_id' | 'team_lead_id' | 'is_active'>[], staff: Pick<Employee, 'id' | 'name' | 'role' | 'department' | 'manager_id' | 'team_lead_id' | 'user_id' | 'is_active'>[]) => {
  const record = new Map(staff.filter(e => e.user_id).map(e => [e.user_id!, e])), all = new Map<string, Person>();
  for (const u of accounts) if (u.is_active !== false) { const e = record.get(u.id); all.set(u.id, { id: u.id, name: u.full_name, job: e?.role || u.designation || '', department: u.department || '', boss: u.manager_id || u.team_lead_id || '', record: e?.id, under: [] }); }
  for (const e of staff) if (e.is_active !== false && !(e.user_id && all.has(e.user_id))) all.set(`staff:${e.id}`, { id: `staff:${e.id}`, name: e.name, job: e.role || '', department: e.department || '', boss: e.manager_id || e.team_lead_id || '', record: e.id, under: [] });
  // Somebody whose line of managers leads back to them stands at the top, so nobody disappears.
  const inLoop = (p: Person) => { const seen = new Set<string>(); for (let up = all.get(p.boss); up && !seen.has(up.id); up = all.get(up.boss)) { if (up.id === p.id) return true; seen.add(up.id); } return false; };
  const loops = Array.from(all.values()).filter(inLoop), top: Person[] = [];
  for (const p of all.values()) { const boss = loops.includes(p) ? undefined : all.get(p.boss); (boss ? boss.under : top).push(p); }
  const sort = (l: Person[]) => { l.sort((a, b) => Number(b.under.length > 0) - Number(a.under.length > 0) || a.name.localeCompare(b.name)); l.forEach(p => sort(p.under)); };
  sort(top);
  return { top, loops, total: all.size };
};
export const below = (p: Person): number => p.under.reduce((n, c) => n + 1 + below(c), 0);
/** Keep whoever fits the search, with everybody above them. */
export const only = (l: Person[], q: string): Person[] => (!q ? l : l.flatMap(p => { const under = only(p.under, q); return under.length || matchesSearch(q, [p.name, p.job, p.department]) ? [{ ...p, under }] : []; }));

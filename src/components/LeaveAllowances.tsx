import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { LeaveBalance, PersonBalances } from '../types.ts';
import { apiService } from '../api.ts';
import { todayYmd } from '../lib/dates.ts';
import { labelOf } from '../lib/lists.ts';
import { can, getSession, isAdmin } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { matchesSearch } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { useLatest } from '../lib/useLatest.ts';
import Modal from './Modal.tsx';
import { Button, Card, EmptyRow, Notice, SearchBox, SubmitButton, TableWrap, inputCls, usePaged, useSorted } from './ui.tsx';

const typeName = (v: string) => labelOf('LEAVE_TYPE', v);

/** Days left for everyone, by leave type. */
const LeaveAllowances: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const thisYear = Number(todayYmd().slice(0, 4)), mayEdit = can('hr.leaves.balance');
  const [year, setYear] = useState(thisYear);
  const [rows, setRows] = useState<PersonBalances[] | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<PersonBalances | null>(null);
  const latest = useLatest();
  const load = useCallback(async () => {
    try { const r = await latest(apiService.getAllBalances(year)); if (r) setRows(r); } catch (e: any) { toast.error(e.message || 'Could not load the allowances'); }
  }, [year, latest]);
  useEffect(() => { load(); }, [load]);

  const types = useMemo(() => Array.from(new Set((rows || []).flatMap(r => r.balances.map(b => b.leave_type)))), [rows]);
  const list = useMemo(() => (rows || []).filter(r => matchesSearch(search, [r.name, r.department])), [rows, search]);
  const { rows: ordered, th } = useSorted(list, (r, k) => (k === 'name' ? r.name : k === 'department' ? r.department : r.balances.find(b => `type:${b.leave_type}` === k)?.remaining_days)), paged = usePaged(ordered);
  const me = getSession()?.user;
  const own = (r: PersonBalances) => !isAdmin() && (r.user_id === me?.id || (!!me?.employee_id && r.employee_id === me.employee_id));
  return (
    <Card title="Days left" icon="fa-scale-balanced" flush actions={
      <div className="flex flex-wrap items-center gap-3">
        <SearchBox value={search} onChange={setSearch} label="Find a person" placeholder="Name…" className="w-full sm:w-48" />
        <select aria-label="Year" className={`${inputCls} !w-auto`} value={year} onChange={e => setYear(Number(e.target.value))}>{Array.from({ length: 6 }, (_, i) => thisYear + 1 - i).map(y => <option key={y} value={y}>{y}</option>)}</select>
      </div>
    }>
      <TableWrap label="Leave allowances">
        <table className="data-table">
          <thead><tr>{th('name', 'Name')}{th('department', 'Department')}{types.map(t => th(`type:${t}`, typeName(t), 'num'))}{mayEdit && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>
            {paged.rows.map(r => (
              <tr key={r.employee_id}>
                <td className="font-semibold text-slate-800">{r.name}</td><td>{r.department || '—'}</td>
                {types.map(t => {
                  const b = r.balances.find(x => x.leave_type === t), all = b ? b.total_days + (b.carried_days || 0) : 0;
                  return <td key={t} className="num whitespace-nowrap">{!b ? '—' : <><b className={`font-semibold ${b.remaining_days ? 'text-slate-900' : 'text-rose-700'}`}>{b.remaining_days}</b> <span className="text-slate-500">of {all}{b.set_by_hand || b.carried_by_hand ? <span title="Set by hand"> *</span> : ''}</span>{!!b.pending_days && <span className="block text-xs text-amber-800">{b.pending_days} waiting</span>}</>}</td>;
                })}
                {mayEdit && <td className="text-right">{!own(r) && <Button size="sm" tone="secondary" onClick={() => setEditing(r)}>Change<span className="sr-only"> the allowance of {r.name}</span></Button>}</td>}
              </tr>
            ))}
            {rows && !list.length && <EmptyRow span={types.length + 3} icon="fa-users" title={search ? 'Nobody found' : 'No staff to show'} />}
          </tbody>
        </table>
      </TableWrap>
      {paged.pager}
      <p className="px-5 py-3 border-t border-slate-100 text-xs text-slate-500">
        * set by hand. The others follow the rules: days per year and what is carried over {can('system.lists') ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => go('lists', 'leave-types')}>for each leave type</button> : 'for each leave type'}.
      </p>
      {editing && <AllowanceForm person={editing} year={year} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); onChanged(); }} />}
    </Card>
  );
};

const AllowanceForm: React.FC<{ person: PersonBalances; year: number; onClose: () => void; onSaved: () => void }> = ({ person, year, onClose, onSaved }) => {
  const start = (b: LeaveBalance) => ({ total: b.set_by_hand ? String(b.total_days) : '', carried: b.carried_by_hand ? String(b.carried_days ?? 0) : '' });
  const [f, setF] = useState(() => Object.fromEntries(person.balances.map(b => [b.leave_type, start(b)])));
  const set = (type: string, part: 'total' | 'carried', v: string) => setF({ ...f, [type]: { ...f[type], [part]: v } });
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const num = (v: string) => (v.trim() === '' ? null : Number(v));
    try {
      let n = 0;
      for (const b of person.balances) {
        const was = start(b), now = f[b.leave_type], body: { total_days?: number | null; carried_days?: number | null } = {};
        if (now.total !== was.total) body.total_days = num(now.total);
        if (now.carried !== was.carried) body.carried_days = num(now.carried);
        if (Object.keys(body).length) { await apiService.allocateLeave({ employee_id: person.employee_id, leave_type: b.leave_type, year, ...body }); n++; }
      }
      toast.success(n ? 'Allowance saved' : 'Nothing changed');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save the allowance', { duration: 7000 }); }
  });
  return (
    <Modal title={`${person.name}, leave ${year}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <Notice>Leave a field empty to follow the rules. The grey number is what the rules give.</Notice>
        <TableWrap label="Allowance by leave type">
          <table className="data-table">
            <thead><tr><th>Leave type</th><th>Days per year</th><th>Carried over</th><th className="num">Used</th><th className="num">Waiting</th></tr></thead>
            <tbody>
              {person.balances.map(b => (
                <tr key={b.leave_type}>
                  <td className="font-semibold text-slate-800">{typeName(b.leave_type)}</td>
                  <td><input type="number" min={0} max={366} step={0.5} aria-label={`${typeName(b.leave_type)}, days per year`} placeholder={String(b.rule_days ?? b.total_days)} className={`${inputCls} !w-24`} value={f[b.leave_type].total} onChange={e => set(b.leave_type, 'total', e.target.value)} /></td>
                  <td><input type="number" min={0} max={366} step={0.5} aria-label={`${typeName(b.leave_type)}, carried over`} placeholder={String(b.rule_carried ?? 0)} className={`${inputCls} !w-24`} value={f[b.leave_type].carried} onChange={e => set(b.leave_type, 'carried', e.target.value)} /></td>
                  <td className="num">{b.used_days}</td><td className="num">{b.pending_days || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <SubmitButton busy={busy} icon="fa-check">Save allowance</SubmitButton>
      </form>
    </Modal>
  );
};
export default LeaveAllowances;

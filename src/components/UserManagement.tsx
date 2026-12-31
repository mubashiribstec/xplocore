import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Department, Employee, PermissionCatalog, Role, Shift, User } from '../types.ts';
import { apiService } from '../api.ts';
import { can, isAdmin } from '../lib/permissions.ts';
import { useOpened } from '../lib/route.ts';
import { useStore } from '../lib/store.tsx';
import { formatAgo, formatClock, todayYmd, toYmd } from '../lib/dates.ts';
import { onlyChanges } from '../lib/changes.ts';
import { optionsOf } from '../lib/lists.ts';
import { matchesSearch, plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { confirmDialog } from './Confirm.tsx';
import Modal from './Modal.tsx';
import ResetLinkModal from './ResetLinkModal.tsx';
import PageSkeleton from './Skeleton.tsx';
import { PasswordInput } from './Password.tsx';
import { Avatar, Button, Card, EmptyRow, Field, Menu, Notice, PageActions, SearchBox, StatusBadge, Switch, TableWrap, inputCls, usePaged, useSorted } from './ui.tsx';

interface Lists { users: User[]; roles: Role[]; departments: Department[]; shifts: Shift[]; staff: Employee[]; catalog: PermissionCatalog }
const keysOf = (r?: Role) => (r?.permissions || '').split(',').map(p => p.trim()).filter(Boolean);

/** Chosen entries with a remove button, and a list to add more. */
const Chips: React.FC<{ label: string; hint?: string; tone?: 'danger'; value: string[]; options: [string, string][]; add: string; onChange: (v: string[]) => void }> = ({ label, hint, tone, value, options, add, onChange }) => {
  const names = Object.fromEntries(options);
  return (
    <div className="space-y-1.5">
      <Field label={label} hint={hint}>
        <select className={inputCls} value="" onChange={e => { if (e.target.value) onChange([...value, e.target.value]); }}>
          <option value="">{add}</option>
          {options.filter(([v]) => !value.includes(v)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2 pt-1">
          {value.map(v => (
            <li key={v} className={`inline-flex items-center gap-1 pl-3 pr-1 py-0.5 rounded-full text-xs font-semibold ${tone === 'danger' ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>
              {names[v] || v}<button type="button" aria-label={`Remove ${names[v] || v}`} onClick={() => onChange(value.filter(x => x !== v))} className="w-7 h-7 rounded-full hover:bg-white/60"><i className="fas fa-xmark" aria-hidden="true"></i></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const AccountForm: React.FC<{ user: User | null; lists: Lists; onSaved: () => void; onClose: () => void }> = ({ user, lists, onSaved, onClose }) => {
  const { users, roles, departments, shifts, staff, catalog } = lists;
  const before = useMemo(() => ({
    username: user?.username || '', role: user?.role || 'STAFF', full_name: user?.full_name || '', email: user?.email || '', department: user?.department || '', designation: user?.designation || '',
    joining_date: user ? toYmd(user.joining_date) : todayYmd(), shift_id: user?.shift_id || '', team_lead_id: user?.team_lead_id || '', manager_id: user?.manager_id || '',
    is_active: user ? user.is_active !== false : true, force_password_change: user ? !!user.force_password_change : true, remote_checkin: !!user?.remote_checkin,
    scope_departments: user?.scope_departments || [], permission_overrides: user?.permission_overrides || { add: [], remove: [] }
  }), [user]);
  const [f, setF] = useState(before);
  const [password, setPassword] = useState('');
  const [salary, setSalary] = useState('');
  const [staffId, setStaffId] = useState('');
  const closed = !!user?.beyond;
  const exceptions = f.permission_overrides.add.length + f.permission_overrides.remove.length + f.scope_departments.length;
  const [more, setMore] = useState(exceptions > 0);

  const mayGive = (r: Role) => catalog.may_give.includes(r.id);
  const role = roles.find(r => r.id === f.role), roleKeys = keysOf(role);
  const permissions = catalog.groups.flatMap(g => g.items.filter(i => isAdmin() || i.mine).map(i => ({ key: i.key, name: `${g.group}: ${i.label}` })));
  const others = users.filter(u => u.is_active !== false && u.id !== user?.id);
  const free = staff.filter(e => !e.user_id && e.is_active !== false);
  const bind = (k: keyof typeof f) => ({ className: inputCls, value: f[k] as string, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }) });

  const linkStaff = (id: string) => {
    setStaffId(id);
    const emp = free.find(x => x.id === id);
    if (!emp) return;
    // Suggest a free username (first name, or first.last when taken).
    const taken = new Set(users.map(u => u.username.toLowerCase()));
    const parts = emp.name.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean);
    const username = [parts[0], parts.join('.')].find(u => u && u.length >= 3 && !taken.has(u)) || '';
    setF(p => ({ ...p, username: p.username || username, full_name: emp.name, email: emp.email || '', department: emp.department || '', designation: emp.role || '', joining_date: toYmd(emp.joining_date) || p.joining_date, shift_id: emp.shift_id || '', team_lead_id: emp.team_lead_id || '', manager_id: emp.manager_id || '' }));
  };
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    // Empty choices are sent as null so a field can really be cleared.
    const clean = (v: any) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : typeof x === 'string' ? x.trim() : x]));
    try {
      if (user) await apiService.updateUser(user.id, { ...clean(onlyChanges(before, f)), ...(password ? { password } : {}) } as any);
      else await apiService.createUser({ ...clean(f), password, ...(staffId ? { employee_id: staffId } : {}), ...(can('hr.salaries.edit') && salary !== '' ? { base_salary: Number(salary) || 0 } : {}) } as any);
      toast.success(user ? 'Account saved' : 'Account created');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save the account', { duration: 7000 }); }
  });

  return (
    <Modal title={user ? user.full_name : 'New account'} onClose={onClose}>
      <form onSubmit={save} className="space-y-6" autoComplete="off">
        {closed && <Notice>This account has {user!.beyond}, which you do not have. An administrator looks after its sign-in and permissions; you can change the other details.</Notice>}
        {!user && free.length > 0 && (
          <Field label="Is this person already in the staff list?" hint="Their record and history are then connected to the login">
            <select className={inputCls} value={staffId} onChange={e => linkStaff(e.target.value)}><option value="">No, add a new staff record</option>{free.map(e => <option key={e.id} value={e.id}>{e.name}{e.department ? `, ${e.department}` : ''}</option>)}</select>
          </Field>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Full name"><input required maxLength={100} {...bind('full_name')} /></Field>
          <Field label="E-mail"><input type="email" maxLength={150} disabled={closed} {...bind('email')} /></Field>
          <Field label="Username"><input required disabled={closed} pattern="[A-Za-z0-9._\-]{3,50}" title="3 to 50 letters, digits, dot, dash or underscore" autoComplete="off" autoCapitalize="none" spellCheck={false} {...bind('username')} /></Field>
          <PasswordInput label={user ? 'New password (empty = keep)' : 'First password'} required={!user} disabled={closed} autoComplete="new-password" suggest value={password} onChange={setPassword} />
          <Field label="Role" hint={role?.description}>
            <select required disabled={closed} {...bind('role')}>
              {!role && <option value={f.role}>{f.role}</option>}
              {roles.map(r => <option key={r.id} value={r.id} disabled={!mayGive(r) && r.id !== user?.role}>{r.label}{mayGive(r) ? '' : ' (only an administrator)'}</option>)}
            </select>
          </Field>
          <Field label="Department"><select {...bind('department')}><option value="">None</option>{f.department && !departments.some(d => d.name === f.department) && <option value={f.department}>{f.department}</option>}{departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}</select></Field>
          <Field label="Job title"><input maxLength={100} list="job-titles" {...bind('designation')} /></Field>
          <datalist id="job-titles">{optionsOf('JOB_TITLE').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</datalist>
          <Field label="Joined on"><input type="date" {...bind('joining_date')} /></Field>
          <Field label="Team lead"><select {...bind('team_lead_id')}><option value="">None</option>{others.map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></Field>
          <Field label="Manager"><select {...bind('manager_id')}><option value="">None</option>{others.map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></Field>
          <Field label="Shift" hint="Working days and hours"><select {...bind('shift_id')}><option value="">Company working time</option>{shifts.map(s => <option key={s.id} value={s.id}>{s.label} ({formatClock(s.start_time)}–{formatClock(s.end_time)})</option>)}</select></Field>
          {!user && !staffId && can('hr.salaries.edit') && <Field label="Monthly salary" hint="Can also be set later under Payroll"><input type="number" min={0} step="0.01" className={inputCls} value={salary} onChange={e => setSalary(e.target.value)} /></Field>}
        </div>
        <div className="space-y-3">
          {([['is_active', 'Can sign in', ''], ['force_password_change', 'Must choose a new password at the next sign-in', ''], ['remote_checkin', 'Works remotely', 'May check in from anywhere, even when check-in is limited to the office network']] as const).map(([k, label, hint]) => (
            <div key={k} className="flex items-start gap-3"><Switch id={`acc-${k}`} checked={!!f[k]} onChange={v => setF({ ...f, [k]: v })} /><div><label htmlFor={`acc-${k}`} className="text-sm font-semibold text-slate-700">{label}</label>{hint && <p className="text-xs text-slate-500">{hint}</p>}</div></div>
          ))}
        </div>
        {f.role !== 'ADMIN' && !closed && (
          <section className="border border-slate-200 rounded-xl">
            <button type="button" aria-expanded={more} onClick={() => setMore(m => !m)} className="w-full px-4 py-3 flex items-center justify-between text-sm font-semibold text-slate-800">
              <span>Exceptions for this person{exceptions > 0 && ` (${exceptions})`}</span><i className={`fas fa-chevron-down text-xs transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden="true"></i>
            </button>
            {more && (
              <div className="px-4 pb-4 space-y-5">
                <p className="text-sm text-slate-600">Usually the role decides. Use this when one person needs something different.</p>
                <Chips label="May also" add="Add a permission…" value={f.permission_overrides.add} options={permissions.filter(p => !roleKeys.includes(p.key) || f.permission_overrides.add.includes(p.key)).map(p => [p.key, p.name])} onChange={add => setF({ ...f, permission_overrides: { ...f.permission_overrides, add } })} />
                <Chips label="May not" tone="danger" add="Take away a permission…" value={f.permission_overrides.remove} options={permissions.filter(p => roleKeys.includes(p.key) || f.permission_overrides.remove.includes(p.key)).map(p => [p.key, p.name])} onChange={remove => setF({ ...f, permission_overrides: { ...f.permission_overrides, remove } })} />
                <Chips label="Also responsible for these departments" hint={role?.scope === 'DEPARTMENT' || role?.asset_scope === 'DEPARTMENT' ? undefined : 'Counts for roles that see "Own department"'} add="Add a department…" value={f.scope_departments} options={departments.filter(d => d.name !== f.department).map(d => [d.name, d.name])} onChange={scope_departments => setF({ ...f, scope_departments })} />
              </div>
            )}
          </section>
        )}
        <div className="flex justify-end gap-3 pt-5 border-t border-slate-200"><Button tone="secondary" onClick={onClose}>Cancel</Button><Button type="submit" icon="fa-save" busy={busy}>{user ? 'Save' : 'Create account'}</Button></div>
      </form>
    </Modal>
  );
};

const FILTERS: [string, string, (u: User) => boolean][] = [
  ['', 'All accounts', () => true], ['active', 'Can sign in', u => u.is_active !== false], ['off', 'Switched off', u => u.is_active === false],
  ['locked', 'Blocked', u => !!u.locked], ['never', 'Never signed in', u => !u.last_login_at], ['no2fa', 'Without two-step sign-in', u => !u.totp_enabled && u.is_active !== false]
];
/** Someone who used the software in the last five minutes. */
const isOnline = (u: User) => !!u.online_at && Date.now() - new Date(u.online_at).getTime() < 5 * 60_000;

/** Logins. Salary and probation live on the staff record and are never changed from here. */
const UserManagement: React.FC<{ currentUser: User; sub?: string }> = ({ currentUser, sub }) => {
  const { refresh } = useStore();
  const [lists, setLists] = useState<Lists | null>(null);
  const [failed, setFailed] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [roleId, setRoleId] = useState('');
  const [open, setOpen] = useState<{ user: User | null } | null>(null);
  const [link, setLink] = useState<{ link: string; username: string; emailed: boolean; email: string | null } | null>(null);

  const load = useCallback(async () => {
    try {
      const [users, roles, departments, shifts, staff, catalog] = await Promise.all([
        apiService.getUsers(), apiService.getRoles(), apiService.getDepartments(), apiService.getShifts(), can('hr.view') ? apiService.get<Employee>('employees') : Promise.resolve([]), apiService.getPermissions()
      ]);
      setLists({ users, roles, departments, shifts, staff, catalog }); setFailed('');
    } catch (e: any) { setFailed(e.message || 'Could not load the accounts'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const users = lists?.users;
  useOpened(sub, s => { const user = users!.find(u => u.id === s); if (s === 'new') setOpen({ user: null }); else if (user) setOpen({ user }); else toast.error('This account was not found'); }, !!users);
  const roleName = useCallback((id?: string) => lists?.roles.find(r => r.id === id)?.label || id || '', [lists]);
  const shown = useMemo(() => {
    const test = FILTERS.find(([k]) => k === filter)![2];
    return (users || []).filter(u => test(u) && (!roleId || u.role === roleId) && matchesSearch(search, [u.full_name, u.username, u.email, u.department, u.designation, roleName(u.role)]));
  }, [users, filter, roleId, search, roleName]);
  const nameOf = (id?: string | null) => users?.find(u => u.id === id)?.full_name;
  const { rows: ordered, th } = useSorted(shown, (u, k) => (k === 'name' ? u.full_name : k === 'role' ? roleName(u.role) : k === 'department' ? u.department : k === 'boss' ? nameOf(u.manager_id) || nameOf(u.team_lead_id) : k === 'seen' ? u.last_login_at : u.locked ? 'Blocked' : u.is_active !== false ? 'Active' : 'Inactive')), paged = usePaged(ordered);
  if (failed && !lists) return <Notice tone="danger" action={<Button size="sm" onClick={load}>Try again</Button>}>{failed}</Notice>;
  if (!lists) return <PageSkeleton />;

  const changed = async () => { await load(); refresh(['directory', 'employees', 'people']); };
  const run = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); await changed(); } catch (e: any) { toast.error(e.message || 'That did not work', { duration: 7000 }); } };
  const ask = async (u: User, action: 'sign-out' | 'unlock' | 'reset-two-factor', title: string, body: string, confirmLabel: string, done: string) => { if (await confirmDialog({ title, body, confirmLabel })) run(() => apiService.accountAction(u.id, action), done); };

  return (
    <>
      <PageActions><Button icon="fa-user-plus" onClick={() => setOpen({ user: null })}>New account</Button></PageActions>
      <Card flush>
        <div className="p-4 flex flex-wrap gap-3 border-b border-slate-100">
          <SearchBox value={search} onChange={setSearch} label="Search accounts" placeholder="Name, username, department…" />
          <select aria-label="Show" className={`${inputCls} sm:w-auto`} value={filter} onChange={e => setFilter(e.target.value)}>{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select aria-label="Role" className={`${inputCls} sm:w-auto`} value={roleId} onChange={e => setRoleId(e.target.value)}><option value="">All roles</option>{lists.roles.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
        </div>
        <TableWrap label="Accounts">
          <table className="data-table">
            <thead><tr>{th('name', 'Name')}{th('role', 'Role')}{th('department', 'Department')}{th('boss', 'Reports to')}{th('seen', 'Last sign-in')}{th('status', 'Status')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(u => {
                const extra = (u.permission_overrides?.add.length || 0) + (u.permission_overrides?.remove.length || 0), me = u.id === currentUser.id;
                return (
                  <tr key={u.id}>
                    <td><div className="flex items-center gap-3 text-left"><Avatar name={u.full_name} /><div className="min-w-0"><p className="font-semibold text-slate-800">{u.full_name}{me && <span className="text-slate-500 font-normal"> (you)</span>}</p><p className="text-xs text-slate-500">@{u.username}{u.email ? ` · ${u.email}` : ''}</p></div></div></td>
                    <td>{roleName(u.role)}{extra > 0 && <p className="text-xs text-slate-500">with {plural(extra, 'exception')}</p>}</td>
                    <td>{u.department || '—'}{!!u.scope_departments?.length && <p className="text-xs text-slate-500">also {u.scope_departments.join(', ')}</p>}</td>
                    <td>{nameOf(u.manager_id) || nameOf(u.team_lead_id) || '—'}</td>
                    <td className="whitespace-nowrap">{isOnline(u) ? <span className="text-emerald-700 font-semibold"><i className="fas fa-circle text-[8px] mr-1.5 align-middle" aria-hidden="true"></i>online</span> : formatAgo(u.last_login_at)}</td>
                    <td><div className="flex flex-wrap gap-1.5 justify-end sm:justify-start">
                      <StatusBadge status={u.locked ? 'BLOCKED' : u.is_active !== false ? 'ACTIVE' : 'INACTIVE'} />
                      {u.totp_enabled && <span title="Two-step sign-in is on" className="text-emerald-700"><i className="fas fa-shield-halved" role="img" aria-label="Two-step sign-in is on"></i></span>}
                    </div></td>
                    <td className="text-right"><Menu label={`Actions for ${u.full_name}`} items={[
                      { label: 'Edit', icon: 'fa-pen', onClick: () => setOpen({ user: u }), hidden: u.role === 'ADMIN' && !isAdmin() },
                      { label: 'Password link', icon: 'fa-key', hidden: u.is_active === false || !!u.beyond, onClick: async () => { try { setLink(await apiService.adminResetUserPassword(u.id) as any); } catch (e: any) { toast.error(e.message); } } },
                      { label: 'Unblock', icon: 'fa-lock-open', hidden: !u.locked || !!u.beyond, onClick: () => run(() => apiService.accountAction(u.id, 'unlock'), 'The account can sign in again') },
                      { label: me ? 'Sign out my other devices' : 'Sign out everywhere', icon: 'fa-right-from-bracket', hidden: !!u.beyond, onClick: () => ask(u, 'sign-out', me ? 'Sign out your other devices?' : `Sign out ${u.full_name} on all devices?`, 'They can sign in again with the same password.', 'Sign out', 'Signed out') },
                      { label: 'Turn off two-step sign-in', icon: 'fa-mobile-screen-button', hidden: !u.totp_enabled || !!u.beyond, onClick: () => ask(u, 'reset-two-factor', `Turn off two-step sign-in for ${u.full_name}?`, 'For someone who lost the phone and the recovery codes. Make sure it is really them who asks.', 'Turn off', 'Two-step sign-in is off for this account') },
                      { label: 'Delete login', icon: 'fa-trash-alt', tone: 'danger', divider: true, hidden: me || !!u.beyond, onClick: async () => { if (await confirmDialog({ title: `Delete the login of ${u.full_name}?`, body: `${u.username} can no longer sign in. The staff record and its history are kept and marked as left.`, tone: 'danger', confirmLabel: 'Delete' })) run(() => apiService.deleteUser(u.id), 'Login deleted'); } }
                    ]} /></td>
                  </tr>
                );
              })}
              {!shown.length && <EmptyRow span={7} icon="fa-user-slash" title="No account matches" />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      <p className="text-sm text-slate-500 mt-4">Staff who do not use this software, such as guards or office helpers, are added under Staff instead.</p>
      {open && <AccountForm key={open.user?.id || 'new'} user={open.user} lists={lists} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); changed(); }} />}
      {link && <ResetLinkModal {...link} onClose={() => setLink(null)} />}
    </>
  );
};
export default UserManagement;

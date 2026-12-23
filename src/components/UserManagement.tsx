import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { User, Role, Employee, Department, Shift } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { todayYmd, toYmd, formatDate } from '../lib/dates.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import Modal from './Modal.tsx';
import ResetLinkModal from './ResetLinkModal.tsx';
import { Field, SubmitButton, inputCls, TableWrap, usePaged } from './ui.tsx';

interface UserManagementProps {
  currentUser: User;
  /** Called after accounts change so the directory and staff list refresh. */
  onChanged?: () => void;
}

const blank = {
  username: '', password: '', role: 'STAFF', full_name: '', email: '', department: '', designation: '',
  joining_date: todayYmd(), shift_id: '', team_lead_id: '', manager_id: '', is_active: true,
  force_password_change: true, base_salary: '', employee_id: ''
};

/**
 * Logins. Every account is linked to a staff record; salary and probation live
 * on the staff record and are never changed from here.
 */
const UserManagement: React.FC<UserManagementProps> = ({ currentUser, onChanged }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<User | null>(null);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const [resetLink, setResetLink] = useState<{ link: string; username: string; emailed: boolean; email: string | null } | null>(null);

  const load = useCallback(async () => {
    try {
      const [u, r, d, s, e] = await Promise.all([
        apiService.getUsers(), apiService.getRoles(), apiService.getDepartments(),
        apiService.getShifts().catch(() => [] as Shift[]),
        can('hr.view') ? apiService.get<Employee>('employees').catch(() => [] as Employee[]) : Promise.resolve([] as Employee[])
      ]);
      setUsers(u); setRoles(r); setDepartments(d); setShifts(s); setEmployees(e);
    } catch (err: any) {
      toast.error(err.message || 'Could not load accounts');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  /** Same rule as the server: only access I have myself, unless an administrator opened the role for HR. */
  const mayGive = (r: Role) => currentUser.role === 'ADMIN' || (r.id !== 'ADMIN' && (!!r.delegable || (r.permissions || '').split(',').filter(Boolean).every(p => can(p.trim()))));
  const roleLabel = (id: string) => roles.find(r => r.id === id)?.label || id;
  const nameOf = (id?: string | null) => users.find(u => u.id === id)?.full_name || '';
  const unlinkedStaff = useMemo(() => employees.filter(e => !e.user_id && e.is_active !== false), [employees]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(u => [u.full_name, u.username, u.department, u.role, u.email].some(v => String(v ?? '').toLowerCase().includes(q)));
  }, [users, search]);
  const paged = usePaged(filtered);

  const openForm = (u?: User) => {
    setEditing(u || null);
    setF(u ? {
      ...blank, username: u.username, role: u.role, full_name: u.full_name, email: u.email || '', department: u.department || '',
      designation: u.designation || '', joining_date: toYmd(u.joining_date), shift_id: u.shift_id || '',
      team_lead_id: u.team_lead_id || '', manager_id: u.manager_id || '', is_active: u.is_active !== false,
      force_password_change: !!u.force_password_change
    } : blank);
    setOpen(true);
  };

  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    // Empty selections are sent as null so a field can really be cleared.
    const common = {
      username: f.username.trim(), role: f.role, full_name: f.full_name.trim(), email: f.email.trim() || null,
      department: f.department || null, designation: f.designation.trim() || null, joining_date: f.joining_date || null,
      shift_id: f.shift_id || null, team_lead_id: f.team_lead_id || null, manager_id: f.manager_id || null,
      is_active: f.is_active, force_password_change: f.force_password_change
    };
    try {
      if (editing) {
        await apiService.updateUser(editing.id, { ...common, ...(f.password ? { password: f.password } : {}) } as any);
        toast.success('Account updated');
      } else {
        await apiService.createUser({
          ...common, password: f.password,
          ...(f.employee_id ? { employee_id: f.employee_id } : {}),
          ...(can('hr.salaries') && f.base_salary !== '' ? { base_salary: Number(f.base_salary) || 0 } : {})
        } as any);
        toast.success('Account created');
      }
      setOpen(false);
      await load();
      onChanged?.();
    } catch (err: any) { toast.error(err.message || 'Could not save the account'); }
  });

  const remove = async (u: User) => {
    if (!await confirmDialog({ title: `Delete the login of ${u.full_name}?`, body: `${u.username} can no longer sign in. The staff record and history are kept and marked inactive.`, tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.deleteUser(u.id); toast.success('Account deleted'); await load(); onChanged?.(); }
    catch (err: any) { toast.error(err.message || 'Could not delete the account'); }
  };

  const resetPassword = async (u: User) => {
    if (!await confirmDialog({ title: 'Create a password reset link?', body: `You get a link for ${u.username} that works once, for one hour.`, confirmLabel: 'Create link' })) return;
    try {
      const r = await apiService.adminResetUserPassword(u.id);
      setResetLink({ link: r.link, username: r.username, emailed: r.emailed, email: r.email });
    } catch (err: any) { toast.error(err.message || 'Could not create a reset link'); }
  };

  const linkStaff = (id: string) => {
    const emp = unlinkedStaff.find(x => x.id === id);
    // Suggest a free username (first name, or first.last when taken).
    const taken = new Set(users.map(u => u.username.toLowerCase()));
    const parts = (emp?.name || '').toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean);
    const username = [parts[0], parts.join('.')].find(u => u && u.length >= 3 && !taken.has(u)) || '';
    setF(prev => emp
      ? { ...prev, username: prev.username || username, employee_id: id, full_name: emp.name, email: emp.email || '', department: emp.department || '', designation: emp.role || '', joining_date: toYmd(emp.joining_date) || prev.joining_date }
      : { ...prev, employee_id: '' });
  };

  const others = users.filter(u => u.is_active !== false && u.id !== editing?.id);
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-6 sm:p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-5">
          <div className="w-14 h-14 bg-primary-50 text-primary-600 rounded-2xl flex items-center justify-center text-2xl border border-primary-100"><i className="fas fa-user-shield"></i></div>
          <div>
            <p className="text-slate-500 text-sm">{users.length} login(s). Staff who do not use the system are added in the Staff Directory instead.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search…" aria-label="Search accounts" className="px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm w-44" />
          <button type="button" onClick={() => openForm()} className="px-4 py-2.5 bg-primary-600 text-white rounded-xl font-bold text-sm hover:bg-primary-700 transition whitespace-nowrap"><i className="fas fa-user-plus mr-2"></i>New account</button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <TableWrap>
          <table className="w-full text-left text-xs">
            <thead><tr className="bg-slate-50 text-slate-500 text-xs font-bold">
              <th className="px-6 py-4">Name</th><th className="px-6 py-4">Role</th><th className="px-6 py-4">Department</th>
              <th className="px-6 py-4">Reports to</th><th className="px-6 py-4">Joined</th><th className="px-6 py-4">Status</th><th className="px-6 py-4 text-center">Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-50">
              {paged.rows.map(u => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="px-6 py-4"><p className="font-bold text-slate-800">{u.full_name}{u.id === currentUser.id && <span className="ml-2 text-xs text-primary-600 font-bold">You</span>}</p><p className="text-xs text-slate-500">@{u.username}{u.email ? ` · ${u.email}` : ''}</p></td>
                  <td className="px-6 py-4"><span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-bold text-xs">{roleLabel(u.role)}</span></td>
                  <td className="px-6 py-4 text-slate-600">{u.department || '—'}{u.designation ? <p className="text-xs text-slate-500">{u.designation}</p> : null}</td>
                  <td className="px-6 py-4 text-slate-600">{nameOf(u.manager_id) || nameOf(u.team_lead_id) || '—'}</td>
                  <td className="px-6 py-4 text-slate-600 whitespace-nowrap">{formatDate(u.joining_date)}</td>
                  <td className="px-6 py-4">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold border ${u.is_active !== false ? 'bg-emerald-50 text-emerald-700 border-emerald-100' : 'bg-rose-50 text-rose-700 border-rose-100'}`}>{u.is_active !== false ? 'Active' : 'Disabled'}</span>
                    {u.force_password_change && <p className="text-xs text-amber-700 font-bold mt-1">Must change password</p>}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex justify-center gap-2">
                      <button type="button" onClick={() => openForm(u)} title="Edit" aria-label="Edit" className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 flex items-center justify-center"><i className="fas fa-edit text-xs"></i></button>
                      <button type="button" onClick={() => resetPassword(u)} title="Password reset link" aria-label="Password reset link" className="w-8 h-8 rounded-lg bg-primary-50 text-primary-600 hover:bg-primary-100 flex items-center justify-center"><i className="fas fa-key text-xs"></i></button>
                      {u.id !== currentUser.id && <button type="button" onClick={() => remove(u)} title="Delete" aria-label="Delete" className="w-8 h-8 rounded-lg bg-slate-50 text-slate-500 hover:bg-rose-50 hover:text-rose-700 flex items-center justify-center"><i className="fas fa-trash-alt text-xs"></i></button>}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && <tr><td colSpan={7} className="py-16 text-center text-slate-500 font-bold text-xs">No accounts found</td></tr>}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </div>

      {open && (
        <Modal title={editing ? `Edit account — ${editing.username}` : 'New account'} onClose={() => setOpen(false)}>
          <form onSubmit={save} className="space-y-5" autoComplete="off">
            {!editing && unlinkedStaff.length > 0 && (
              <Field label="Existing staff record (optional)" hint="Pick someone from the Staff Directory who has no login yet to give them this account">
                <select className={inputCls} value={f.employee_id} onChange={e => linkStaff(e.target.value)}>
                  <option value="">— Create a new staff record —</option>
                  {unlinkedStaff.map(e => <option key={e.id} value={e.id}>{e.name}{e.department ? ` · ${e.department}` : ''}</option>)}
                </select>
              </Field>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <Field label="Full name"><input required maxLength={100} className={inputCls} value={f.full_name} onChange={set('full_name')} /></Field>
              <Field label="Email"><input type="email" maxLength={150} className={inputCls} value={f.email} onChange={set('email')} /></Field>
              <Field label="Username"><input required pattern="[A-Za-z0-9._\-]{3,50}" title="3-50 letters, digits, dot, dash or underscore" autoComplete="off" className={inputCls} value={f.username} onChange={set('username')} /></Field>
              <Field label={editing ? 'New password (leave empty to keep)' : 'Password'} hint="At least 8 characters">
                <input type="password" required={!editing} minLength={8} autoComplete="new-password" className={inputCls} value={f.password} onChange={set('password')} />
              </Field>
              <Field label="Role" hint={roles.find(r => r.id === f.role)?.description}>
                <select required className={inputCls} value={f.role} onChange={set('role')}>
                  {!roles.some(r => r.id === f.role) && <option value={f.role}>{f.role}</option>}
                  {roles.map(r => <option key={r.id} value={r.id} disabled={!mayGive(r) && r.id !== editing?.role}>{r.label}{mayGive(r) ? '' : ' (administrator only)'}</option>)}
                </select>
              </Field>
              <Field label="Department">
                <select className={inputCls} value={f.department} onChange={set('department')}>
                  <option value="">— None —</option>
                  {f.department && !departments.some(d => d.name === f.department) && <option value={f.department}>{f.department}</option>}
                  {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
                </select>
              </Field>
              <Field label="Job title"><input maxLength={100} className={inputCls} value={f.designation} onChange={set('designation')} /></Field>
              <Field label="Joining date"><input type="date" className={inputCls} value={f.joining_date} onChange={set('joining_date')} /></Field>
              <Field label="Team lead">
                <select className={inputCls} value={f.team_lead_id} onChange={set('team_lead_id')}>
                  <option value="">— None —</option>
                  {others.map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                </select>
              </Field>
              <Field label="Manager">
                <select className={inputCls} value={f.manager_id} onChange={set('manager_id')}>
                  <option value="">— None —</option>
                  {others.map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                </select>
              </Field>
              <Field label="Shift" hint="Decides working days and when a check-in counts as late">
                <select className={inputCls} value={f.shift_id} onChange={set('shift_id')}>
                  <option value="">Organisation default</option>
                  {shifts.map(s => <option key={s.id} value={s.id}>{s.label} ({s.start_time}–{s.end_time})</option>)}
                </select>
              </Field>
              {!editing && !f.employee_id && can('hr.salaries') && (
                <Field label="Base salary (monthly)" hint="Can be set later in Payroll"><input type="number" min={0} step="0.01" className={inputCls} value={f.base_salary} onChange={set('base_salary')} /></Field>
              )}
            </div>
            <div className="flex flex-wrap gap-6 text-sm text-slate-700">
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-primary-600" checked={f.is_active} onChange={e => setF({ ...f, is_active: e.target.checked })} /> Account is active</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="accent-primary-600" checked={f.force_password_change} onChange={e => setF({ ...f, force_password_change: e.target.checked })} /> Must change password at next login</label>
            </div>
            <SubmitButton busy={busy} icon="fa-user-check">{editing ? 'Save account' : 'Create account'}</SubmitButton>
          </form>
        </Modal>
      )}

      {resetLink && <ResetLinkModal {...resetLink} onClose={() => setResetLink(null)} />}
    </div>
  );
};

export default UserManagement;

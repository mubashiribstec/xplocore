
import React, { useState, useEffect, useMemo } from 'react';
import toast from 'react-hot-toast';
import { User, UserRole, Employee, Department, Shift } from '../types.ts';
import { apiService } from '../api.ts';
import GenericListView from './GenericListView.tsx';
import ResetLinkModal from './ResetLinkModal.tsx';

/**
 * The MariaDB driver normalises DATE columns into JS Date objects (or full
 * ISO strings depending on serialisation), but `<input type="date">` only
 * accepts YYYY-MM-DD. Strip whatever we got down to a plain local date.
 */
const toYmd = (val: unknown): string => {
  if (!val) return '';
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
    const m = val.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) {
      const pad = (n: number) => n.toString().padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    return '';
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())}`;
  }
  return '';
};

interface UserManagementProps {
  currentUser: User;
}

const UserManagement: React.FC<UserManagementProps> = ({ currentUser }) => {
  const [resetLink, setResetLink] = useState<{ link: string; username: string; emailed: boolean; email: string | null } | null>(null);

  const handleResetPassword = async (u: User) => {
    if (!window.confirm(`Generate a password-reset link for ${u.username}?`)) return;
    try {
      const r = await apiService.adminResetUserPassword(u.id);
      setResetLink({ link: r.link, username: r.username, emailed: r.emailed, email: r.email });
    } catch (err: any) {
      toast.error(err.message || 'Could not generate reset link');
    }
  };
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [saving, setSaving] = useState(false);

  const [formData, setFormData] = useState({
    username: '',
    password: '',
    role: UserRole.STAFF,
    full_name: '',
    email: '',
    department: '',
    shift_start_time: '09:00',
    shift_id: '',
    team_lead_id: '',
    manager_id: '',
    joining_date: new Date().toISOString().split('T')[0],
    designation: '',
    is_active: true,
    base_salary: 30000,
    probation_months: 3
  });

  // Fix: Defined fetchData to synchronize state with backend
  const fetchData = async () => {
    setLoading(true);
    try {
      const [u, d, s] = await Promise.all([
        apiService.getUsers(),
        apiService.getDepartments(),
        apiService.getShifts().catch(() => [] as Shift[])
      ]);
      setUsers(u || []);
      setDepartments(d || []);
      setShifts(s || []);
    } catch (err) {
      console.error("Data fetch error", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Fix: Derived teamLeads and managers from users list for use in form dropdowns
  const teamLeads = useMemo(() => users.filter(u => u.role === UserRole.TEAM_LEAD || u.role === UserRole.ADMIN), [users]);
  const managers = useMemo(() => users.filter(u => u.role === UserRole.MANAGER || u.role === UserRole.ADMIN), [users]);

  const handleOpenModal = (user?: User) => {
    if (user) {
      setEditingUser(user);
      const today = new Date();
      const todayYmd = `${today.getFullYear()}-${(today.getMonth() + 1).toString().padStart(2, '0')}-${today.getDate().toString().padStart(2, '0')}`;
      setFormData({
        username: user.username,
        password: '', // Don't show existing passwords
        role: user.role,
        full_name: user.full_name,
        email: user.email || '',
        department: user.department,
        shift_start_time: user.shift_start_time || '09:00',
        shift_id: (user as any).shift_id || '',
        team_lead_id: user.team_lead_id || '',
        manager_id: user.manager_id || '',
        joining_date: toYmd(user.joining_date) || todayYmd,
        designation: user.designation || '',
        is_active: user.is_active,
        base_salary: 30000,
        probation_months: 3
      });
    } else {
      setEditingUser(null);
      setFormData({
        username: '',
        password: '',
        role: UserRole.STAFF,
        full_name: '',
        email: '',
        department: departments[0]?.name || '',
        shift_start_time: '09:00',
        shift_id: '',
        team_lead_id: '',
        manager_id: '',
        joining_date: new Date().toISOString().split('T')[0],
        designation: '',
        is_active: true,
        base_salary: 30000,
        probation_months: 3
      });
    }
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    const userId = editingUser ? editingUser.id : `U-${Date.now()}`;
    try {
      const userToSave: User = {
        id: userId,
        username: formData.username,
        role: formData.role,
        full_name: formData.full_name,
        department: formData.department,
        email: formData.email || undefined,
        shift_start_time: formData.shift_start_time,
        ...(formData.shift_id ? { shift_id: formData.shift_id } : { shift_id: null }) as any,
        team_lead_id: formData.team_lead_id || undefined,
        manager_id: formData.manager_id || undefined,
        joining_date: formData.joining_date,
        designation: formData.designation || undefined,
        is_active: formData.is_active
      };
      if (formData.password) userToSave.password = formData.password;

      await apiService.saveUser(userToSave);

      const employeeToSave: Employee = {
        id: `EMP-${userId}`,
        name: formData.full_name,
        email: formData.email || '',
        department: formData.department,
        role: formData.designation || formData.role.replace('_', ' ').toLowerCase(),
        team_lead_id: formData.team_lead_id || undefined,
        manager_id: formData.manager_id || undefined,
        joining_date: formData.joining_date,
        is_active: formData.is_active,
        base_salary: formData.base_salary,
        probation_months: formData.probation_months
      };
      await apiService.saveEmployee(employeeToSave);

      toast.success(editingUser ? 'Account updated' : 'Account created');
      setIsModalOpen(false);
      fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Persistence Error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (id === 'U-001') {
      toast.error('Root administrator cannot be deleted.');
      return;
    }
    if (id === currentUser.id) {
      toast.error('You cannot delete your own account.');
      return;
    }
    if (!window.confirm('Permanently delete this user account?')) return;
    try {
      await apiService.deleteUser(id);
      toast.success('Account deleted');
      fetchData();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  return (
    <div className="space-y-8 animate-fadeIn">
      <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-6">
          <div className="w-16 h-16 bg-indigo-50 rounded-2xl flex items-center justify-center text-indigo-600 text-3xl border border-indigo-100">
            <i className="fas fa-user-shield"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">Account Management</h3>
            <p className="text-slate-500 font-medium">Configure authentication profiles and hierarchy</p>
          </div>
        </div>
        <button 
          onClick={() => handleOpenModal()}
          className="px-6 py-3 bg-indigo-600 text-white rounded-2xl font-bold text-sm hover:bg-indigo-700 transition"
        >
          Add New Account
        </button>
      </div>

      <GenericListView 
        title="Active Directory" 
        icon="fa-users" 
        items={users} 
        columns={['username', 'full_name', 'role', 'department', 'is_active']}
        onEdit={(u) => handleOpenModal(u)}
        onDelete={(u) => handleDelete(u.id)}
      />

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-xl rounded-3xl p-8 animate-fadeIn max-h-[90vh] overflow-y-auto custom-scrollbar">
            <h3 className="text-xl font-bold mb-1">{editingUser ? 'Edit User Profile' : 'Register User'}</h3>
            <p className="text-xs text-slate-400 mb-6 uppercase font-bold tracking-widest">Setup access and organizational reporting</p>
            
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-2 gap-5">
                <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-500">Full Name</label>
                    <input required type="text" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" value={formData.full_name} onChange={e => setFormData({...formData, full_name: e.target.value})} />
                </div>
                <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-500">Department</label>
                    <select className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" value={formData.department} onChange={e => setFormData({...formData, department: e.target.value})}>
                        {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
                    </select>
                </div>
              </div>

              <div className="bg-emerald-50/50 p-6 rounded-2xl border border-emerald-100 space-y-4">
                 <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest mb-1">Financial Terms (Synced to Payroll)</p>
                 <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Starting Base Salary (PKR)</label>
                        <input required type="number" className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm font-bold text-emerald-600" value={formData.base_salary} onChange={e => setFormData({...formData, base_salary: parseFloat(e.target.value)})} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Probation (Months)</label>
                        <input required type="number" className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl text-sm font-bold text-amber-600" value={formData.probation_months} onChange={e => setFormData({...formData, probation_months: parseInt(e.target.value)})} />
                    </div>
                 </div>
              </div>

              <div className="grid grid-cols-2 gap-5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500">Role</label>
                  <select className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" value={formData.role} onChange={e => setFormData({...formData, role: e.target.value as UserRole})}>
                    {Object.values(UserRole).map(role => <option key={role} value={role}>{role}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500">Shift</label>
                  {shifts.length > 0 ? (
                    <select className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" value={formData.shift_id} onChange={e => {
                      const s = shifts.find(x => x.id === e.target.value);
                      setFormData({ ...formData, shift_id: e.target.value, shift_start_time: s?.start_time || formData.shift_start_time });
                    }}>
                      <option value="">— Use org default —</option>
                      {shifts.map(s => <option key={s.id} value={s.id}>{s.label} · {s.start_time}–{s.end_time}</option>)}
                    </select>
                  ) : (
                    <input required type="time" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" value={formData.shift_start_time} onChange={e => setFormData({...formData, shift_start_time: e.target.value})} />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500">Username</label>
                  <input required type="text" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" value={formData.username} onChange={e => setFormData({...formData, username: e.target.value})} readOnly={!!editingUser} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500">Password {editingUser && '(Leave blank for no change)'}</label>
                  <input type="password" required={!editingUser} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" value={formData.password} onChange={e => setFormData({...formData, password: e.target.value})} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500">Designation (Optional)</label>
                  <input type="text" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold text-indigo-600" value={formData.designation} onChange={e => setFormData({...formData, designation: e.target.value})} placeholder="e.g. Senior Backend Lead" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500">Joining Date</label>
                  <input required type="date" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" value={formData.joining_date} onChange={e => setFormData({...formData, joining_date: e.target.value})} />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500">Email Address</label>
                <input type="email" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} placeholder="user@company.com" />
              </div>

              <div className="grid grid-cols-2 gap-5">
                <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-500">Team Lead</label>
                    <select className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" value={formData.team_lead_id} onChange={e => setFormData({...formData, team_lead_id: e.target.value})}>
                        <option value="">No TL Assigned</option>
                        {/* Fix: teamLeads is now correctly defined */}
                        {teamLeads.map(tl => <option key={tl.id} value={tl.id}>{tl.full_name}</option>)}
                    </select>
                </div>
                <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-500">Manager</label>
                    <select className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" value={formData.manager_id} onChange={e => setFormData({...formData, manager_id: e.target.value})}>
                        <option value="">No Manager Assigned</option>
                        {/* Fix: managers is now correctly defined */}
                        {managers.map(m => <option key={m.id} value={m.id}>{m.full_name}</option>)}
                    </select>
                </div>
              </div>

              <div className="flex gap-4 pt-4">
                {editingUser && editingUser.id !== currentUser.id && (
                  <button
                    type="button"
                    onClick={() => { setIsModalOpen(false); handleResetPassword(editingUser); }}
                    className="px-5 py-4 bg-amber-50 text-amber-700 border border-amber-200 rounded-2xl font-bold hover:bg-amber-100 transition"
                    title="Generate a password-reset link"
                  >
                    <i className="fas fa-key mr-1"></i> Reset password
                  </button>
                )}
                <button type="button" onClick={() => setIsModalOpen(false)} className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
                <button type="submit" disabled={saving} className="flex-1 py-4 bg-indigo-600 text-white rounded-2xl font-bold disabled:opacity-50">
                  {saving ? <i className="fas fa-spinner animate-spin"></i> : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {resetLink && (
        <ResetLinkModal
          {...resetLink}
          onClose={() => setResetLink(null)}
        />
      )}
    </div>
  );
};

export default UserManagement;

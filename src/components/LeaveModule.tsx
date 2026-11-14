
import React, { useState, useEffect, useMemo } from 'react';
import toast from 'react-hot-toast';
import { LeaveRequest, User, UserRole, LeaveBalance, SystemSettings, Employee, LookupOption } from '../types.ts';
import { apiService } from '../api.ts';
import Modal from './Modal.tsx';

interface LeaveModuleProps {
  currentUser: User;
  allUsers?: User[];
  employees?: Employee[];
  settings: SystemSettings;
}

// Fallback used only when the admin hasn't seeded any LEAVE_TYPE lookup rows.
const FALLBACK_LEAVE_TYPES = ['VACATION', 'SICK', 'CASUAL', 'OTHER'];
type LeaveType = string;

const daysBetween = (start: string, end: string) => {
  if (!start || !end) return 0;
  const s = new Date(start).getTime();
  const e = new Date(end).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 0;
  return Math.floor((e - s) / (1000 * 60 * 60 * 24)) + 1;
};

const LeaveModule: React.FC<LeaveModuleProps> = ({ currentUser, allUsers = [], employees = [], settings }) => {
  const [allocModalOpen, setAllocModalOpen] = useState(false);
  const [leaveTypeOptions, setLeaveTypeOptions] = useState<LookupOption[]>([]);
  const LEAVE_TYPES: string[] = leaveTypeOptions.length
    ? leaveTypeOptions.map(o => o.value)
    : FALLBACK_LEAVE_TYPES;
  const labelFor = (value: string) =>
    leaveTypeOptions.find(o => o.value === value)?.label || value;
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editingLeave, setEditingLeave] = useState<LeaveRequest | null>(null);
  const [formData, setFormData] = useState({
    start_date: '',
    end_date: '',
    leave_type: 'VACATION' as LeaveType,
    reason: '',
    username: ''
  });

  const sanitizeDate = (d: string) => (!d ? '' : (d.includes('T') ? d.split('T')[0] : d));

  const fetchLeaves = async () => {
    try {
      const data = await apiService.getLeaveRequests();
      setLeaves(data);
    } catch (err: any) {
      toast.error(err.message || 'Failed to load leaves');
    }
  };

  const fetchBalances = async () => {
    try {
      const data = await apiService.getLeaveBalances(currentUser.id);
      setBalances(data);
    } catch (err) {
      // Balances are optional; absent rows just mean defaults apply.
    }
  };

  useEffect(() => { fetchLeaves(); fetchBalances(); }, [currentUser.id]);
  useEffect(() => {
    apiService.getLookups('LEAVE_TYPE')
      .then(rows => setLeaveTypeOptions(rows || []))
      .catch(() => setLeaveTypeOptions([]));
  }, []);

  const defaultDays = settings.default_leave_days || 20;
  const balanceFor = (type: LeaveType) => {
    const row = balances.find(b => b.leave_type === type);
    const total = row?.total_days ?? defaultDays;
    const used = row?.used_days ?? 0;
    return { total, used, remaining: Math.max(0, total - used) };
  };

  const upsertBalance = async (userId: string, type: LeaveType, deltaDays: number) => {
    try {
      const all = userId === currentUser.id
        ? balances
        : await apiService.getLeaveBalances(userId);
      const existing = all.find(b => b.leave_type === type);
      const year = new Date().getFullYear();
      const total = existing?.total_days ?? defaultDays;
      const used = (existing?.used_days ?? 0) + deltaDays;
      await apiService.saveLeaveBalance({ user_id: userId, leave_type: type, year, total_days: total, used_days: Math.max(0, used) });
      if (userId === currentUser.id) fetchBalances();
    } catch (_) {
      // best-effort; UI continues even if balance write fails.
    }
  };

  const handleOpenModal = (leave?: LeaveRequest) => {
    if (leave) {
      setEditingLeave(leave);
      setFormData({
        start_date: sanitizeDate(leave.start_date),
        end_date: sanitizeDate(leave.end_date),
        leave_type: leave.leave_type as LeaveType,
        reason: leave.reason,
        username: leave.username
      });
    } else {
      setEditingLeave(null);
      setFormData({
        start_date: '',
        end_date: '',
        leave_type: 'VACATION',
        reason: '',
        username: currentUser.full_name
      });
    }
    setIsModalOpen(true);
  };

  const sendManagerNotification = async (request: LeaveRequest) => {
    const targets = [currentUser.manager_id, currentUser.team_lead_id].filter(Boolean) as string[];
    for (const target of targets) {
      try {
        await apiService.createNotification({
          recipient_id: target,
          sender_name: currentUser.full_name,
          message: `${currentUser.full_name} has applied for ${request.leave_type.toLowerCase()} from ${request.start_date} to ${request.end_date}.`,
          type: 'LEAVE',
          is_read: false
        });
      } catch (_) { /* non-fatal */ }
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const start = sanitizeDate(formData.start_date);
    const end = sanitizeDate(formData.end_date);
    if (new Date(end) < new Date(start)) {
      toast.error('End date must be on or after start date.');
      return;
    }
    const days = daysBetween(start, end);
    if (!editingLeave) {
      const bal = balanceFor(formData.leave_type);
      if (days > bal.remaining) {
        toast.error(`Only ${bal.remaining} ${formData.leave_type.toLowerCase()} day(s) remaining.`);
        return;
      }
    }

    setSubmitting(true);
    const isNew = !editingLeave;
    const id = editingLeave ? editingLeave.id : `LV-${Date.now()}`;
    const request: LeaveRequest = {
      ...formData,
      start_date: start,
      end_date: end,
      id,
      user_id: editingLeave ? editingLeave.user_id : currentUser.id,
      username: formData.username || currentUser.username,
      status: editingLeave ? editingLeave.status : 'PENDING'
    };

    try {
      await apiService.saveLeaveRequest(request);
      if (isNew) await sendManagerNotification(request);
      toast.success(isNew ? 'Leave application submitted' : 'Leave record updated');
      setIsModalOpen(false);
      setEditingLeave(null);
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.message || 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateStatus = async (leave: LeaveRequest, status: 'APPROVED' | 'REJECTED') => {
    try {
      const prevStatus = leave.status;
      // No-op writes shouldn't trigger balance churn.
      if (prevStatus === status) return;

      await apiService.saveLeaveRequest({
        ...leave,
        status,
        start_date: sanitizeDate(leave.start_date),
        end_date: sanitizeDate(leave.end_date)
      });
      if (leave.user_id) {
        await apiService.createNotification({
          recipient_id: leave.user_id,
          sender_name: currentUser.full_name,
          message: `Your leave request for ${sanitizeDate(leave.start_date)} has been ${status.toLowerCase()}.`,
          type: 'LEAVE',
          is_read: false
        }).catch(() => { /* non-fatal */ });
      }

      // Balance adjustment: only on the prev→new transition. PENDING/REJECTED
      // → APPROVED consumes days; APPROVED → PENDING/REJECTED restores them.
      // Without this, repeated approvals would multiply used_days and a
      // flipped APPROVED → REJECTED would permanently consume balance.
      const days = daysBetween(sanitizeDate(leave.start_date), sanitizeDate(leave.end_date));
      if (days > 0 && leave.user_id) {
        if (prevStatus !== 'APPROVED' && status === 'APPROVED') {
          await upsertBalance(leave.user_id, leave.leave_type as LeaveType, days);
        } else if (prevStatus === 'APPROVED' && status !== 'APPROVED') {
          await upsertBalance(leave.user_id, leave.leave_type as LeaveType, -days);
        }
      }

      toast.success(`Leave ${status.toLowerCase()}`);
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.message || 'Update failed');
    }
  };

  const handleWithdraw = async (id: string) => {
    if (!window.confirm('Withdraw this pending leave request?')) return;
    try {
      await apiService.deleteLeaveRequest(id);
      toast.success('Request withdrawn');
      fetchLeaves();
    } catch (err: any) {
      toast.error(err.message || 'Withdraw failed');
    }
  };

  const handleBulkApprove = async (status: 'APPROVED' | 'REJECTED') => {
    if (selected.size === 0) return;
    if (!window.confirm(`${status === 'APPROVED' ? 'Approve' : 'Reject'} ${selected.size} request(s)?`)) return;
    setBulkBusy(true);
    let failed = 0;
    for (const id of selected) {
      const leave = leaves.find(l => l.id === id);
      if (!leave) continue;
      try { await handleUpdateStatus(leave, status); }
      catch (_) { failed++; }
    }
    setBulkBusy(false);
    setSelected(new Set());
    if (failed === 0) toast.success(`${selected.size} request(s) ${status.toLowerCase()}`);
    else toast.error(`Failed on ${failed} of ${selected.size}`);
  };

  const toggleSelect = (id: string) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };

  const isManagement = currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.MANAGER || currentUser.role === UserRole.HR || currentUser.role === UserRole.TEAM_LEAD;

  const filteredLeaves = useMemo(() => {
    if (currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.HR) return leaves;
    if (currentUser.role === UserRole.MANAGER) {
      const subordinateUserIds = allUsers.filter(u => u.department === currentUser.department).map(u => u.id);
      return leaves.filter(l => subordinateUserIds.includes(l.user_id) || l.user_id === currentUser.id);
    }
    if (currentUser.role === UserRole.TEAM_LEAD) {
      const subordinateUserIds = allUsers.filter(u => u.team_lead_id === currentUser.id).map(u => u.id);
      return leaves.filter(l => subordinateUserIds.includes(l.user_id) || l.user_id === currentUser.id);
    }
    return leaves.filter(l => l.user_id === currentUser.id);
  }, [leaves, currentUser, allUsers]);

  const days = daysBetween(formData.start_date, formData.end_date);
  const currentBalance = balanceFor(formData.leave_type);

  return (
    <div className="space-y-8 animate-fadeIn">
      <div className="flex items-center justify-between bg-white p-8 rounded-3xl border border-slate-100 shadow-sm">
        <div className="flex items-center gap-6">
          <div className="w-16 h-16 bg-emerald-50 rounded-2xl flex items-center justify-center text-emerald-600 text-3xl border border-emerald-100">
            <i className="fas fa-calendar-alt"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">Leave Management</h3>
            <p className="text-slate-500 font-medium">Request time off or manage staff leave applications</p>
          </div>
        </div>
        <div className="flex gap-3">
          {currentUser.role === UserRole.ADMIN && (
            <button
              onClick={() => setAllocModalOpen(true)}
              className="px-5 py-4 bg-white border border-slate-200 text-slate-700 rounded-2xl font-bold hover:bg-slate-50 transition"
              title="Allocate annual leave days per employee"
            >
              <i className="fas fa-sliders-h mr-2"></i> Allocate leaves
            </button>
          )}
          <button
            onClick={() => handleOpenModal()}
            className="px-8 py-4 bg-primary-600 text-white rounded-2xl font-bold hover:bg-primary-700 shadow-lg shadow-primary-100 transition"
          >
            Apply for Leave
          </button>
        </div>
      </div>

      {/* Personal leave balance cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {LEAVE_TYPES.map(t => {
          const b = balanceFor(t);
          const pct = b.total > 0 ? Math.round((b.used / b.total) * 100) : 0;
          return (
            <div key={t} className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{labelFor(t)}</p>
              <div className="mt-2 flex items-end justify-between">
                <div>
                  <p className="text-2xl font-black text-slate-800">{b.remaining}</p>
                  <p className="text-[10px] text-slate-400 font-bold">of {b.total} days left</p>
                </div>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${pct >= 80 ? 'bg-rose-50 text-rose-600' : pct >= 50 ? 'bg-amber-50 text-amber-600' : 'bg-emerald-50 text-emerald-600'}`}>
                  {pct}% used
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-bold text-slate-800 poppins">Leave Ledger</h3>
          <p className="text-[10px] text-slate-400 font-bold uppercase">Decision tracking & history</p>
        </div>
        {isManagement && selected.size > 0 && (
          <div className="px-6 py-3 bg-primary-50/40 border-b border-primary-100 flex items-center justify-between">
            <p className="text-xs font-bold text-primary-700">
              <i className="fas fa-check-circle mr-2"></i>{selected.size} selected
            </p>
            <div className="flex gap-2">
              <button onClick={() => setSelected(new Set())} className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-lg text-[10px] font-bold uppercase">Clear</button>
              <button onClick={() => handleBulkApprove('REJECTED')} disabled={bulkBusy} className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-[10px] font-bold uppercase disabled:opacity-50">
                {bulkBusy ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-times mr-1"></i> Reject</>}
              </button>
              <button onClick={() => handleBulkApprove('APPROVED')} disabled={bulkBusy} className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-[10px] font-bold uppercase disabled:opacity-50">
                {bulkBusy ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-check mr-1"></i> Approve</>}
              </button>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
                {isManagement && <th className="pl-6 pr-2 py-5 w-8"></th>}
                <th className="px-6 py-5">Employee</th>
                <th className="px-6 py-5">Date Range</th>
                <th className="px-6 py-5">Days</th>
                <th className="px-6 py-5">Type</th>
                <th className="px-6 py-5">Reason</th>
                <th className="px-6 py-5">Status</th>
                <th className="px-6 py-5 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {filteredLeaves
                .sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''))
                .map(leave => {
                const isOwner = leave.user_id === currentUser.id;
                const canWithdraw = isOwner && leave.status === 'PENDING';
                const canApprove = isManagement && leave.status === 'PENDING' && !isOwner;
                const range = `${sanitizeDate(leave.start_date)} → ${sanitizeDate(leave.end_date)}`;
                const d = daysBetween(sanitizeDate(leave.start_date), sanitizeDate(leave.end_date));

                return (
                  <tr key={leave.id} className={`hover:bg-slate-50 transition ${selected.has(leave.id) ? 'bg-primary-50/30' : ''}`}>
                    {isManagement && (
                      <td className="pl-6 pr-2 py-4">
                        {canApprove ? (
                          <input
                            type="checkbox"
                            className="accent-primary-600"
                            checked={selected.has(leave.id)}
                            onChange={() => toggleSelect(leave.id)}
                          />
                        ) : <span className="inline-block w-4" />}
                      </td>
                    )}
                    <td className="px-6 py-4 text-xs font-bold text-slate-800">{leave.username}</td>
                    <td className="px-6 py-4 text-xs text-slate-600">{range}</td>
                    <td className="px-6 py-4 text-xs font-bold text-slate-700">{d}</td>
                    <td className="px-6 py-4">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-[10px] font-bold uppercase">{leave.leave_type}</span>
                    </td>
                    <td className="px-6 py-4 text-xs text-slate-500 max-w-xs truncate">{leave.reason}</td>
                    <td className="px-6 py-4">
                      <span className={`px-2 py-1 rounded-full text-[9px] font-bold uppercase border ${
                        leave.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' :
                        leave.status === 'REJECTED' ? 'bg-rose-50 text-rose-600 border-rose-100' :
                        'bg-amber-50 text-amber-600 border-amber-100'
                      }`}>
                        {leave.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <div className="flex justify-center gap-2">
                        {canApprove && (
                          <>
                            <button onClick={() => handleUpdateStatus(leave, 'APPROVED')} className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 flex items-center justify-center transition" title="Approve">
                              <i className="fas fa-check"></i>
                            </button>
                            <button onClick={() => handleUpdateStatus(leave, 'REJECTED')} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 flex items-center justify-center transition" title="Reject">
                              <i className="fas fa-times"></i>
                            </button>
                          </>
                        )}
                        {canWithdraw && (
                          <button onClick={() => handleWithdraw(leave.id)} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white flex items-center justify-center transition" title="Withdraw">
                            <i className="fas fa-trash-alt"></i>
                          </button>
                        )}
                        {(currentUser.role === UserRole.ADMIN || (isManagement && !canApprove && !canWithdraw)) && (
                          <button onClick={() => handleOpenModal(leave)} className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100 flex items-center justify-center transition" title="Edit">
                            <i className="fas fa-edit text-xs"></i>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredLeaves.length === 0 && (
                <tr><td colSpan={isManagement ? 8 : 7} className="py-16 text-center text-slate-400 italic">No leave records.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-lg rounded-3xl p-8 animate-fadeIn">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold">{editingLeave ? 'Edit Leave Record' : 'Apply for Leave'}</h3>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <i className="fas fa-times"></i>
              </button>
            </div>
            <form onSubmit={handleSubmitRequest} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Employee Name</label>
                <input readOnly type="text" className="w-full px-4 py-3 bg-slate-100 border border-slate-100 rounded-xl font-bold text-slate-500 cursor-not-allowed" value={formData.username} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Start Date</label>
                  <input required type="date" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-medium" value={formData.start_date} onChange={e => setFormData({ ...formData, start_date: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">End Date</label>
                  <input required type="date" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-medium" value={formData.end_date} onChange={e => setFormData({ ...formData, end_date: e.target.value })} />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Leave Type</label>
                <select className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" value={formData.leave_type} onChange={e => setFormData({ ...formData, leave_type: e.target.value as LeaveType })}>
                  {LEAVE_TYPES.map(t => <option key={t} value={t}>{labelFor(t)}</option>)}
                </select>
              </div>
              {!editingLeave && (
                <div className="text-[10px] text-slate-500 font-bold">
                  {days > 0 ? <>Requesting <span className="text-primary-600">{days}</span> day(s) — <span className="text-emerald-600">{currentBalance.remaining}</span> {formData.leave_type.toLowerCase()} day(s) remaining.</> : 'Pick start & end dates.'}
                </div>
              )}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Reason / Details</label>
                <textarea required rows={3} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm" placeholder="Describe the reason for the time off..." value={formData.reason} onChange={e => setFormData({ ...formData, reason: e.target.value })} />
              </div>
              <div className="flex gap-4 pt-4">
                <button type="button" onClick={() => setIsModalOpen(false)} className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
                <button type="submit" disabled={submitting} className="flex-1 py-4 bg-primary-600 text-white rounded-2xl font-bold shadow-lg shadow-primary-100 transition disabled:opacity-50">
                  {submitting ? <i className="fas fa-spinner animate-spin"></i> : (editingLeave ? 'Update Record' : 'Submit Application')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {allocModalOpen && (
        <AllocateLeavesModal
          allUsers={allUsers}
          employees={employees}
          defaultDays={defaultDays}
          year={new Date().getFullYear()}
          leaveTypes={LEAVE_TYPES}
          labelFor={labelFor}
          onClose={() => setAllocModalOpen(false)}
          onSaved={() => { setAllocModalOpen(false); fetchBalances(); }}
        />
      )}
    </div>
  );
};

// --- Admin: allocate annual leave-day totals per employee per type ---
interface AllocateLeavesModalProps {
  allUsers: User[];
  employees: Employee[];
  defaultDays: number;
  year: number;
  leaveTypes: string[];
  labelFor: (v: string) => string;
  onClose: () => void;
  onSaved: () => void;
}

const AllocateLeavesModal: React.FC<AllocateLeavesModalProps> = ({
  allUsers, employees, defaultDays, year, leaveTypes, labelFor, onClose, onSaved
}) => {
  // Build a unified target list — account users first, then non-account employees.
  type Target = { kind: 'user' | 'employee'; id: string; label: string; sub: string };
  const targets = useMemo<Target[]>(() => {
    const accountedNames = new Set(allUsers.map(u => u.full_name).filter(Boolean));
    const fromUsers: Target[] = allUsers.map(u => ({
      kind: 'user', id: u.id, label: u.full_name, sub: u.department || '—'
    }));
    const fromEmps: Target[] = employees
      .filter(e => !accountedNames.has(e.name))
      .map(e => ({ kind: 'employee', id: e.id, label: e.name, sub: `${e.department || '—'} · no account` }));
    return [...fromUsers, ...fromEmps];
  }, [allUsers, employees]);

  const [targetIdx, setTargetIdx] = useState(0);
  const target = targets[targetIdx];
  const initialAllotments = () => Object.fromEntries(leaveTypes.map(t => [t, defaultDays]));
  const [allotments, setAllotments] = useState<Record<string, number>>(initialAllotments());
  const [busy, setBusy] = useState(false);

  // When the target changes, fetch their existing allotments.
  useEffect(() => {
    if (!target) return;
    let alive = true;
    (async () => {
      try {
        const data = await apiService.getLeaveBalances(target.id, year, target.kind);
        if (!alive) return;
        const next: Record<string, number> = initialAllotments();
        data.forEach(b => { next[b.leave_type] = b.total_days; });
        setAllotments(next);
      } catch (_) { /* keep defaults */ }
    })();
    return () => { alive = false; };
  }, [target?.id, target?.kind, year, defaultDays]);

  if (!target) {
    return (
      <Modal title="Allocate leave days" onClose={onClose}>
        <p className="text-sm text-slate-500">No employees or users on file yet.</p>
      </Modal>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    let failed = 0;
    for (const [leave_type, total_days] of Object.entries(allotments)) {
      try {
        await apiService.saveLeaveBalance({
          user_id: target.kind === 'user' ? target.id : null,
          employee_id: target.kind === 'employee' ? target.id : null,
          leave_type,
          year,
          total_days: Number(total_days) || 0,
          used_days: 0  // server preserves existing used_days via the ON DUPLICATE KEY UPDATE
        });
      } catch (_) { failed++; }
    }
    setBusy(false);
    if (failed === 0) {
      toast.success(`Saved allotments for ${target.label}`);
      onSaved();
    } else {
      toast.error(`Saved with ${failed} error(s)`);
    }
  };

  return (
    <Modal title={`Allocate leave days · ${year}`} onClose={onClose}>
      <form onSubmit={handleSave} className="space-y-5">
        <div className="space-y-1">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Employee</label>
          <select value={targetIdx} onChange={e => setTargetIdx(Number(e.target.value))} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl">
            {targets.map((t, i) => (
              <option key={`${t.kind}-${t.id}`} value={i}>
                {t.label} · {t.sub}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-4">
          {leaveTypes.map(t => (
            <div key={t} className="space-y-1">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">{labelFor(t)}</label>
              <input
                type="number" min={0}
                value={allotments[t] ?? defaultDays}
                onChange={e => setAllotments({ ...allotments, [t]: Number(e.target.value) })}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold"
              />
            </div>
          ))}
        </div>

        <p className="text-[10px] text-slate-400 font-bold">
          These are total allotments for {year}. Used days are tracked automatically
          when leave requests are approved and are not reset by this form.
        </p>

        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
          <button type="submit" disabled={busy} className="flex-1 py-3 bg-primary-600 text-white rounded-2xl font-bold disabled:opacity-50">
            {busy ? <i className="fas fa-spinner animate-spin"></i> : 'Save allotments'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default LeaveModule;

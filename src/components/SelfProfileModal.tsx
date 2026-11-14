
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { User } from '../types.ts';
import type { Session } from '../lib/permissions.ts';
import Modal from './Modal.tsx';

interface Props {
  user: User;
  onClose: () => void;
  onSaved: (s: Session) => void;
}

/**
 * Self-service profile editor. Only the fields a non-admin should be allowed
 * to change without hitting an admin (display name, email, contact info).
 * Role, department, manager links, shift, is_active, etc. stay admin-only.
 */
const SelfProfileModal: React.FC<Props> = ({ user, onClose, onSaved }) => {
  const [form, setForm] = useState({
    full_name: user.full_name || '',
    email: user.email || ''
  });
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.full_name.trim()) { toast.error('Display name is required'); return; }
    setBusy(true);
    try {
      // /me update is allowed for any authenticated user, but it only
      // mirrors a safe whitelist (full_name, email). Anything else has
      // to go through the admin-only /users path.
      const fresh = await apiService.updateMe(form);
      toast.success('Profile updated');
      onSaved(fresh);
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    } finally { setBusy(false); }
  };

  return (
    <Modal title="My profile" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Username</label>
          <input type="text" readOnly value={user.username} className="w-full px-4 py-3 bg-slate-100 border border-slate-100 rounded-xl font-mono text-slate-500 cursor-not-allowed" />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Display name</label>
          <input required value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Email</label>
          <input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" placeholder="you@company.com" />
        </div>
        <div className="grid grid-cols-2 gap-3 pt-2">
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Role</label>
            <input readOnly value={user.role} className="w-full px-4 py-3 bg-slate-100 border border-slate-100 rounded-xl font-bold text-slate-500 cursor-not-allowed" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Department</label>
            <input readOnly value={user.department || '—'} className="w-full px-4 py-3 bg-slate-100 border border-slate-100 rounded-xl text-slate-500 cursor-not-allowed" />
          </div>
        </div>
        <p className="text-[10px] text-slate-400 font-bold">
          <i className="fas fa-info-circle mr-1"></i>
          Role / department / manager links are managed by an administrator.
        </p>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
          <button type="submit" disabled={busy} className="flex-1 py-3 bg-primary-600 text-white rounded-2xl font-bold disabled:opacity-50">
            {busy ? <i className="fas fa-spinner animate-spin"></i> : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default SelfProfileModal;

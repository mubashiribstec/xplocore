
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import Modal from './Modal.tsx';

interface ChangePasswordModalProps {
  forced?: boolean;            // true when the user can't dismiss until they change
  onClose?: () => void;
  onChanged?: () => void;
}

const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({ forced = false, onClose, onChanged }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) { toast.error('New password must be at least 8 characters.'); return; }
    if (newPassword !== confirm) { toast.error('New password and confirmation do not match.'); return; }
    setBusy(true);
    try {
      await apiService.changePassword(currentPassword, newPassword);
      toast.success('Password updated');
      onChanged?.();
    } catch (err: any) {
      toast.error(err.message || 'Password change failed');
    } finally { setBusy(false); }
  };

  return (
    <Modal title={forced ? 'Set a new password to continue' : 'Change password'} onClose={onClose || (() => {})} closeLabel={forced ? 'Sign out' : undefined} dismissable={!forced}>
      <form onSubmit={handleSubmit} className="space-y-5">
        {forced && (
          <p className="text-xs text-amber-600 font-bold bg-amber-50 border border-amber-100 p-3 rounded-xl">
            This account is still using the default credentials. Choose a new password to continue.
          </p>
        )}
        <div className="space-y-1">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Current password</label>
          <input required type="password" value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">New password</label>
          <input required type="password" minLength={8} value={newPassword} onChange={e => setNewPassword(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Confirm new password</label>
          <input required type="password" minLength={8} value={confirm} onChange={e => setConfirm(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
        </div>
        <div className="flex gap-3 pt-2">
          {!forced && (
            <button type="button" onClick={onClose} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
          )}
          <button type="submit" disabled={busy} className="flex-1 py-3 bg-primary-600 text-white rounded-2xl font-bold disabled:opacity-50">
            {busy ? <i className="fas fa-spinner animate-spin"></i> : 'Update password'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default ChangePasswordModal;

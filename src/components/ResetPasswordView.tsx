
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';

interface Props {
  token: string;
  onDone: () => void;       // called after success → caller clears the token from URL
  softwareName: string;
}

const ResetPasswordView: React.FC<Props> = ({ token, onDone, softwareName }) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) { toast.error('Password must be at least 8 characters.'); return; }
    if (newPassword !== confirm) { toast.error('Passwords do not match.'); return; }
    setBusy(true);
    try {
      await apiService.resetPassword(token, newPassword);
      setDone(true);
    } catch (err: any) {
      toast.error(err.message || 'Reset failed');
    } finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl shadow-slate-200 overflow-hidden animate-fadeIn border border-slate-100">
        <div className={`bg-primary-600 p-10 text-white text-center`}>
          <div className="w-11 h-11 bg-white/20 rounded-2xl flex items-center justify-center mx-auto mb-4 backdrop-blur-md border border-white/20">
            <i className="fas fa-key text-3xl"></i>
          </div>
          <h2 className="text-2xl font-bold poppins">{softwareName}</h2>
          <p className={`text-primary-100 text-sm mt-1 opacity-80`}>Choose a new password</p>
        </div>
        <div className="p-8 space-y-6">
          {done ? (
            <div className="text-center space-y-4">
              <i className="fas fa-check-circle text-3xl text-emerald-700"></i>
              <p className="text-sm font-bold text-slate-700">Password updated. You can now sign in.</p>
              <button type="button" onClick={onDone} className={`w-full py-3 bg-primary-600 text-white rounded-xl font-bold text-sm`}>
                Continue to sign in
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <label className="block space-y-2">
                <span className="text-xs font-bold text-slate-500 ml-1">New password</span>
                <input required type="password" minLength={8} value={newPassword} onChange={e => setNewPassword(e.target.value)} className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl" />
              </label>
              <label className="block space-y-2">
                <span className="text-xs font-bold text-slate-500 ml-1">Confirm new password</span>
                <input required type="password" minLength={8} value={confirm} onChange={e => setConfirm(e.target.value)} className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl" />
              </label>
              <button type="submit" disabled={busy} className={`w-full py-3 bg-primary-600 text-white rounded-xl font-bold text-sm disabled:opacity-50`}>
                {busy ? <i className="fas fa-spinner animate-spin"></i> : 'Set new password'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default ResetPasswordView;

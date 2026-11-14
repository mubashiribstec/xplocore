
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';

interface Props {
  token: string;
  onDone: () => void;       // called after success → caller clears the token from URL
  softwareName: string;
  themeColor?: string;
}

const ResetPasswordView: React.FC<Props> = ({ token, onDone, softwareName, themeColor = 'indigo' }) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) { toast.error('Password must be at least 6 characters.'); return; }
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
      <div className="max-w-md w-full bg-white rounded-3xl shadow-xl shadow-slate-200 overflow-hidden animate-fadeIn border border-slate-100">
        <div className={`bg-${themeColor}-600 p-10 text-white text-center`}>
          <div className="w-16 h-16 bg-white/20 rounded-2xl flex items-center justify-center mx-auto mb-4 backdrop-blur-md border border-white/20">
            <i className="fas fa-key text-3xl"></i>
          </div>
          <h2 className="text-2xl font-bold poppins">{softwareName}</h2>
          <p className={`text-${themeColor}-100 text-sm mt-1 opacity-80`}>Choose a new password</p>
        </div>
        <div className="p-8 space-y-6">
          {done ? (
            <div className="text-center space-y-4">
              <i className="fas fa-check-circle text-3xl text-emerald-500"></i>
              <p className="text-sm font-bold text-slate-700">Password updated. You can now sign in.</p>
              <button onClick={onDone} className={`w-full py-3 bg-${themeColor}-600 text-white rounded-2xl font-bold`}>
                Continue to sign in
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">New password</label>
                <input required type="password" minLength={6} value={newPassword} onChange={e => setNewPassword(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
              </div>
              <div className="space-y-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">Confirm new password</label>
                <input required type="password" minLength={6} value={confirm} onChange={e => setConfirm(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
              </div>
              <button type="submit" disabled={busy} className={`w-full py-4 bg-${themeColor}-600 text-white rounded-2xl font-bold disabled:opacity-50`}>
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

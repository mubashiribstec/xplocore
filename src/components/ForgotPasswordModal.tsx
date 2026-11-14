
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import Modal from './Modal.tsx';

interface Props {
  onClose: () => void;
}

const ForgotPasswordModal: React.FC<Props> = ({ onClose }) => {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username && !email) {
      toast.error('Provide your username or email.');
      return;
    }
    setBusy(true);
    try {
      await apiService.forgotPassword(username, email);
      setDone(true);
    } catch (err: any) {
      toast.error(err.message || 'Request failed');
    } finally { setBusy(false); }
  };

  return (
    <Modal title="Reset your password" onClose={onClose}>
      {done ? (
        <div className="space-y-4 text-center">
          <i className="fas fa-paper-plane text-3xl text-emerald-500"></i>
          <p className="text-sm font-bold text-slate-700">
            If the account exists, we've sent a reset link to the associated email.
          </p>
          <p className="text-xs text-slate-500">
            Check your inbox. The link is valid for 1 hour. If you don't receive an email,
            ask an administrator to reset your password manually.
          </p>
          <button onClick={onClose} className="w-full py-3 bg-primary-600 text-white rounded-2xl font-bold">
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          <p className="text-xs text-slate-500">
            Enter your username <strong>or</strong> the email address on your account. A reset link will
            be sent if the account exists and SMTP is configured.
          </p>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Username</label>
            <input type="text" value={username} onChange={e => setUsername(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" placeholder="e.g. admin" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Email</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" placeholder="you@company.com" />
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={onClose} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
            <button type="submit" disabled={busy} className="flex-1 py-3 bg-primary-600 text-white rounded-2xl font-bold disabled:opacity-50">
              {busy ? <i className="fas fa-spinner animate-spin"></i> : 'Send reset link'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};

export default ForgotPasswordModal;

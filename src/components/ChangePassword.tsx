import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { Button, Notice } from './ui.tsx';
import { NewPassword, PasswordInput, passwordOk } from './Password.tsx';

/** Used on "My account" and when a new password is required before continuing. */
const ChangePassword: React.FC<{ onChanged: () => void; submitLabel?: string }> = ({ onChanged, submitLabel = 'Change password' }) => {
  const [old, setOld] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await apiService.changePassword(old, pw);
      toast.success('Password changed. Your other devices were signed out.');
      setOld(''); setPw(''); setAgain('');
      onChanged();
    } catch (err: any) { setError(err.message || 'That did not work'); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-5">
      {error && <Notice tone="danger">{error}</Notice>}
      <PasswordInput label="Current password" value={old} onChange={setOld} />
      <NewPassword value={pw} again={again} onChange={setPw} onAgain={setAgain} />
      <Button type="submit" busy={busy} icon="fa-key" disabled={!old || !passwordOk(pw) || pw !== again}>{submitLabel}</Button>
    </form>
  );
};
export default ChangePassword;

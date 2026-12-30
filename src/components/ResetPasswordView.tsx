import React, { useState } from 'react';
import { SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import { Button, Notice } from './ui.tsx';
import { Gate } from './Brand.tsx';
import { NewPassword, passwordOk } from './Password.tsx';

/** Opened from a password link. */
const ResetPasswordView: React.FC<{ token: string; onDone: () => void; settings: SystemSettings }> = ({ token, onDone, settings }) => {
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await apiService.resetPassword(token, pw); setDone(true); }
    catch (err: any) { setError(err.message || 'That did not work'); }
    finally { setBusy(false); }
  };
  return (
    <Gate settings={settings} title="Choose a new password">
      {error && <Notice tone="danger">{error}</Notice>}
      {done ? <><Notice tone="success">Your new password is saved.</Notice><Button className="w-full" onClick={onDone}>Go to sign-in</Button></> : (
        <form onSubmit={submit} className="space-y-5">
          <NewPassword value={pw} again={again} onChange={setPw} onAgain={setAgain} />
          <Button type="submit" className="w-full" busy={busy} disabled={!passwordOk(pw) || pw !== again}>Save password</Button>
        </form>
      )}
    </Gate>
  );
};
export default ResetPasswordView;

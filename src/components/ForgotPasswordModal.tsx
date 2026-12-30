import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import Modal from './Modal.tsx';
import { Button, Field, Notice, inputCls } from './ui.tsx';

const ForgotPasswordModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await (who.includes('@') ? apiService.forgotPassword('', who.trim()) : apiService.forgotPassword(who.trim(), '')); setDone(true); }
    catch (err: any) { toast.error(err.message || 'Request failed'); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="Reset your password" size="sm" onClose={onClose}>
      {done ? (
        <div className="space-y-5">
          <Notice tone="success">If the account exists and has an e-mail address, a link is on its way. It works for one hour.</Notice>
          <p className="text-sm text-slate-600">Nothing arrives? Ask your administrator: they can give you a link directly.</p>
          <Button onClick={onClose} className="w-full">Done</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <Field label="Username or e-mail"><input required autoFocus autoComplete="username" autoCapitalize="none" className={inputCls} value={who} onChange={e => setWho(e.target.value)} /></Field>
          <div className="flex justify-end gap-3"><Button tone="secondary" onClick={onClose}>Cancel</Button><Button type="submit" busy={busy} icon="fa-paper-plane">Send link</Button></div>
        </form>
      )}
    </Modal>
  );
};
export default ForgotPasswordModal;

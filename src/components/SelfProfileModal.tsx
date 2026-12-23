import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { User } from '../types.ts';
import type { Session } from '../lib/permissions.ts';
import Modal from './Modal.tsx';
import { Field, SubmitButton, inputCls } from './ui.tsx';

interface Props { user: User; roleLabel: string; onClose: () => void; onSaved: (s: Session) => void }

/** What people may change about themselves; everything else is done by HR. */
const SelfProfileModal: React.FC<Props> = ({ user, roleLabel, onClose, onSaved }) => {
  const [f, setF] = useState({ full_name: user.full_name || '', email: user.email || '', phone: '', address: '', emergency_contact: '' });
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    apiService.getMyContact().then(c => { setF(p => ({ ...p, phone: c.phone || '', address: c.address || '', emergency_contact: c.emergency_contact || '' })); setReady(true); })
      .catch(e => toast.error(e.message));
  }, []);
  const bind = (k: keyof typeof f) => ({ className: inputCls, value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { onSaved(await apiService.updateMe(f)); toast.success('Profile saved'); }
    catch (err: any) { toast.error(err.message || 'Could not save'); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="My profile" onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Name"><input required maxLength={100} autoComplete="name" {...bind('full_name')} /></Field>
          <Field label="E-mail"><input type="email" maxLength={100} autoComplete="email" {...bind('email')} /></Field>
          <Field label="Phone"><input type="tel" maxLength={50} autoComplete="tel" {...bind('phone')} /></Field>
          <Field label="Emergency contact" hint="Name and phone number"><input maxLength={255} {...bind('emergency_contact')} /></Field>
          <Field label="Home address" className="sm:col-span-2"><input maxLength={255} autoComplete="street-address" {...bind('address')} /></Field>
        </div>
        <p className="text-sm text-slate-500">Username {user.username} · {roleLabel}{user.department ? ` · ${user.department}` : ''}. Ask HR to change these.</p>
        <SubmitButton busy={busy} disabled={!ready}>Save</SubmitButton>
      </form>
    </Modal>
  );
};
export default SelfProfileModal;

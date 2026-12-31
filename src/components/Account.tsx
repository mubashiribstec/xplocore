import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { DeviceSession } from '../types.ts';
import { apiService } from '../api.ts';
import { Session, can } from '../lib/permissions.ts';
import { formatAgo, formatDate } from '../lib/dates.ts';
import { onlyChanges } from '../lib/changes.ts';
import { useUnsaved } from '../lib/unsaved.ts';
import { promptDialog } from './Confirm.tsx';
import { Avatar, Button, Card, Field, StatusBadge, inputCls } from './ui.tsx';
import { PasswordInput } from './Password.tsx';
import ChangePassword from './ChangePassword.tsx';
import { RecoveryCodes, TwoFactorSetup } from './TwoFactor.tsx';

/** "Chrome on Windows" from what the browser says about itself. */
const deviceName = (ua: string) => {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const system = /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'unknown device';
  return `${browser} on ${system}`;
};

const Details: React.FC<{ session: Session; onSaved: (s: Session) => void }> = ({ session, onSaved }) => {
  const { user } = session;
  const [saved, setSaved] = useState({ full_name: user.full_name || '', email: user.email || '', phone: '', address: '', emergency_contact: '' });
  const [f, setF] = useState(saved);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    apiService.getMyContact().then(c => {
      const more = { phone: c.phone || '', address: c.address || '', emergency_contact: c.emergency_contact || '' };
      setSaved(p => ({ ...p, ...more })); setF(p => ({ ...p, ...more })); setReady(true);
    }).catch(e => toast.error(e.message));
  }, []);
  const bind = (k: keyof typeof f) => ({ className: inputCls, value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }) });
  const changes = onlyChanges(saved, f), newMail = 'email' in changes;
  useUnsaved(Object.keys(changes).length > 0);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { onSaved(await apiService.updateMe({ ...changes, ...(newMail ? { current_password: password } : {}) })); setSaved(f); setPassword(''); toast.success('Saved'); }
    catch (err: any) { toast.error(err.message || 'Could not save'); }
    finally { setBusy(false); }
  };
  return (
    <Card title="My details" icon="fa-user">
      <form onSubmit={save} className="space-y-5">
        <div className="flex items-center gap-4">
          <Avatar name={user.full_name} size="lg" />
          <div className="min-w-0"><p className="font-bold text-slate-800 truncate">{user.full_name}</p><p className="text-sm text-slate-500 truncate">@{user.username} · {session.role.label}{user.department ? ` · ${user.department}` : ''}</p></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Name" hint={can('hr.users') ? undefined : 'Ask HR to correct your name'}><input required maxLength={100} disabled={!can('hr.users')} autoComplete="name" {...bind('full_name')} /></Field>
          <Field label="E-mail" hint="Password links are sent here"><input type="email" maxLength={100} autoComplete="email" {...bind('email')} /></Field>
          {newMail && <div className="sm:col-span-2"><PasswordInput label="Your password, to confirm the new e-mail address" value={password} onChange={setPassword} /></div>}
          <Field label="Phone"><input type="tel" maxLength={50} autoComplete="tel" {...bind('phone')} /></Field>
          <Field label="Emergency contact" hint="Name and phone number"><input maxLength={255} {...bind('emergency_contact')} /></Field>
          <Field label="Home address" className="sm:col-span-2"><input maxLength={255} autoComplete="street-address" {...bind('address')} /></Field>
        </div>
        <Button type="submit" icon="fa-save" busy={busy} disabled={!ready || !Object.keys(changes).length || (newMail && !password)}>Save</Button>
      </form>
    </Card>
  );
};

const Devices: React.FC = () => {
  const [list, setList] = useState<DeviceSession[]>([]);
  const load = useCallback(() => apiService.getMySessions().then(setList).catch(e => toast.error(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); await load(); } catch (e: any) { toast.error(e.message); } };
  return (
    <Card title="Signed-in devices" icon="fa-laptop" actions={list.length > 1 && <Button size="sm" tone="secondary" onClick={() => run(() => apiService.endOtherSessions(), 'All other devices were signed out')}>Sign out all others</Button>}>
      <ul className="divide-y divide-slate-100">
        {list.map(s => (
          <li key={s.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-800">{deviceName(s.user_agent)}{s.current && <span className="ml-2 text-xs font-semibold text-emerald-700">this device</span>}</p>
              <p className="text-xs text-slate-500">Last used {formatAgo(s.last_seen_at)} · signed in {formatDate(s.created_at)} · {s.ip}</p>
            </div>
            {!s.current && <Button size="sm" tone="secondary" onClick={() => run(() => apiService.endSession(s.id), 'Signed out')}>Sign out</Button>}
          </li>
        ))}
      </ul>
    </Card>
  );
};

const TwoStep: React.FC<{ session: Session; onChanged: () => void }> = ({ session, onChanged }) => {
  const [mode, setMode] = useState<'' | 'setup'>('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const ask = (title: string, confirmLabel: string) => promptDialog({ title, confirmLabel, input: { label: 'Your password', type: 'password' } });
  const off = async () => {
    const pw = await ask('Switch off two-step sign-in?', 'Switch off');
    if (!pw) return;
    try { await apiService.twoFactorDisable(pw); toast.success('Two-step sign-in is off'); onChanged(); } catch (e: any) { toast.error(e.message); }
  };
  const renew = async () => {
    const pw = await ask('Create new recovery codes?', 'Create');
    if (!pw) return;
    try { setCodes((await apiService.newRecoveryCodes(pw)).recovery_codes); } catch (e: any) { toast.error(e.message); }
  };
  return (
    <Card title={<>Two-step sign-in <StatusBadge status={session.two_factor ? 'ACTIVE' : 'OFF'} /></>} icon="fa-mobile-screen-button">
      {codes ? <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
        : mode === 'setup' ? <TwoFactorSetup onDone={() => { setMode(''); toast.success('Two-step sign-in is on'); onChanged(); }} onCancel={() => setMode('')} />
          : (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">{session.two_factor ? 'After your password you also enter a code from your phone.' : 'Even someone who knows your password cannot sign in without your phone.'}</p>
              <div className="flex flex-wrap gap-3">
                {session.two_factor ? <><Button tone="secondary" onClick={renew}>New recovery codes</Button><Button tone="secondary" onClick={off}>Switch off</Button></> : <Button icon="fa-shield-halved" onClick={() => setMode('setup')}>Set up</Button>}
              </div>
            </div>
          )}
    </Card>
  );
};

/** Everything about the signed-in person's own account. */
const Account: React.FC<{ session: Session; onSession: (s: Session) => void }> = ({ session, onSession }) => {
  const again = async () => { try { onSession(await apiService.getSession()); } catch { /* the page says so itself */ } };
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
      <div className="space-y-5"><Details session={session} onSaved={onSession} /><Devices /></div>
      <div className="space-y-5"><TwoStep session={session} onChanged={again} /><Card title="Password" icon="fa-key"><ChangePassword onChanged={again} /></Card></div>
    </div>
  );
};
export default Account;

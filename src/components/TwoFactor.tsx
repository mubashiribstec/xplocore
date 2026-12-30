import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { Button, Field, Notice, inputCls } from './ui.tsx';
import { PasswordInput } from './Password.tsx';
import { html, printDocument } from '../lib/html.ts';
import { companyName } from '../lib/settings.ts';

/** Ten one-time codes for the day the phone is lost. Shown once. */
export const RecoveryCodes: React.FC<{ codes: string[]; onDone: () => void }> = ({ codes, onDone }) => {
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-5">
      <Notice tone="warning"><b>Keep these recovery codes somewhere safe.</b> Each one lets you in once if you lose your phone. They are shown only now.</Notice>
      <ul className="grid grid-cols-2 gap-2 font-mono text-sm text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-4 select-all" aria-label="Recovery codes">{codes.map(c => <li key={c}>{c}</li>)}</ul>
      <div className="flex flex-wrap gap-3">
        <Button tone="secondary" icon="fa-copy" onClick={async () => { try { await navigator.clipboard.writeText(codes.join('\n')); toast.success('Copied'); setSaved(true); } catch { toast.error('Select the codes and copy them yourself'); } }}>Copy</Button>
        <Button tone="secondary" icon="fa-print" onClick={async () => { if (await printDocument({ title: 'Recovery codes', body: html`<h1>${companyName()}</h1><p>Recovery codes for two-step sign-in. Each works once.</p><pre style="font-size:18px;line-height:1.8">${codes.join('\n')}</pre>` })) setSaved(true); else toast.error('Allow pop-ups to print'); }}>Print</Button>
      </div>
      <label className="flex items-center gap-2.5 text-sm text-slate-700"><input type="checkbox" className="w-4 h-4 accent-primary-600" checked={saved} onChange={e => setSaved(e.target.checked)} /> I have saved them</label>
      <Button disabled={!saved} onClick={onDone}>Finish</Button>
    </div>
  );
};

/** Switching on two-step sign-in: password, scan, confirm, recovery codes. */
export const TwoFactorSetup: React.FC<{ onDone: () => void; onCancel?: () => void }> = ({ onDone, onCancel }) => {
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState<{ secret: string; picture: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await fn(); } catch (err: any) { setError(err.message || 'That did not work'); } finally { setBusy(false); }
  };
  const begin = run(async () => {
    const s = await apiService.twoFactorSetup(password);
    const { default: QRCode } = await import('qrcode');
    setSecret({ secret: s.secret, picture: await QRCode.toDataURL(s.uri, { width: 400, margin: 2 }) });
  });
  const confirm = run(async () => setCodes((await apiService.twoFactorEnable(code)).recovery_codes));

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;
  const cancel = onCancel && <Button tone="secondary" onClick={onCancel}>Cancel</Button>;
  if (!secret) return (
    <form onSubmit={begin} className="space-y-5">
      {error && <Notice tone="danger">{error}</Notice>}
      <p className="text-sm text-slate-600">You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 2FAS. After your password, you will also enter a code from this app.</p>
      <PasswordInput label="Your password" value={password} onChange={setPassword} />
      <div className="flex gap-3"><Button type="submit" busy={busy} disabled={!password}>Continue</Button>{cancel}</div>
    </form>
  );
  return (
    <form onSubmit={confirm} className="space-y-5">
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-col sm:flex-row gap-5 items-center sm:items-start">
        <img src={secret.picture} alt="Code to scan with the authenticator app" className="w-44 h-44 rounded-xl border border-slate-200 bg-[#fff]" />
        <ol className="list-decimal pl-5 space-y-2 text-sm text-slate-700">
          <li>Open the app and add an account.</li>
          <li>Scan this picture. Or type this key: <span className="font-mono break-all select-all">{secret.secret.replace(/(.{4})/g, '$1 ').trim()}</span></li>
          <li>Enter the 6-digit code the app shows.</li>
        </ol>
      </div>
      <Field label="Code from the app"><input required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={8} className={`${inputCls} text-lg tracking-widest max-w-48`} value={code} onChange={e => setCode(e.target.value)} /></Field>
      <div className="flex gap-3"><Button type="submit" busy={busy} disabled={code.replace(/\D/g, '').length < 6}>Switch on</Button>{cancel}</div>
    </form>
  );
};

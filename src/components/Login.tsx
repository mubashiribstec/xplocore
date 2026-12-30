import React, { useState } from 'react';
import { SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import type { Session } from '../lib/permissions.ts';
import { Button, Field, Notice, inputCls } from './ui.tsx';
import { BrandMark } from './Brand.tsx';
import { PasswordInput } from './Password.tsx';
import ForgotPasswordModal from './ForgotPasswordModal.tsx';

const Login: React.FC<{ onLogin: (session: Session) => void; settings: SystemSettings }> = ({ onLogin, settings }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [askCode, setAskCode] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(''); setBusy(true);
    try {
      const s = await apiService.login(username.trim(), password, { remember, ...(askCode ? { code: code.trim() } : {}) });
      if (s) onLogin(s); else setAskCode(true);
    } catch (err: any) { setError(err.message || 'Could not sign in'); setCode(''); }
    finally { setBusy(false); }
  };
  const back = () => { setAskCode(false); setCode(''); setError(''); setPassword(''); };

  return (
    <main className="min-h-dvh flex items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md lg:max-w-4xl bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden animate-fadeIn lg:grid lg:grid-cols-2">
        <div className="bg-linear-to-br from-primary-700 to-primary-800 text-white p-8 lg:p-12 flex flex-col justify-center items-center lg:items-start text-center lg:text-left">
          <BrandMark settings={settings} onDark className="w-16 h-16 text-3xl" />
          <h1 className="text-2xl lg:text-3xl font-bold poppins mt-5">{settings.software_name}</h1>
          {settings.software_description && <p className="text-white/90 text-sm lg:text-base mt-2">{settings.software_description}</p>}
        </div>
        <div className="p-6 sm:p-8 lg:p-12 space-y-5">
          <h2 className="text-xl font-bold text-slate-800">{askCode ? 'Enter the code from your phone' : 'Sign in'}</h2>
          {error && <Notice tone="danger">{error}</Notice>}
          <form onSubmit={submit} className="space-y-5">
            {askCode ? (
              <Field label="Code" hint="From your authenticator app. Lost your phone? Use one of your recovery codes.">
                <input name="code" required autoFocus autoComplete="one-time-code" inputMode="numeric" className={`${inputCls} text-lg tracking-widest`} value={code} onChange={e => setCode(e.target.value)} />
              </Field>
            ) : (
              <>
                <Field label="Username"><input name="username" required autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} className={inputCls} value={username} onChange={e => setUsername(e.target.value)} /></Field>
                <PasswordInput name="password" label="Password" value={password} onChange={setPassword} />
                {Number(settings.remember_days) > 0 && <label className="flex items-center gap-2.5 text-sm text-slate-700"><input type="checkbox" className="w-4 h-4 accent-primary-600" checked={remember} onChange={e => setRemember(e.target.checked)} /> Keep me signed in on this device</label>}
              </>
            )}
            <Button type="submit" busy={busy} className="w-full py-3">{askCode ? 'Continue' : 'Sign in'}</Button>
          </form>
          <p className="text-center">
            {askCode ? <button type="button" onClick={back} className="text-sm font-semibold text-primary-700 hover:underline p-2">Use another account</button>
              : <button type="button" onClick={() => setForgot(true)} className="text-sm font-semibold text-primary-700 hover:underline p-2">Forgot password?</button>}
          </p>
          {settings.login_message && <p className="text-sm text-slate-600 whitespace-pre-line border-t border-slate-200 pt-4">{settings.login_message}</p>}
        </div>
      </div>
      {forgot && <ForgotPasswordModal onClose={() => setForgot(false)} />}
    </main>
  );
};
export default Login;

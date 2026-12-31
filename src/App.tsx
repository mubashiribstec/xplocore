import React, { useCallback, useEffect, useState } from 'react';
import { Toaster, toast, useToasterStore } from 'react-hot-toast';
import { SystemSettings } from './types.ts';
import { apiService, onOtherTabSignIn, StartData } from './api.ts';
import { Session, setSession } from './lib/permissions.ts';
import { DEFAULT_SETTINGS, keepSettings } from './lib/settings.ts';
import { keepLists } from './lib/lists.ts';
import { companyLook } from './lib/look.ts';
import { ConfirmHost } from './components/Confirm.tsx';
import { Button, Notice } from './components/ui.tsx';
import { Gate } from './components/Brand.tsx';
import Login from './components/Login.tsx';
import ChangePassword from './components/ChangePassword.tsx';
import { TwoFactorSetup } from './components/TwoFactor.tsx';
import Activation from './components/Activation.tsx';
import ResetPasswordView from './components/ResetPasswordView.tsx';
import Workspace from './Workspace.tsx';

/** At most three messages at a time, so they never cover the page. */
const MAX_TOASTS = 3;
const ToastLimit: React.FC = () => {
  const { toasts } = useToasterStore();
  useEffect(() => { toasts.filter(t => t.visible).slice(MAX_TOASTS).forEach(t => toast.dismiss(t.id)); }, [toasts]);
  return null;
};
const Spinner = () => <div className="h-dvh flex items-center justify-center bg-page" role="status" aria-label="Loading"><div className="w-10 h-10 border-4 border-primary-600 border-t-transparent rounded-full animate-spin"></div></div>;

const resetToken = () => (window.location.pathname === '/reset' ? new URLSearchParams(window.location.search).get('token') : null);

/**
 * Decides what is on the screen: sign-in, something that must be done first
 * (new password, two-step sign-in, licence), or the software itself.
 */
const App: React.FC = () => {
  const [data, setData] = useState<StartData | null>(null);
  const [offline, setOffline] = useState('');
  const [reset, setReset] = useState(resetToken);

  const take = useCallback((d: StartData) => {
    setSession(d.session);
    keepSettings(d.settings);
    companyLook(d.settings.default_theme);
    keepLists(d.lookups, d.custom_fields);
    setData(d);
  }, []);
  const start = useCallback(async () => {
    try { take(await apiService.start()); setOffline(''); }
    catch (e: any) { setOffline(e.message || 'The server did not answer'); }
  }, [take]);
  const setSettings = useCallback((s: SystemSettings) => { setData(d => { const settings = { ...d!.settings, ...s }; keepSettings(settings); return { ...d!, settings }; }); if (s.default_theme) companyLook(s.default_theme); }, []);
  const logo = data?.settings.company_logo;
  useEffect(() => { document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href = logo ? apiService.logoUrl(logo) : '/icon.svg'; }, [logo]);
  const changeSession = useCallback((s: Session) => { setSession(s); setData(d => ({ ...d!, session: s })); }, []);
  const signOut = useCallback(async () => {
    await apiService.logout();
    window.history.replaceState({}, '', '/');
    await start();
  }, [start]);

  useEffect(() => { start(); }, [start]);
  useEffect(() => {
    const ended = () => { toast.error('You were signed out. Please sign in again.', { id: 'signed-out' }); start(); };
    const changed = () => { start(); };
    window.addEventListener('xplocore:session-expired', ended);
    window.addEventListener('xplocore:session-changed', changed);
    onOtherTabSignIn(() => window.location.reload());
    return () => { window.removeEventListener('xplocore:session-expired', ended); window.removeEventListener('xplocore:session-changed', changed); };
  }, [start]);

  const settings = data?.settings || DEFAULT_SETTINGS;
  useEffect(() => { document.documentElement.dataset.theme = settings.primary_color || 'indigo'; }, [settings.primary_color]);

  const session = data?.session || null;
  const signOutLink = <p className="text-center"><button type="button" onClick={signOut} className="text-sm font-semibold text-slate-600 hover:underline p-2">Sign out</button></p>;

  const screen = () => {
    if (reset) return <ResetPasswordView token={reset} settings={settings} onDone={() => { window.history.replaceState({}, '', '/'); setReset(null); }} />;
    if (!data) return offline
      ? <Gate settings={settings} title="The server does not answer"><Notice tone="danger">{offline}</Notice><Button icon="fa-rotate" onClick={start}>Try again</Button></Gate>
      : <Spinner />;
    if (!session) return <Login settings={settings} onLogin={start} />;
    if (session.must_change_password) return (
      <Gate settings={settings} title="Choose a new password" intro={session.password_expired ? 'Your password has expired.' : 'The one you have now was given to you by someone else.'}>
        <ChangePassword submitLabel="Save and continue" onChanged={start} />{signOutLink}
      </Gate>
    );
    if (session.must_set_up_two_factor) return (
      <Gate settings={settings} wide title="Set up two-step sign-in" intro="Your company requires a second step when you sign in."><TwoFactorSetup onDone={start} />{signOutLink}</Gate>
    );
    if (!settings.license_valid) return (
      <Gate settings={settings} wide title="Software activation" intro={settings.license_reason && settings.license_reason !== 'Unlicensed' ? `There is a problem with the licence: ${settings.license_reason}.` : 'This installation is not activated yet.'}>
        <Activation settings={settings} onActivated={() => start()} />{signOutLink}
      </Gate>
    );
    // A different account starts with a clean page: nothing of the previous one stays in memory.
    return <Workspace key={session.user.id} session={session} settings={settings} onSettings={setSettings} onSession={changeSession} onSignOut={signOut} />;
  };

  return (
    <>
      {screen()}
      <Toaster position="bottom-right" toastOptions={{ duration: 3500, removeDelay: 200, className: 'app-toast', style: { background: 'var(--surface)', color: 'var(--color-slate-800)', border: '1px solid var(--color-slate-200)' } }} /><ToastLimit /><ConfirmHost />
    </>
  );
};

export default App;

import React, { useState } from 'react';
import { apiService } from '../api.ts';
import type { Session } from '../lib/permissions.ts';
import { Button, Field, inputCls } from './ui.tsx';
import ForgotPasswordModal from './ForgotPasswordModal.tsx';

interface LoginProps {
  onLogin: (session: Session) => void;
  softwareName: string;
  logoIcon?: string;
  description?: string;
}

const Login: React.FC<LoginProps> = ({ onLogin, softwareName, logoIcon = 'fa-warehouse', description }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      onLogin(await apiService.login(username.trim(), password));
    } catch (err: any) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-lg overflow-hidden animate-fadeIn border border-slate-200">
        <div className="bg-primary-700 px-8 py-8 text-white text-center">
          <span className="w-14 h-14 bg-white/15 rounded-2xl flex items-center justify-center mx-auto mb-4"><i className={`fas ${logoIcon} text-2xl`} aria-hidden="true"></i></span>
          <h1 className="text-2xl font-bold poppins">{softwareName}</h1>
          {description && <p className="text-white/90 text-sm mt-1">{description}</p>}
        </div>
        <div className="p-6 sm:p-8 space-y-5">
          {error && <p role="alert" className="p-3 rounded-xl text-sm border bg-rose-50 border-rose-200 text-rose-700">{error}</p>}
          <form onSubmit={handleSubmit} className="space-y-5">
            <Field label="Username"><input name="username" required autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} className={inputCls} value={username} onChange={e => setUsername(e.target.value)} /></Field>
            <div className="relative">
              <Field label="Password"><input name="password" type={showPassword ? 'text' : 'password'} required autoComplete="current-password" className={`${inputCls} pr-12`} value={password} onChange={e => setPassword(e.target.value)} /></Field>
              <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(v => !v)} className="absolute right-1 bottom-0.5 w-10 h-10 text-slate-500 hover:text-slate-800"><i className={`fas ${showPassword ? 'fa-eye-slash' : 'fa-eye'}`} aria-hidden="true"></i></button>
            </div>
            <Button type="submit" busy={loading} className="w-full py-3">Sign in</Button>
          </form>
          <p className="text-center"><button type="button" onClick={() => setShowForgot(true)} className="text-sm font-semibold text-primary-700 hover:underline p-2">Forgot password?</button></p>
        </div>
      </div>
      {showForgot && <ForgotPasswordModal onClose={() => setShowForgot(false)} />}
    </main>
  );
};

export default Login;

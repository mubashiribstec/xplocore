import React, { useState } from 'react';
import { settingsNow } from '../lib/settings.ts';
import { getSession } from '../lib/permissions.ts';
import { Field, inputCls } from './ui.tsx';

/** Password field that can be shown. */
export const PasswordInput: React.FC<{ label: string; value: string; onChange: (v: string) => void; hint?: React.ReactNode; autoComplete?: string; required?: boolean; disabled?: boolean; autoFocus?: boolean; name?: string; /** Offer to make one up. */ suggest?: boolean }> = ({ label, value, onChange, hint, autoComplete = 'current-password', required = true, disabled, autoFocus, name, suggest }) => {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Field label={label} hint={hint}><input name={name} type={shown ? 'text' : 'password'} required={required} disabled={disabled} autoFocus={autoFocus} autoComplete={autoComplete} className={`${inputCls} pr-12`} value={value} onChange={e => onChange(e.target.value)} /></Field>
      <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={() => setShown(v => !v)} className="absolute right-1 top-[1.65rem] w-10 h-10 text-slate-500 hover:text-slate-800"><i className={`fas ${shown ? 'fa-eye-slash' : 'fa-eye'}`} aria-hidden="true"></i></button>
      {suggest && !disabled && <button type="button" onClick={() => { onChange(makePassword()); setShown(true); }} className="text-xs font-semibold text-primary-700 hover:underline mt-1.5">Suggest one</button>}
    </div>
  );
};

/** Easy to read out and to type, and it meets the strictest rule. */
const makePassword = () => {
  const pick = (from: string, n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), x => from[x % from.length]).join('');
  const word = () => pick('BCDFGHJKLMNPRSTVWZ', 1) + pick('aeiou', 1) + pick('bcdfghjkmnprstvwz', 1) + pick('aeiou', 1);
  let p = `${word()}-${word()}-${pick('23456789', 3)}`;
  while (p.length < (Number(settingsNow().password_min_length) || 8)) p += pick('abcdefghjkmnpqrstuvwxyz23456789', 1);
  return p;
};

/** The rules from Settings → Security, with a tick as each is met. The server checks them again. */
const rules = (): [string, (s: string) => boolean][] => {
  const s = settingsNow(), min = Math.max(8, Number(s.password_min_length) || 8);
  const list: [string, (v: string) => boolean][] = [[`At least ${min} characters`, v => v.length >= min]];
  if (s.password_rule === 'STRONG') list.push(['A capital and a small letter', v => /\p{Lu}/u.test(v) && /\p{Ll}/u.test(v)], ['A number', v => /\d/.test(v)], ['A symbol such as ! or #', v => /[^\p{L}\d]/u.test(v)]);
  else if (s.password_rule !== 'ANY') list.push(['A letter and a number', v => /\p{L}/u.test(v) && /\d/.test(v)]);
  const name = getSession()?.user.username.toLowerCase() || '';
  if (name.length > 3) list.push(['Without your username', v => !!v && !v.toLowerCase().includes(name)]);
  return list;
};
export const passwordOk = (v: string) => rules().every(([, ok]) => ok(v));
export const PasswordRules: React.FC<{ value: string }> = ({ value }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Password rules">
    {rules().map(([text, ok]) => { const met = ok(value); return <li key={text} className={met ? 'text-emerald-700 font-semibold' : 'text-slate-500'}><i className={`fas ${met ? 'fa-check' : 'fa-circle text-[6px] align-middle'} mr-1.5`} aria-hidden="true"></i>{text}{met && <span className="sr-only"> (done)</span>}</li>; })}
  </ul>
);

/** New password twice, with the rules. */
export const NewPassword: React.FC<{ value: string; again: string; onChange: (v: string) => void; onAgain: (v: string) => void }> = ({ value, again, onChange, onAgain }) => (
  <>
    <PasswordInput label="New password" autoComplete="new-password" value={value} onChange={onChange} />
    <PasswordRules value={value} />
    <PasswordInput label="New password again" autoComplete="new-password" value={again} onChange={onAgain} hint={again && again !== value ? <span className="text-rose-700 font-semibold">The two passwords are not the same yet</span> : undefined} />
  </>
);

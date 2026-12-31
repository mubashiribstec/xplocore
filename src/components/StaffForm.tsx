import React, { useEffect, useState } from 'react';
import { Department, Employee, Shift, User } from '../types.ts';
import { apiService } from '../api.ts';
import { formatClock, monthKey, todayYmd, toYmd } from '../lib/dates.ts';
import { customFieldsOf, customFormFields, optionsOf } from '../lib/lists.ts';
import { can, feature, getSession, isAdmin } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { FormField } from './FieldControl.tsx';
import { Field, MonthPicker, Notice, SubmitButton, inputCls, labelCls } from './ui.tsx';

const TEXT = ['name', 'email', 'department', 'role', 'phone', 'team_lead_id', 'manager_id', 'shift_id', 'leaving_reason', 'national_id', 'address', 'emergency_contact', 'bank_account'] as const;
const DATES = ['joining_date', 'leaving_date', 'last_increment_date', 'date_of_birth'] as const;
const PRIVATE = ['national_id', 'date_of_birth', 'bank_account', 'emergency_contact', 'address'] as const;

/** Staff record. Only fields the person may see are shown and sent. */
const StaffForm: React.FC<{ initialData?: Employee; departments: Department[]; allUsers: User[]; onSubmit: (data: any) => void; busy?: boolean }> = ({ initialData, departments, allUsers, onSubmit, busy }) => {
  const old: any = initialData || {}, editing = !!old.id, me = getSession()?.user;
  const own = !isAdmin() && editing && (old.user_id === me?.id || old.id === me?.employee_id);
  const seePay = can('hr.salaries.edit') && feature('payroll') && !own, seePrivate = can('hr.private');
  const [f, setF] = useState<any>(() => ({
    ...Object.fromEntries(TEXT.map(k => [k, old[k] || ''])), ...Object.fromEntries(DATES.map(k => [k, toYmd(old[k])])),
    ...(editing ? {} : { joining_date: todayYmd() }), is_active: old.is_active !== false, base_salary: old.base_salary ? String(old.base_salary) : '', probation_months: String(old.probation_months ?? settingsNow().default_probation_months ?? 3)
  }));
  const [from, setFrom] = useState(monthKey()), [why, setWhy] = useState('');
  const [custom, setCustom] = useState<Record<string, any>>(() => ({ ...(old.custom || {}) }));
  const [shifts, setShifts] = useState<Shift[]>([]);
  useEffect(() => { apiService.getShifts().then(setShifts).catch(() => {}); }, []);
  const people = allUsers.filter(u => u.is_active !== false && u.id !== old.user_id).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const bind = (k: string) => ({ className: inputCls, value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set(k, e.target.value) });
  const newPay = editing && Number(f.base_salary || 0) !== Number(old.base_salary || 0);
  const hidden = new Set(customFieldsOf('employees').filter(x => x.private && !seePrivate).map(x => x.id)), fields = customFormFields('employees').filter(x => !hidden.has(x.key));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const out: any = { is_active: f.is_active };
    for (const k of [...TEXT, ...DATES]) if ((seePrivate || !(PRIVATE as readonly string[]).includes(k)) && (seePay || k !== 'last_increment_date') && (editing || !['leaving_date', 'leaving_reason'].includes(k))) out[k] = String(f[k]).trim() || null;
    if (seePay) Object.assign(out, { base_salary: Number(f.base_salary) || 0, probation_months: parseInt(f.probation_months, 10) || 0 }, newPay ? { salary_from: from, salary_reason: why.trim() || null } : {});
    // Only the own fields that were changed; the others stay as they are.
    const changed = Object.fromEntries(fields.filter(x => String(custom[x.key] ?? '') !== String(old.custom?.[x.key] ?? '')).map(x => [x.key, custom[x.key] ?? null]));
    if (Object.keys(changed).length || !editing) out.custom = changed;
    onSubmit(out);
  };
  const box = 'p-4 sm:p-5 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 gap-5';
  const person = (k: string, label: string) => <Field label={label}><select {...bind(k)}><option value="">None</option>{f[k] && !people.some(p => p.id === f[k]) && <option value={f[k]}>{allUsers.find(u => u.id === f[k])?.full_name || 'No longer here'}</option>}{people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>;
  return (
    <form onSubmit={submit} className="space-y-6">
      {!editing && <Notice>This adds somebody <b>without a login</b>, for example an office assistant. For somebody who signs in, create an account under Accounts instead; the staff record is then made as well.</Notice>}
      {old.user_id && <Notice>This person has a login. Name, department and reporting line are kept in step with the account.</Notice>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <Field label="Full name"><input required maxLength={100} {...bind('name')} /></Field>
        <Field label="Job title"><input maxLength={100} list="staff-job-titles" {...bind('role')} /></Field>
        <datalist id="staff-job-titles">{optionsOf('JOB_TITLE').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</datalist>
        <Field label="Department"><select {...bind('department')}><option value="">None</option>{f.department && !departments.some(d => d.name === f.department) && <option value={f.department}>{f.department}</option>}{departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}</select></Field>
        <Field label="Joined on"><input type="date" {...bind('joining_date')} /></Field>
        <Field label="Phone"><input type="tel" maxLength={50} {...bind('phone')} /></Field>
        <Field label="E-mail"><input type="email" maxLength={100} {...bind('email')} /></Field>
        {person('team_lead_id', 'Team lead')}
        {person('manager_id', 'Manager')}
        <Field label="Shift" hint="Working days and hours"><select {...bind('shift_id')}><option value="">Company working time</option>{shifts.map(s => <option key={s.id} value={s.id}>{s.label} ({formatClock(s.start_time)} to {formatClock(s.end_time)})</option>)}</select></Field>
        {fields.map(x => <FormField key={x.key} def={x} value={custom[x.key]} onChange={v => setCustom({ ...custom, [x.key]: v })} />)}
      </div>
      {seePay && (
        <fieldset className={box}>
          <legend className="px-2 text-sm font-semibold text-slate-700">Pay</legend>
          <Field label="Monthly salary" hint={editing ? undefined : 'Can also be set later under Payroll'}><input type="number" min={0} step="0.01" {...bind('base_salary')} /></Field>
          {newPay && <div className="space-y-1.5"><span className={labelCls}>Valid from</span><MonthPicker label="Valid from" value={from} ahead={2} onChange={setFrom} /></div>}
          {newPay && Number(old.base_salary) > 0 && <Field label="Reason for the change" className="sm:col-span-2"><input maxLength={255} className={inputCls} value={why} onChange={e => setWhy(e.target.value)} /></Field>}
          <Field label="Probation in months"><input type="number" min={0} max={120} {...bind('probation_months')} /></Field>
          {editing && <Field label="Last yearly raise" hint="The next one is due 12 months later"><input type="date" {...bind('last_increment_date')} /></Field>}
        </fieldset>
      )}
      {seePrivate && (
        <fieldset className={box}>
          <legend className="px-2 text-sm font-semibold text-slate-700">Private details</legend>
          <Field label="National ID"><input maxLength={50} {...bind('national_id')} /></Field>
          <Field label="Date of birth"><input type="date" max={todayYmd()} {...bind('date_of_birth')} /></Field>
          <Field label="Bank account" hint="For the bank list of the payroll"><input maxLength={100} {...bind('bank_account')} /></Field>
          <Field label="Emergency contact" hint="Name and phone number"><input maxLength={255} {...bind('emergency_contact')} /></Field>
          <Field label="Home address" className="sm:col-span-2"><input maxLength={255} {...bind('address')} /></Field>
        </fieldset>
      )}
      {editing && (
        <fieldset className={box}>
          <legend className="px-2 text-sm font-semibold text-slate-700">Leaving</legend>
          <Field label="Last working day" hint="The last salary covers the days up to this date. The login stops working after it."><input type="date" min={f.joining_date || undefined} {...bind('leaving_date')} /></Field>
          <Field label="Reason"><select {...bind('leaving_reason')}><option value="">Not given</option>{optionsOf('LEAVING_REASON', f.leaving_reason).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Status"><select className={inputCls} value={f.is_active ? '1' : '0'} onChange={e => set('is_active', e.target.value === '1')}><option value="1">Works here</option><option value="0">Has left, not on the payroll</option></select></Field>
        </fieldset>
      )}
      <SubmitButton busy={busy} icon="fa-check">{editing ? 'Save' : 'Add staff member'}</SubmitButton>
    </form>
  );
};
export default StaffForm;

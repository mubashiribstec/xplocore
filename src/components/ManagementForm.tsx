import React, { useEffect, useState } from 'react';
import { User, Department, Shift } from '../types.ts';
import { apiService } from '../api.ts';
import { todayYmd, toYmd } from '../lib/dates.ts';
import { can } from '../lib/permissions.ts';
import { Field, SubmitButton, inputCls } from './ui.tsx';

interface ManagementFormProps {
  type: 'Employee' | 'Department';
  onSubmit: (data: any) => void;
  initialData?: any;
  departments: Department[];
  /** Account directory: used to pick a team lead / manager / department manager. */
  allUsers: User[];
  busy?: boolean;
}

/** Staff-record and department forms. Only the fields shown are sent, so nothing else on the record changes. */
const ManagementForm: React.FC<ManagementFormProps> = ({ type, onSubmit, initialData, departments, allUsers, busy }) => {
  const editing = !!initialData?.id;
  const seeSalary = can('hr.salaries.edit');
  const people = allUsers.filter(u => u.is_active !== false);

  const [emp, setEmp] = useState({
    name: initialData?.name || '', email: initialData?.email || '', department: initialData?.department || '',
    role: initialData?.role || '', joining_date: toYmd(initialData?.joining_date) || (editing ? '' : todayYmd()),
    is_active: initialData?.is_active !== false, team_lead_id: initialData?.team_lead_id || '', manager_id: initialData?.manager_id || '',
    phone: initialData?.phone || '', national_id: initialData?.national_id || '', address: initialData?.address || '',
    emergency_contact: initialData?.emergency_contact || '', bank_account: initialData?.bank_account || '', last_increment_date: toYmd(initialData?.last_increment_date),
    shift_id: initialData?.shift_id || '', leaving_date: toYmd(initialData?.leaving_date), leaving_reason: initialData?.leaving_reason || '',
    base_salary: String(initialData?.base_salary ?? ''), probation_months: String(initialData?.probation_months ?? 3)
  });
  const [shifts, setShifts] = useState<Shift[]>([]);
  useEffect(() => { if (type === 'Employee') apiService.getShifts().then(setShifts).catch(() => {}); }, [type]);
  const [dept, setDept] = useState({
    name: initialData?.name || '', manager: initialData?.manager || '', head: initialData?.head || '',
    budget_allocated: String(initialData?.budget_allocated ?? '')
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (type === 'Department') {
      onSubmit({ name: dept.name.trim(), manager: dept.manager, head: dept.head.trim(), budget_allocated: dept.budget_allocated === '' ? null : Number(dept.budget_allocated) });
      return;
    }
    const payload: any = {
      name: emp.name.trim(), email: emp.email.trim() || null, department: emp.department, role: emp.role.trim(),
      joining_date: emp.joining_date || null, is_active: emp.is_active,
      team_lead_id: emp.team_lead_id || null, manager_id: emp.manager_id || null, shift_id: emp.shift_id || null
    };
    for (const k of ['phone', 'national_id', 'address', 'emergency_contact', 'bank_account'] as const) payload[k] = emp[k].trim() || null;
    if (editing) Object.assign(payload, { leaving_date: emp.leaving_date || null, leaving_reason: emp.leaving_reason.trim() || null });
    if (seeSalary) {
      payload.base_salary = Number(emp.base_salary) || 0;
      payload.probation_months = parseInt(emp.probation_months, 10) || 0;
      payload.last_increment_date = emp.last_increment_date || null;
    }
    onSubmit(payload);
  };

  if (type === 'Department') {
    return (
      <form onSubmit={handleSubmit} className="space-y-5">
        <Field label="Department name" hint={editing ? 'Renaming updates staff, accounts and assets that belong to it' : undefined}>
          <input required maxLength={255} className={inputCls} value={dept.name} onChange={e => setDept({ ...dept, name: e.target.value })} placeholder="e.g. Information Technology" />
        </Field>
        <Field label="Department manager">
          <select className={inputCls} value={dept.manager} onChange={e => setDept({ ...dept, manager: e.target.value })}>
            <option value="">— None —</option>
            {dept.manager && !people.some(p => p.full_name === dept.manager) && <option value={dept.manager}>{dept.manager}</option>}
            {people.map(m => <option key={m.id} value={m.full_name}>{m.full_name}{m.designation ? ` · ${m.designation}` : ''}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label="Secondary contact"><input maxLength={100} className={inputCls} value={dept.head} onChange={e => setDept({ ...dept, head: e.target.value })} /></Field>
          <Field label="Yearly budget (optional)"><input type="number" min={0} step="0.01" className={inputCls} value={dept.budget_allocated} onChange={e => setDept({ ...dept, budget_allocated: e.target.value })} /></Field>
        </div>
        <SubmitButton busy={busy}>{editing ? 'Save department' : 'Add department'}</SubmitButton>
      </form>
    );
  }

  const deptOptions = departments.some(d => d.name === emp.department) || !emp.department ? departments : [{ id: '_cur', name: emp.department } as Department, ...departments];
  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {!editing && (
        <p className="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-xl p-3">
          This adds a staff member <b>without a login</b> (for people who do not use the system). To give someone a login, create them under Accounts instead — that also creates their staff record.
        </p>
      )}
      {initialData?.user_id && (
        <p className="text-xs text-primary-700 bg-primary-50 border border-primary-100 rounded-xl p-3">This person has a login; name, department and reporting line are kept in step with their account.</p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Field label="Full name"><input required maxLength={100} className={inputCls} value={emp.name} onChange={e => setEmp({ ...emp, name: e.target.value })} /></Field>
        <Field label="Email"><input type="email" maxLength={100} className={inputCls} value={emp.email} onChange={e => setEmp({ ...emp, email: e.target.value })} /></Field>
        <Field label="Department">
          <select className={inputCls} value={emp.department} onChange={e => setEmp({ ...emp, department: e.target.value })}>
            <option value="">— None —</option>
            {deptOptions.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Job title"><input maxLength={100} className={inputCls} value={emp.role} onChange={e => setEmp({ ...emp, role: e.target.value })} placeholder="e.g. Office Assistant" /></Field>
        <Field label="Joining date"><input type="date" className={inputCls} value={emp.joining_date} onChange={e => setEmp({ ...emp, joining_date: e.target.value })} /></Field>
        <Field label="Status">
          <select className={inputCls} value={emp.is_active ? '1' : '0'} onChange={e => setEmp({ ...emp, is_active: e.target.value === '1' })}>
            <option value="1">Active</option><option value="0">Inactive (not on payroll)</option>
          </select>
        </Field>
        <Field label="Team lead">
          <select className={inputCls} value={emp.team_lead_id} onChange={e => setEmp({ ...emp, team_lead_id: e.target.value })}>
            <option value="">— None —</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
        <Field label="Manager">
          <select className={inputCls} value={emp.manager_id} onChange={e => setEmp({ ...emp, manager_id: e.target.value })}>
            <option value="">— None —</option>
            {people.map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
        <Field label="Shift">
          <select className={inputCls} value={emp.shift_id} onChange={e => setEmp({ ...emp, shift_id: e.target.value })}>
            <option value="">Default working hours</option>
            {shifts.map(s => <option key={s.id} value={s.id}>{s.label} ({s.start_time}–{s.end_time})</option>)}
          </select>
        </Field>
        {seeSalary && (
          <>
            <Field label="Base salary (monthly)"><input type="number" min={0} step="0.01" className={inputCls} value={emp.base_salary} onChange={e => setEmp({ ...emp, base_salary: e.target.value })} placeholder="0 = not set" /></Field>
            <Field label="Probation (months)"><input type="number" min={0} max={120} className={inputCls} value={emp.probation_months} onChange={e => setEmp({ ...emp, probation_months: e.target.value })} /></Field>
            <Field label="Last increment" hint="The next yearly increment is due 12 months later"><input type="date" className={inputCls} value={emp.last_increment_date} onChange={e => setEmp({ ...emp, last_increment_date: e.target.value })} /></Field>
          </>
        )}
      </div>
      <fieldset className="p-4 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 gap-5">
        <legend className="px-2 text-sm font-semibold text-slate-700">Contact and personal details</legend>
        <Field label="Phone"><input type="tel" maxLength={50} className={inputCls} value={emp.phone} onChange={e => setEmp({ ...emp, phone: e.target.value })} /></Field>
        <Field label="Emergency contact" hint="Name and phone number"><input maxLength={255} className={inputCls} value={emp.emergency_contact} onChange={e => setEmp({ ...emp, emergency_contact: e.target.value })} /></Field>
        <Field label="National ID"><input maxLength={50} className={inputCls} value={emp.national_id} onChange={e => setEmp({ ...emp, national_id: e.target.value })} /></Field>
        <Field label="Bank account" hint="Shown in the payroll report"><input maxLength={100} className={inputCls} value={emp.bank_account} onChange={e => setEmp({ ...emp, bank_account: e.target.value })} /></Field>
        <Field label="Home address" className="sm:col-span-2"><input maxLength={255} className={inputCls} value={emp.address} onChange={e => setEmp({ ...emp, address: e.target.value })} /></Field>
      </fieldset>
      {editing && (
        <fieldset className="p-4 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 gap-5">
          <legend className="px-2 text-sm font-semibold text-slate-700">Leaving</legend>
          <Field label="Last working day" hint="The last salary covers the days up to this date. The login stops working after it."><input type="date" min={emp.joining_date || undefined} className={inputCls} value={emp.leaving_date} onChange={e => setEmp({ ...emp, leaving_date: e.target.value })} /></Field>
          <Field label="Reason (optional)"><input maxLength={255} className={inputCls} value={emp.leaving_reason} onChange={e => setEmp({ ...emp, leaving_reason: e.target.value })} /></Field>
        </fieldset>
      )}
      <SubmitButton busy={busy}>{editing ? 'Save staff record' : 'Add staff member'}</SubmitButton>
    </form>
  );
};

export default ManagementForm;

import React, { useState } from 'react';
import { Department, User } from '../types.ts';
import { can } from '../lib/permissions.ts';
import { Field, SubmitButton, inputCls } from './ui.tsx';

const DepartmentForm: React.FC<{ initialData?: Department; allUsers: User[]; onSubmit: (data: any) => void; busy?: boolean }> = ({ initialData: old, allUsers, onSubmit, busy }) => {
  const [f, setF] = useState({ name: old?.name || '', manager: old?.manager || '', head: old?.head || '', budget: old?.budget_allocated ? String(old.budget_allocated) : '' });
  const people = allUsers.filter(u => u.is_active !== false).sort((a, b) => a.full_name.localeCompare(b.full_name)), money = !old || old.budget_allocated !== undefined || can('inv.budget');
  return (
    <form onSubmit={e => { e.preventDefault(); onSubmit({ name: f.name.trim(), manager: f.manager || null, head: f.head.trim() || null, ...(money ? { budget_allocated: f.budget === '' ? null : Number(f.budget) } : {}) }); }} className="space-y-5">
      <Field label="Department name" hint={old ? 'A new name is also used for the staff, accounts and assets that belong to it' : undefined}><input required maxLength={255} className={inputCls} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <Field label="Manager">
          <select className={inputCls} value={f.manager} onChange={e => setF({ ...f, manager: e.target.value })}>
            <option value="">None</option>{f.manager && !people.some(p => p.full_name === f.manager) && <option value={f.manager}>{f.manager}</option>}
            {people.map(p => <option key={p.id} value={p.full_name}>{p.full_name}{p.designation ? `, ${p.designation}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Second contact"><input maxLength={100} className={inputCls} value={f.head} onChange={e => setF({ ...f, head: e.target.value })} /></Field>
        {money && <Field label="Yearly budget"><input type="number" min={0} step="0.01" className={inputCls} value={f.budget} onChange={e => setF({ ...f, budget: e.target.value })} /></Field>}
      </div>
      <SubmitButton busy={busy} icon="fa-check">{old ? 'Save' : 'Add department'}</SubmitButton>
    </form>
  );
};
export default DepartmentForm;

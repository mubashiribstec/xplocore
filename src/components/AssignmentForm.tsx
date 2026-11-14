import React, { useMemo, useState } from 'react';
import { InventoryItem, Department, Employee } from '../types.ts';
import { isInStock } from '../lib/stock.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { Field, SubmitButton, inputCls } from './ui.tsx';

interface AssignmentFormProps {
  items: InventoryItem[];
  employees: Employee[];
  departments?: Department[];
  initialItem?: InventoryItem;
  /** Performs the assignment on the server (item status + ledger entry in one step). */
  onSubmit: (itemId: string, body: { employee_id?: string; assignedTo?: string; department?: string; location?: string; note?: string }) => Promise<unknown>;
  onCancel?: () => void;
}

const AssignmentForm: React.FC<AssignmentFormProps> = ({ items, employees, departments = [], initialItem, onSubmit, onCancel }) => {
  const available = useMemo(() => items.filter(i => isInStock(i) && !i.kit_parent_id), [items]);
  const staff = useMemo(() => employees.filter(e => e.is_active !== false).sort((a, b) => a.name.localeCompare(b.name)), [employees]);

  const [itemId, setItemId] = useState(initialItem?.id || '');
  const [employeeId, setEmployeeId] = useState('');
  const [otherName, setOtherName] = useState('');
  const [department, setDepartment] = useState('');
  const [note, setNote] = useState('');

  const person = staff.find(e => e.id === employeeId);
  const item = available.find(i => i.id === itemId);

  const [submit, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemId || (!employeeId && !otherName.trim())) return;
    await onSubmit(itemId, employeeId
      ? { employee_id: employeeId, department: department || undefined, note }
      : { assignedTo: otherName.trim(), department: department || undefined, note });
  });

  return (
    <form onSubmit={submit} className="space-y-5">
      <Field label="Asset">
        <select required className={inputCls} value={itemId} onChange={e => setItemId(e.target.value)}>
          <option value="">— Choose an asset in stock —</option>
          {available.map(i => <option key={i.id} value={i.id}>{i.name}{i.serial ? ` · ${i.serial}` : ''} ({i.id}){i.is_kit ? ' · KIT' : ''}</option>)}
        </select>
      </Field>
      {item?.is_kit && <p className="text-[11px] text-violet-600 font-bold bg-violet-50 border border-violet-100 rounded-xl p-3">This is a kit: every item inside it is assigned together.</p>}
      <Field label="Assign to">
        <select className={inputCls} value={employeeId} onChange={e => { setEmployeeId(e.target.value); setDepartment(''); }}>
          <option value="">— Someone not in the staff list —</option>
          {staff.map(e => <option key={e.id} value={e.id}>{e.name}{e.department ? ` · ${e.department}` : ''}</option>)}
        </select>
      </Field>
      {!employeeId && (
        <Field label="Name" hint="For contractors or shared locations, e.g. “Meeting Room 2”">
          <input required maxLength={100} className={inputCls} value={otherName} onChange={e => setOtherName(e.target.value)} />
        </Field>
      )}
      <Field label="Department">
        <select className={inputCls} value={department || person?.department || ''} onChange={e => setDepartment(e.target.value)}>
          <option value="">— None —</option>
          {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
        </select>
      </Field>
      <Field label="Note (optional)"><input maxLength={255} className={inputCls} value={note} onChange={e => setNote(e.target.value)} /></Field>
      <div className="flex gap-3 pt-2">
        {onCancel && <button type="button" onClick={onCancel} className="px-6 py-4 rounded-2xl bg-slate-100 text-slate-600 font-bold text-sm hover:bg-slate-200">Cancel</button>}
        <SubmitButton busy={busy} icon="fa-user-plus">Assign asset</SubmitButton>
      </div>
    </form>
  );
};

export default AssignmentForm;

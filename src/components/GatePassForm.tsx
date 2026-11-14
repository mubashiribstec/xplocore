import React, { useState } from 'react';
import { InventoryItem, GatePassRecord } from '../types.ts';
import { todayYmd, toYmd } from '../lib/dates.ts';
import { Field, SubmitButton, inputCls } from './ui.tsx';

interface GatePassFormProps {
  items: InventoryItem[];
  onSubmit: (data: Partial<GatePassRecord>) => void;
  initialData?: GatePassRecord;
  busy?: boolean;
}

const nowHm = () => new Date().toTimeString().slice(0, 5);

/** OUT: an asset leaves the premises. IN: it comes back (closes the open OUT pass). */
const GatePassForm: React.FC<GatePassFormProps> = ({ items, onSubmit, initialData, busy }) => {
  const editing = !!initialData?.id;
  const [f, setF] = useState({
    type: initialData?.type || 'OUT',
    itemId: initialData?.itemId || '',
    personName: initialData?.personName || '',
    contact: initialData?.contact || '',
    reason: initialData?.reason || '',
    date: toYmd(initialData?.date) || todayYmd(),
    time: initialData?.time || nowHm(),
    expectedReturn: toYmd(initialData?.expectedReturn) || ''
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const base = { personName: f.personName.trim(), contact: f.contact.trim(), reason: f.reason.trim(), date: f.date, time: f.time, expectedReturn: (f.expectedReturn || null) as any };
    // The asset and direction of an existing pass cannot change.
    onSubmit(editing ? base : { ...base, type: f.type as GatePassRecord['type'], itemId: f.itemId });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {!editing && (
        <div className="flex gap-2 bg-slate-100 p-1 rounded-xl w-fit">
          {(['OUT', 'IN'] as const).map(t => (
            <button key={t} type="button" onClick={() => setF({ ...f, type: t })} className={`px-5 py-2 rounded-lg text-xs font-bold uppercase transition ${f.type === t ? 'bg-primary-600 text-white' : 'text-slate-500'}`}>
              <i className={`fas ${t === 'OUT' ? 'fa-arrow-right-from-bracket' : 'fa-arrow-right-to-bracket'} mr-2`}></i>{t === 'OUT' ? 'Going out' : 'Coming in'}
            </button>
          ))}
        </div>
      )}
      <Field label="Asset">
        <select required disabled={editing} className={inputCls} value={f.itemId} onChange={set('itemId')}>
          <option value="">— Choose asset —</option>
          {editing && !items.some(i => i.id === f.itemId) && <option value={f.itemId}>{initialData?.itemName}</option>}
          {items.map(i => <option key={i.id} value={i.id}>{i.name}{i.serial ? ` · ${i.serial}` : ''} ({i.id})</option>)}
        </select>
      </Field>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Field label={f.type === 'OUT' ? 'Taken by' : 'Brought by'}><input required maxLength={100} className={inputCls} value={f.personName} onChange={set('personName')} /></Field>
        <Field label="Contact"><input maxLength={100} className={inputCls} value={f.contact} onChange={set('contact')} /></Field>
        <Field label="Date"><input required type="date" className={inputCls} value={f.date} onChange={set('date')} /></Field>
        <Field label="Time"><input type="time" className={inputCls} value={f.time} onChange={set('time')} /></Field>
        {f.type === 'OUT' && <Field label="Expected back"><input type="date" min={f.date} className={inputCls} value={f.expectedReturn} onChange={set('expectedReturn')} /></Field>}
      </div>
      <Field label="Reason"><textarea required rows={2} className={inputCls} value={f.reason} onChange={set('reason')} /></Field>
      <SubmitButton busy={busy} icon="fa-ticket-alt">{editing ? 'Save changes' : 'Issue gate pass'}</SubmitButton>
    </form>
  );
};

export default GatePassForm;

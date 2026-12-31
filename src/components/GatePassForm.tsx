import React, { useState } from 'react';
import { GatePassRecord, InventoryItem } from '../types.ts';
import { datetimeLocal, todayYmd, toYmd } from '../lib/dates.ts';
import { isActiveAsset } from '../lib/stock.ts';
import { useLists, useSave } from '../lib/store.tsx';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import { AssetPicker } from './Picker.tsx';
import { SubmitButton, Tabs } from './ui.tsx';

interface Props { pass?: GatePassRecord; item?: InventoryItem; onClose: () => void; onSaved?: () => void }
/** A paper for the gate: an asset leaves the building, or comes in. */
const GatePassForm: React.FC<Props> = ({ pass, item, onClose, onSaved }) => {
  const { items } = useLists('items');
  const [f, setF] = useState(() => ({
    type: pass?.type || 'OUT', itemId: pass?.itemId || item?.id || '', personName: pass?.personName || item?.assignedTo || '', contact: pass?.contact || '', reason: pass?.reason || '', date: toYmd(pass?.date) || todayYmd(),
    time: pass ? pass.time || '' : datetimeLocal().slice(11, 16), expectedReturn: toYmd(pass?.expectedReturn)
  }));
  const [save, busy] = useSave('gate_passes', pass ? 'Saved' : 'Gate pass written');
  const set = (k: keyof typeof f) => (v: any) => setF(p => ({ ...p, [k]: v })), out = f.type === 'OUT';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const { type, itemId, ...rest } = f, values = { ...rest, expectedReturn: (out && f.expectedReturn) || null };
    if (await save(pass, pass ? values : { ...values, type, itemId })) { onSaved?.(); onClose(); }     // the asset and direction of a pass stay as they are
  };
  return (
    <Modal title={pass ? `Gate pass ${pass.id}` : 'New gate pass'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        {!pass && <Tabs label="Direction" value={f.type} onChange={set('type')} options={[{ value: 'OUT', label: 'Going out', icon: 'fa-arrow-right-from-bracket' }, { value: 'IN', label: 'Coming in', icon: 'fa-arrow-right-to-bracket' }]} />}
        {pass || item ? <p className="text-sm text-slate-600"><b className="font-semibold text-slate-800">{pass?.itemName || item?.name}</b> · {f.itemId}</p>
          : <AssetPicker label="Asset" items={items.filter(i => isActiveAsset(i) && i.status !== 'PURCHASED')} value={f.itemId} required autoFocus onChange={v => { const a = items.find(i => i.id === v); setF(p => ({ ...p, itemId: v, personName: p.personName || a?.assignedTo || '' })); }} placeholder="Name, asset tag, serial number or person" />}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <FormField def={{ key: 'personName', label: out ? 'Taken by' : 'Brought by', type: 'text', required: true, max: 100 }} value={f.personName} onChange={set('personName')} />
          <FormField def={{ key: 'contact', label: 'Phone', type: 'text', max: 100 }} value={f.contact} onChange={set('contact')} />
          <FormField def={{ key: 'date', label: 'Date', type: 'date', required: true }} value={f.date} onChange={set('date')} />
          <FormField def={{ key: 'time', label: 'Time', type: 'time' }} value={f.time} onChange={set('time')} />
          {out && <FormField def={{ key: 'expectedReturn', label: 'Expected back on', type: 'date', hint: 'You are reminded when it is late. Empty: it does not have to come back.' }} value={f.expectedReturn} onChange={set('expectedReturn')} />}
          <FormField def={{ key: 'reason', label: 'Reason', type: 'area', rows: 2, required: true, max: 2000 }} value={f.reason} onChange={set('reason')} />
        </div>
        <SubmitButton busy={busy} icon="fa-check">{pass ? 'Save' : 'Write the gate pass'}</SubmitButton>
      </form>
    </Modal>
  );
};
export default GatePassForm;

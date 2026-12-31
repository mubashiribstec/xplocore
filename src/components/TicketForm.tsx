import React, { useState } from 'react';
import { InventoryItem, MaintenanceLog } from '../types.ts';
import { todayYmd, toYmd } from '../lib/dates.ts';
import { optionsOf } from '../lib/lists.ts';
import { can } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { isActiveAsset } from '../lib/stock.ts';
import { useLists, useSave } from '../lib/store.tsx';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import { AssetPicker } from './Picker.tsx';
import { Field, Notice, SubmitButton, inputCls } from './ui.tsx';

export const TICKET_STATES: [MaintenanceLog['status'], string][] = [['OPEN', 'Waiting'], ['PENDING', 'In repair'], ['FIXED', 'Repaired'], ['CLOSED', 'Nothing had to be repaired'], ['SCRAPPED', 'Cannot be repaired']];
export const underRepair = (t: Pick<MaintenanceLog, 'status'>) => t.status === 'OPEN' || t.status === 'PENDING';

interface Props { ticket?: MaintenanceLog; /** The asset of a new ticket. */ item?: InventoryItem; /** Start with this state, for example "Repaired". */ status?: MaintenanceLog['status']; onClose: () => void; onSaved?: () => void }
/** Report a fault, follow the repair and close it. */
const TicketForm: React.FC<Props> = ({ ticket: t, item, status, onClose, onSaved }) => {
  const { items } = useLists('items');
  const [f, setF] = useState(() => ({
    itemId: t?.itemId || item?.id || '', issueType: t?.issueType || optionsOf('ISSUE_TYPE')[0]?.[0] || '', description: t?.description || '', status: status || t?.status || 'OPEN', vendor: t?.vendor || '', due_on: toYmd(t?.due_on),
    cost: t?.cost ? String(Number(t.cost)) : '', still_used: !!t?.still_used, resolution: t?.resolution || '', startDate: toYmd(t?.startDate) || todayYmd()
  }));
  const [back, setBack] = useState<'HOLDER' | 'STOCK'>(settingsNow().repair_to_holder === false ? 'STOCK' : 'HOLDER');
  const [save, busy] = useSave('maintenance_logs', t ? 'Saved' : 'Ticket opened');
  const set = (k: keyof typeof f) => (v: any) => setF(p => ({ ...p, [k]: v })), about = items.find(i => i.id === f.itemId) || item;
  const open = underRepair(f), closing = !open && (!t || underRepair(t)), holder = t?.holder_name;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const { itemId, cost, ...rest } = f;
    const values: any = { ...rest, vendor: f.vendor.trim() || null, resolution: f.resolution.trim() || null, due_on: f.due_on || null, isRepairable: f.status !== 'SCRAPPED', ...(can('inv.costs') ? { cost: Number(cost) || 0 } : {}), ...(t ? {} : { itemId }) };
    if (closing && holder && f.status !== 'SCRAPPED') values.return_to = back;
    if (await save(t, values)) { onSaved?.(); onClose(); }
  };
  return (
    <Modal title={t ? `Repair ${t.id}` : 'Report a fault'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        {t || item ? <p className="text-sm text-slate-600"><b className="font-semibold text-slate-800">{about?.name || f.itemId}</b> · {f.itemId}{holder ? `, was with ${holder}` : about?.assignedTo ? `, with ${about.assignedTo} now` : ''}</p>
          : <AssetPicker label="Asset" items={items.filter(i => isActiveAsset(i) && i.status !== 'PURCHASED')} value={f.itemId} required autoFocus onChange={set('itemId')} placeholder="Name, asset tag, serial number or person" />}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Kind of fault"><select className={inputCls} value={f.issueType} onChange={e => set('issueType')(e.target.value)}>{optionsOf('ISSUE_TYPE', f.issueType || undefined).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="State"><select className={inputCls} value={f.status} onChange={e => set('status')(e.target.value)}>{TICKET_STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <FormField def={{ key: 'description', label: 'What is wrong', type: 'area', rows: 3, required: true, max: 2000 }} value={f.description} onChange={set('description')} />
          {open && <FormField def={{ key: 'still_used', label: 'It can still be used until it is repaired', type: 'bool', wide: true, hint: 'It stays with the person who has it' }} value={f.still_used} onChange={set('still_used')} />}
          <FormField def={{ key: 'vendor', label: 'Repaired by', type: 'text', max: 255, placeholder: 'Workshop, company or colleague' }} value={f.vendor} onChange={set('vendor')} />
          <FormField def={{ key: 'due_on', label: 'Should be ready on', type: 'date', hint: open ? 'You are reminded when it is late' : undefined }} value={f.due_on} onChange={set('due_on')} />
          {can('inv.costs') && <FormField def={{ key: 'cost', label: open ? 'Expected cost' : 'Cost', type: 'number', money: true }} value={f.cost} onChange={v => set('cost')(String(v))} />}
          <FormField def={{ key: 'startDate', label: 'Reported on', type: 'date', required: true }} value={f.startDate} onChange={set('startDate')} />
          {!open && <FormField def={{ key: 'resolution', label: f.status === 'SCRAPPED' ? 'Why it cannot be repaired' : 'What was done', type: 'area', rows: 2, max: 2000 }} value={f.resolution} onChange={set('resolution')} />}
          {closing && holder && f.status !== 'SCRAPPED' && <Field label="Afterwards it goes" className="sm:col-span-2"><select className={inputCls} value={back} onChange={e => setBack(e.target.value as typeof back)}><option value="HOLDER">Back to {holder}</option><option value="STOCK">Into stock</option></select></Field>}
        </div>
        {closing && f.status === 'SCRAPPED' && <Notice tone="warning">The asset is scrapped and leaves the register. It can be put back under “Sold, scrapped, lost”.</Notice>}
        <SubmitButton busy={busy} tone={f.status === 'SCRAPPED' && closing ? 'danger' : 'primary'} icon="fa-check">{!t ? 'Open the ticket' : closing ? (f.status === 'SCRAPPED' ? 'Scrap the asset' : 'Close the ticket') : 'Save'}</SubmitButton>
      </form>
    </Modal>
  );
};
export default TicketForm;

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Holiday } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, todayYmd, toYmd } from '../lib/dates.ts';
import { confirmDialog } from './Confirm.tsx';
import Modal from './Modal.tsx';
import { Button, Field, IconButton, inputCls, statusText } from './ui.tsx';

const blank = () => ({ id: '', date: todayYmd(), label: '', type: 'PUBLIC', recurring: false });

const HolidayManager: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [types, setTypes] = useState(['PUBLIC', 'COMPANY', 'OPTIONAL']);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => apiService.getHolidays()
    .then(rows => setHolidays(rows.map(h => ({ ...h, date: toYmd(h.date) })).sort((a, b) => a.date.localeCompare(b.date))))
    .catch(e => toast.error(e.message)), []);
  useEffect(() => {
    if (!isOpen) return;
    load();
    apiService.getLookups('HOLIDAY_TYPE').then(r => { if (r.length) setTypes(r.map(x => x.value)); }).catch(() => {});
  }, [isOpen, load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { id, ...data } = form;
      // The id is only a key; creating refuses a second holiday on the same date.
      if (id) await apiService.update('holidays', id, data);
      else await apiService.create('holidays', { ...data, id: `HOL-${form.date}` });
      toast.success('Holiday saved');
      setForm(blank());
      await load();
    } catch (err: any) { toast.error(err.message || 'Could not save'); }
    finally { setBusy(false); }
  };
  const remove = async (h: Holiday) => {
    if (!await confirmDialog({ title: 'Delete this holiday?', body: `${h.label}, ${formatDate(h.date)}`, tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.genericDelete('holidays', h.id); if (form.id === h.id) setForm(blank()); await load(); }
    catch (err: any) { toast.error(err.message || 'Could not delete'); }
  };

  if (!isOpen) return null;
  return (
    <Modal title="Holidays" onClose={onClose}>
      <form onSubmit={save} className="space-y-4 pb-5 mb-5 border-b border-slate-200">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field label="Date"><input required type="date" className={inputCls} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></Field>
          <Field label="Name"><input required maxLength={100} className={inputCls} value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} /></Field>
          <Field label="Type"><select className={inputCls} value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>{types.map(t => <option key={t} value={t}>{statusText(t)}</option>)}</select></Field>
        </div>
        <label className="flex items-center gap-3 text-sm text-slate-700"><input type="checkbox" className="w-4 h-4 accent-primary-600" checked={form.recurring} onChange={e => setForm({ ...form, recurring: e.target.checked })} /> Every year on the same date</label>
        <div className="flex gap-3">
          <Button type="submit" icon={form.id ? 'fa-save' : 'fa-plus'} busy={busy}>{form.id ? 'Save changes' : 'Add holiday'}</Button>
          {form.id && <Button tone="secondary" onClick={() => setForm(blank())}>Cancel</Button>}
        </div>
      </form>
      {!holidays.length && <p className="text-sm text-slate-500 text-center py-6">No holidays yet.</p>}
      <ul className="divide-y divide-slate-100">
        {holidays.map(h => (
          <li key={h.id} className="py-3 flex items-center justify-between gap-3">
            <div><p className="text-sm font-semibold text-slate-800">{h.label}</p><p className="text-xs text-slate-500">{formatDate(h.date)} · {statusText(h.type)}{h.recurring ? ' · every year' : ''}</p></div>
            <div className="flex gap-2">
              <IconButton icon="fa-edit" label={`Edit ${h.label}`} tone="primary" onClick={() => setForm({ id: h.id, date: h.date, label: h.label, type: h.type || 'PUBLIC', recurring: !!h.recurring })} />
              <IconButton icon="fa-trash-alt" label={`Delete ${h.label}`} tone="danger" onClick={() => remove(h)} />
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
};

export default HolidayManager;

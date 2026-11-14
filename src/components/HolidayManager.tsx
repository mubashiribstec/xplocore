
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { Holiday } from '../types.ts';
import Modal from './Modal.tsx';

const todayYmd = () => {
  const d = new Date();
  const p = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const ymd = (v: any) => {
  if (!v) return '';
  if (typeof v === 'string') return v.slice(0, 10);
  if (v instanceof Date) {
    const p = (n: number) => n.toString().padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  return '';
};

interface HolidayManagerProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged: () => void;
}

const FALLBACK_HOLIDAY_TYPES = ['PUBLIC', 'COMPANY', 'OPTIONAL'];

const HolidayManager: React.FC<HolidayManagerProps> = ({ isOpen, onClose, onChanged }) => {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [form, setForm] = useState({ date: todayYmd(), label: '', type: 'PUBLIC' as Holiday['type'] });
  const [busy, setBusy] = useState(false);
  const [holidayTypes, setHolidayTypes] = useState<string[]>(FALLBACK_HOLIDAY_TYPES);
  useEffect(() => {
    if (!isOpen) return;
    apiService.getLookups('HOLIDAY_TYPE').then(rows => {
      const vals = (rows || []).map(r => r.value).filter(Boolean);
      if (vals.length) setHolidayTypes(vals);
    }).catch(() => {});
  }, [isOpen]);

  const load = async () => {
    try {
      const data = await apiService.getHolidays();
      setHolidays(data.map(h => ({ ...h, date: ymd(h.date) })));
    } catch (err: any) {
      toast.error(err.message || 'Failed to load holidays');
    }
  };

  useEffect(() => { if (isOpen) load(); }, [isOpen]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.date || !form.label) return;
    setBusy(true);
    try {
      // create (not save): a second holiday on the same date is refused instead of replacing the first.
      await apiService.create('holidays', {
        id: `HOL-${form.date}`,
        date: form.date,
        label: form.label,
        type: form.type,
        recurring: false
      });
      toast.success('Holiday added');
      setForm({ date: todayYmd(), label: '', type: 'PUBLIC' });
      await load();
      onChanged();
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    } finally { setBusy(false); }
  };

  const handleDelete = async (h: Holiday) => {
    if (!window.confirm(`Delete holiday "${h.label}" on ${ymd(h.date)}?`)) return;
    try {
      await apiService.genericDelete('holidays', h.id);
      toast.success('Holiday removed');
      await load();
      onChanged();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  if (!isOpen) return null;

  const sorted = [...holidays].sort((a, b) => ymd(a.date).localeCompare(ymd(b.date)));

  return (
    <Modal title="Holiday calendar" onClose={onClose}>
      <form onSubmit={handleAdd} className="space-y-3 pb-4 border-b border-slate-100 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input required type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className="px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
          <input required type="text" value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} placeholder="Label (e.g. Independence Day)" className="px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
          <select value={form.type} onChange={e => setForm({ ...form, type: e.target.value as Holiday['type'] })} className="px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl">
            {holidayTypes.map(t => <option key={t} value={t}>{t.charAt(0) + t.slice(1).toLowerCase()}</option>)}
          </select>
        </div>
        <button type="submit" disabled={busy} className="w-full py-3 bg-primary-600 text-white rounded-2xl font-bold disabled:opacity-50">
          {busy ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-plus mr-2"></i> Add holiday</>}
        </button>
      </form>

      <div className="max-h-72 overflow-y-auto space-y-2">
        {sorted.length === 0 && <p className="text-xs text-slate-400 italic text-center py-4">No holidays configured yet.</p>}
        {sorted.map(h => (
          <div key={h.id} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-100">
            <div>
              <p className="text-sm font-bold text-slate-800">{ymd(h.date)} — {h.label}</p>
              <p className="text-[10px] text-slate-400 uppercase font-bold tracking-widest">{h.type || 'PUBLIC'}</p>
            </div>
            <button onClick={() => handleDelete(h)} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100">
              <i className="fas fa-trash-alt text-xs"></i>
            </button>
          </div>
        ))}
      </div>
    </Modal>
  );
};

export default HolidayManager;

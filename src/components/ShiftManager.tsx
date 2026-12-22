
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { Shift, THEME_COLORS } from '../types.ts';
import Modal from './Modal.tsx';

interface ShiftManagerProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged: () => void;
}

// Day numbers as the server uses them: 0 = Sunday … 6 = Saturday.
const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const dayNames = (csv: string) => { const on = csv.split(',').filter(Boolean).map(Number); return DAYS.filter(([n]) => on.includes(n)).map(([, l]) => l).join(' '); };

const emptyForm = (): Omit<Shift, 'id'> & { id?: string } => ({
  label: '',
  start_time: '09:00',
  end_time: '17:00',
  grace_minutes: 15,
  working_days: '1,2,3,4,5',
  color: 'indigo'
});

const ShiftManager: React.FC<ShiftManagerProps> = ({ isOpen, onClose, onChanged }) => {
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [editing, setEditing] = useState<(Omit<Shift, 'id'> & { id?: string }) | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try { setShifts(await apiService.getShifts()); }
    catch (err: any) { toast.error(err.message || 'Failed to load shifts'); }
  };
  useEffect(() => { if (isOpen) load(); }, [isOpen]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.label.trim()) { toast.error('Label required'); return; }
    setBusy(true);
    try {
      const id = editing.id || `SHIFT-${editing.label.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
      await apiService.genericSave('shifts', { ...editing, id }, { isNew: !editing.id });
      toast.success(editing.id ? 'Shift updated' : 'Shift created');
      setEditing(null);
      await load();
      onChanged();
    } catch (err: any) { toast.error(err.message || 'Save failed'); }
    finally { setBusy(false); }
  };

  const handleDelete = async (s: Shift) => {
    if (!window.confirm(`Delete shift "${s.label}"? Users assigned to this shift will fall back to the org default.`)) return;
    try {
      await apiService.genericDelete('shifts', s.id);
      toast.success('Shift deleted');
      await load();
      onChanged();
    } catch (err: any) { toast.error(err.message || 'Delete failed'); }
  };

  const toggleDay = (dayNum: number) => {
    if (!editing) return;
    const days = new Set(editing.working_days.split(',').filter(Boolean).map(Number));
    days.has(dayNum) ? days.delete(dayNum) : days.add(dayNum);
    setEditing({ ...editing, working_days: Array.from(days).sort().join(',') });
  };

  if (!isOpen) return null;

  return (
    <Modal title="Shift profiles" onClose={onClose}>
      {!editing ? (
        <div className="space-y-3">
          <button
            onClick={() => setEditing(emptyForm())}
            className="w-full py-3 bg-primary-600 text-white rounded-2xl font-bold"
          >
            <i className="fas fa-plus mr-2"></i> New shift
          </button>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {shifts.length === 0 && (
              <p className="text-xs text-slate-400 italic text-center py-6">
                No shifts yet. Create one to override the org-wide working hours per employee.
              </p>
            )}
            {shifts.map(s => (
              <div key={s.id} className="p-3 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                <div>
                  <p className="text-sm font-bold text-slate-800">
                    <span className={`inline-block w-2.5 h-2.5 rounded mr-2 bg-${s.color || 'slate'}-500`} />
                    {s.label}
                  </p>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
                    {s.start_time}–{s.end_time} · +{s.grace_minutes}m grace · {dayNames(s.working_days || '')}
                  </p>
                </div>
                <div className="flex gap-1">
                  <button onClick={() => setEditing({ ...s })} className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100">
                    <i className="fas fa-edit text-xs"></i>
                  </button>
                  <button onClick={() => handleDelete(s)} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100">
                    <i className="fas fa-trash-alt text-xs"></i>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Label</label>
            <input required value={editing.label} onChange={e => setEditing({ ...editing, label: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" placeholder="e.g. Morning shift" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Start</label>
              <input required type="time" value={editing.start_time} onChange={e => setEditing({ ...editing, start_time: e.target.value })} className="w-full px-3 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">End</label>
              <input required type="time" value={editing.end_time} onChange={e => setEditing({ ...editing, end_time: e.target.value })} className="w-full px-3 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Grace (min)</label>
              <input required type="number" min={0} value={editing.grace_minutes} onChange={e => setEditing({ ...editing, grace_minutes: Number(e.target.value) })} className="w-full px-3 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Working days</label>
            <div className="grid grid-cols-7 gap-1">
              {DAYS.map(([n, d]) => {
                const active = editing.working_days.split(',').filter(Boolean).map(Number).includes(n);
                return (
                  <button key={d} type="button" onClick={() => toggleDay(n)}
                    className={`py-2 rounded-lg text-xs font-bold transition ${active ? 'bg-primary-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    {d}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Color</label>
            <div className="grid grid-cols-9 gap-2">
              {THEME_COLORS.map(c => (
                <button key={c} type="button" onClick={() => setEditing({ ...editing, color: c })}
                  className={`h-9 rounded-xl border-2 bg-${c}-500 ${editing.color === c ? 'ring-2 ring-offset-2 ring-slate-400 border-white' : 'border-transparent opacity-60 hover:opacity-100'}`}>
                  {editing.color === c && <i className="fas fa-check text-white text-xs"></i>}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setEditing(null)} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
            <button type="submit" disabled={busy} className="flex-1 py-3 bg-primary-600 text-white rounded-2xl font-bold disabled:opacity-50">
              {busy ? <i className="fas fa-spinner animate-spin"></i> : 'Save shift'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};

export default ShiftManager;

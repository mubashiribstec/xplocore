
import React, { useEffect, useState } from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { LookupOption, LookupCategory, LOOKUP_CATEGORIES } from '../types.ts';
import Modal from './Modal.tsx';
import { ColorPicker, Field, inputCls } from './ui.tsx';

const CATEGORY_LABELS: Record<LookupCategory, string> = {
  LEAVE_TYPE: 'Leave types',
  ASSET_CATEGORY: 'Asset categories',
  ISSUE_TYPE: 'Maintenance issue types',
  DOC_TYPE: 'Employee document types',
  HOLIDAY_TYPE: 'Holiday types',
  PERMISSION_KEY: 'Custom permission keys'
};

interface LookupManagerProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

const blankRow = (category: LookupCategory): Omit<LookupOption, 'id'> & { id?: string } => ({
  category,
  value: '',
  label: '',
  sort_order: 100,
  active: true,
  color: 'indigo'
});

const LookupManager: React.FC<LookupManagerProps> = ({ isOpen, onClose, onChanged }) => {
  const [category, setCategory] = useState<LookupCategory>('LEAVE_TYPE');
  const [options, setOptions] = useState<LookupOption[]>([]);
  const [editing, setEditing] = useState<(Omit<LookupOption, 'id'> & { id?: string }) | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const data = await apiService.get<LookupOption>('lookup_options');
      setOptions(data || []);
    } catch (err: any) {
      toast.error(err.message || 'Failed to load lookups');
    }
  };
  useEffect(() => { if (isOpen) load(); }, [isOpen]);

  const visible = options
    .filter(o => o.category === category)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.value.trim() || !editing.label.trim()) {
      toast.error('Value and label are required.');
      return;
    }
    setBusy(true);
    try {
      const value = editing.value.trim();
      const id = editing.id || `${editing.category}-${value}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
      await apiService.genericSave('lookup_options', {
        ...editing,
        id,
        value,
        label: editing.label.trim(),
        active: !!editing.active
      }, { isNew: !editing.id });
      apiService.invalidateLookups();
      toast.success(editing.id ? 'Option updated' : 'Option added');
      setEditing(null);
      await load();
      onChanged?.();
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    } finally { setBusy(false); }
  };

  const handleToggleActive = async (o: LookupOption) => {
    try {
      await apiService.update('lookup_options', o.id, { active: !o.active });
      apiService.invalidateLookups();
      toast.success(o.active ? 'Hidden' : 'Restored');
      await load();
      onChanged?.();
    } catch (err: any) {
      toast.error(err.message || 'Update failed');
    }
  };

  const handleDelete = async (o: LookupOption) => {
    if (!await confirmDialog({ title: `Delete the option ${o.label}?`, body: 'Existing records keep their value; it only disappears from the lists.', tone: 'danger', confirmLabel: 'Delete' })) return;
    try {
      await apiService.genericDelete('lookup_options', o.id);
      apiService.invalidateLookups();
      toast.success('Removed');
      await load();
      onChanged?.();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  if (!isOpen) return null;

  return (
    <Modal title="Dropdown options" onClose={onClose}>
      {!editing ? (
        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-slate-500">Category</span>
            <select
              value={category}
              onChange={e => setCategory(e.target.value as LookupCategory)}
              className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl font-bold"
            >
              {LOOKUP_CATEGORIES.map(c => (
                <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
              ))}
            </select>
          </label>

          <button type="button"
            onClick={() => setEditing(blankRow(category))}
            className="w-full py-3 bg-primary-600 text-white rounded-xl font-bold text-sm"
          >
            <i className="fas fa-plus mr-2"></i> Add option
          </button>

          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {visible.length === 0 && (
              <p className="text-xs text-slate-500 italic text-center py-6">
                No options yet for this category.
              </p>
            )}
            {visible.map(o => (
              <div key={o.id} className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${o.active ? 'bg-slate-50 border-slate-100' : 'bg-slate-50/40 border-slate-100 opacity-60'}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`inline-block w-3 h-3 rounded bg-${o.color || 'slate'}-500`} />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800 truncate">
                      {o.label}
                      {!o.active && <span className="ml-2 text-xs font-bold text-slate-500">hidden</span>}
                    </p>
                    <p className="text-xs text-slate-500 font-mono">{o.value}{o.default_days != null ? ` · ${o.default_days} days a year` : ''}</p>
                  </div>
                </div>
                <div className="flex gap-1 shrink-0">
                  <button type="button" onClick={() => handleToggleActive(o)} className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100" title={o.active ? 'Hide' : 'Restore'} aria-label={o.active ? 'Hide' : 'Restore'}>
                    <i className={`fas ${o.active ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                  </button>
                  <button type="button" onClick={() => setEditing({ ...o })} className="w-8 h-8 rounded-lg bg-primary-50 text-primary-600 hover:bg-primary-100" title="Edit" aria-label="Edit">
                    <i className="fas fa-edit text-xs"></i>
                  </button>
                  <button type="button" onClick={() => handleDelete(o)} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100" title="Delete" aria-label="Delete">
                    <i className="fas fa-trash-alt text-xs"></i>
                  </button>
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500 font-bold">
            <i className="fas fa-info-circle mr-1"></i>
            Hiding an option keeps historical records intact and only removes
            it from new dropdowns.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-500">Value (stored)</span>
              <input required value={editing.value} onChange={e => setEditing({ ...editing, value: e.target.value })} className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl font-mono" placeholder="e.g. VACATION" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-500">Label (displayed)</span>
              <input required value={editing.label} onChange={e => setEditing({ ...editing, label: e.target.value })} className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl" placeholder="e.g. Vacation" />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-slate-500">Sort order</span>
              <input required type="number" value={editing.sort_order} onChange={e => setEditing({ ...editing, sort_order: Number(e.target.value) })} className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl font-bold" />
            </label>
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-500">Active</p>
              <button type="button" onClick={() => setEditing({ ...editing, active: !editing.active })}
                className={`w-full px-4 py-3 rounded-xl font-bold text-sm ${editing.active ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-50 text-slate-500 border border-slate-200'}`}>
                {editing.active ? 'ON' : 'Hidden'}
              </button>
            </div>
          </div>
          {editing.category === 'LEAVE_TYPE' && editing.value !== 'UNPAID' && (
            <Field label="Days per year" hint="Empty = the general number from Settings. People who already have an allowance for the year keep it.">
              <input type="number" min={0} max={365} step="0.5" className={inputCls} value={editing.default_days ?? ''} onChange={e => setEditing({ ...editing, default_days: e.target.value === '' ? null : Number(e.target.value) })} />
            </Field>
          )}
          <ColorPicker value={editing.color} onChange={c => setEditing({ ...editing, color: c })} />
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setEditing(null)} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
            <button type="submit" disabled={busy} className="flex-1 py-3 bg-primary-600 text-white rounded-xl font-bold disabled:opacity-50">
              {busy ? <i className="fas fa-spinner animate-spin"></i> : 'Save option'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
};

export default LookupManager;

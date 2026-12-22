import React, { useMemo, useState } from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { PersonalBudget, InventoryItem, Department } from '../types.ts';
import { apiService } from '../api.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import GenericListView from './GenericListView.tsx';
import Modal from './Modal.tsx';
import { Field, SubmitButton, inputCls } from './ui.tsx';

interface BudgetModuleProps {
  /** Budgets held by the app so every screen (e.g. the purchase form) sees the same list. */
  budgets: PersonalBudget[];
  items?: InventoryItem[];
  departments?: Department[];
  onUpdate: () => void;
  currencySymbol?: string;
}

const CATEGORIES = ['Operational Expense', 'Capital Expenditure', 'Marketing Budget', 'Petty Cash Fund', 'Tech Procurement'];
const FREQUENCIES = ['ONE-TIME', 'MONTHLY', 'ANNUAL'];
const blank = { person_name: '', total_limit: '', category: CATEGORIES[0], frequency: 'ANNUAL', notes: '', department_id: '' };

const BudgetModule: React.FC<BudgetModuleProps> = ({ budgets, items = [], departments = [], onUpdate, currencySymbol = 'Rs.' }) => {
  const [editing, setEditing] = useState<PersonalBudget | null>(null);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);

  const openForm = (b?: PersonalBudget) => {
    setEditing(b || null);
    setF(b ? {
      person_name: b.person_name || '', total_limit: String(b.total_limit ?? ''), category: b.category || CATEGORIES[0],
      frequency: b.frequency || 'ANNUAL', notes: b.notes || '', department_id: b.department_id || ''
    } : blank);
    setOpen(true);
  };

  // "Spent" is always computed by the server from the assets charged to the budget.
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = { ...f, person_name: f.person_name.trim(), total_limit: Number(f.total_limit) || 0, department_id: f.department_id || null };
    try {
      if (editing) await apiService.update('budgets', editing.id, payload);
      else await apiService.create('budgets', payload);
      toast.success(editing ? 'Budget updated' : 'Budget created');
      setOpen(false);
      onUpdate();
    } catch (err: any) { toast.error(err.message || 'Could not save the budget'); }
  });

  const remove = async (b: PersonalBudget) => {
    const linked = items.filter(i => i.budget_id === b.id).length;
    if (!await confirmDialog({ title: `Delete the budget ${b.person_name}?`, body: linked ? `${linked} asset${linked === 1 ? '' : 's'} charged to it will be unlinked.` : undefined, tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.del('budgets', b.id); toast.success('Budget deleted'); onUpdate(); }
    catch (err: any) { toast.error(err.message || 'Could not delete the budget'); }
  };

  const rows = useMemo(() => budgets.map(b => {
    const limit = Number(b.total_limit) || 0, spent = Number(b.spent_amount) || 0;
    const utilization = limit > 0 ? (spent / limit) * 100 : 0;
    return {
      ...b, remaining: limit - spent, utilization,
      budget_status: utilization > 100 ? 'OVER BUDGET' : utilization > 80 ? 'NEAR LIMIT' : 'ON TRACK'
    };
  }), [budgets]);

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-6">
          <div className="w-11 h-11 bg-emerald-50 rounded-2xl flex items-center justify-center text-emerald-700 text-lg border border-emerald-100"><i className="fas fa-wallet"></i></div>
          <div>
            <p className="text-slate-600 text-sm">Spending limits. A purchase charged to a budget is added to its "spent" total automatically.</p>
          </div>
        </div>
        <button type="button" onClick={() => openForm()} className="px-4 py-2.5 bg-emerald-700 text-white rounded-xl font-bold text-sm hover:bg-emerald-700 transition flex items-center gap-2">
          <i className="fas fa-plus-circle"></i> New budget
        </button>
      </div>

      <GenericListView
        title="Budget Registry" icon="fa-file-invoice-dollar" items={rows} currencySymbol={currencySymbol}
        columns={['person_name', 'category', 'total_limit', 'spent_amount', 'remaining', 'utilization', 'budget_status']}
        onEdit={(b) => openForm(b)} onDelete={(b) => remove(b)}
      />

      {open && (
        <Modal title={editing ? 'Edit budget' : 'New budget'} onClose={() => setOpen(false)}>
          <form onSubmit={save} className="space-y-5">
            <Field label="Budget name / owner"><input required maxLength={100} className={inputCls} value={f.person_name} onChange={e => setF({ ...f, person_name: e.target.value })} placeholder="e.g. IT Department 2026" /></Field>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <Field label={`Limit (${currencySymbol})`}><input required type="number" min={0} step="0.01" className={inputCls} value={f.total_limit} onChange={e => setF({ ...f, total_limit: e.target.value })} /></Field>
              <Field label="Period">
                <select className={inputCls} value={f.frequency} onChange={e => setF({ ...f, frequency: e.target.value })}>{FREQUENCIES.map(x => <option key={x} value={x}>{x.replace('-', ' ')}</option>)}</select>
              </Field>
              <Field label="Classification">
                <select className={inputCls} value={f.category} onChange={e => setF({ ...f, category: e.target.value })}>
                  {(CATEGORIES.includes(f.category) ? CATEGORIES : [f.category, ...CATEGORIES]).map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Department">
                <select className={inputCls} value={f.department_id} onChange={e => setF({ ...f, department_id: e.target.value })}>
                  <option value="">— None —</option>
                  {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Notes"><textarea rows={2} className={inputCls} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Field>
            <SubmitButton busy={busy} icon="fa-check-circle">{editing ? 'Save budget' : 'Create budget'}</SubmitButton>
          </form>
        </Modal>
      )}
    </div>
  );
};

export default BudgetModule;

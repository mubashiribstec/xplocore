import React, { useEffect, useState } from 'react';
import { ItemStatus, InventoryItem, Supplier, LocationRecord, Department, PersonalBudget, LookupOption } from '../types.ts';
import { apiService } from '../api.ts';
import { ymdLocal } from '../lib/dates.ts';

const FALLBACK_CATEGORIES = ['Computers', 'Networking', 'Peripherals', 'Accessories'];

interface PurchaseFormProps {
  onSubmit: (item: InventoryItem) => void;
  suppliers: Supplier[];
  locations: LocationRecord[];
  departments: Department[];
  budgets?: PersonalBudget[];
  initialData?: InventoryItem;
  currencySymbol?: string;
}

const PurchaseForm: React.FC<PurchaseFormProps> = ({ onSubmit, suppliers, locations, departments, budgets, initialData, currencySymbol = 'Rs.' }) => {
  const [categories, setCategories] = useState<string[]>(FALLBACK_CATEGORIES);
  useEffect(() => {
    apiService.getLookups('ASSET_CATEGORY')
      .then(rows => {
        const vals = (rows || []).map(r => r.value).filter(Boolean);
        if (vals.length) setCategories(vals);
      })
      .catch(() => {});
  }, []);
  const [formData, setFormData] = useState({
    id: initialData?.id || '',
    name: initialData?.name || '',
    category: initialData?.category || 'Computers',
    serial: initialData?.serial || '',
    status: initialData?.status || ItemStatus.AVAILABLE,
    location: initialData?.location || 'IT Store',
    cost: initialData?.cost?.toString() || '',
    assignedTo: initialData?.assignedTo || '-',
    department: initialData?.department || (departments.length > 0 ? departments[0].name : '-'),
    warrantyMonths: '12',
    low_stock_threshold: initialData?.low_stock_threshold?.toString() || '0',
    depreciation_rate_yearly: initialData?.depreciation_rate_yearly?.toString() || '0',
    budget_id: (initialData as any)?.budget_id || ''
  });

  const formatDate = (dateInput: string | Date): string => {
    if (!dateInput) return ymdLocal();
    const d = new Date(dateInput);
    return d.toISOString().split('T')[0];
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.serial) return;

    // Calculate warranty if not present
    let warrantyDate = initialData?.warranty;
    if (!warrantyDate) {
      const d = new Date();
      d.setMonth(d.getMonth() + parseInt(formData.warrantyMonths));
      warrantyDate = d.toISOString().split('T')[0];
    }

    // New ID pattern: IBS-PUR-****
    const randomNum = Math.floor(1000 + Math.random() * 9000);
    const purchaseId = formData.id || `IBS-PUR-${randomNum}`;

    const finalItem: InventoryItem = {
      id: purchaseId,
      name: formData.name,
      model: initialData?.model || '',
      category: formData.category,
      serial: formData.serial,
      status: formData.status as ItemStatus,
      location: formData.location,
      assignedTo: formData.assignedTo,
      department: formData.department,
      purchaseDate: formatDate(initialData?.purchaseDate || new Date()),
      warranty: formatDate(warrantyDate),
      cost: parseFloat(formData.cost) || 0,
      low_stock_threshold: parseInt(formData.low_stock_threshold) || 0,
      depreciation_rate_yearly: parseFloat(formData.depreciation_rate_yearly) || 0,
      budget_id: formData.budget_id || undefined
    };

    onSubmit(finalItem);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Asset Name</label>
          <input 
            type="text" 
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
            required
            value={formData.name}
            onChange={e => setFormData({...formData, name: e.target.value})}
            placeholder="e.g. Dell Latitude 5440"
          />
        </div>
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Category</label>
          <select 
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
            value={formData.category}
            onChange={e => setFormData({...formData, category: e.target.value})}
          >
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Serial Number</label>
          <input 
            type="text" 
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
            required
            value={formData.serial}
            onChange={e => setFormData({...formData, serial: e.target.value})}
            placeholder="SN-XXXXX-XXXX"
          />
        </div>
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Charging Department (Budget)</label>
          <select 
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition font-bold text-indigo-600"
            value={formData.department}
            onChange={e => setFormData({...formData, department: e.target.value})}
            required
          >
            {departments.length > 0 ? (
              departments.map(dept => (
                <option key={dept.id} value={dept.name}>{dept.name}</option>
              ))
            ) : (
              <option value="-">No Departments Found</option>
            )}
          </select>
        </div>
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Purchase Cost ({currencySymbol})</label>
          <input 
            type="number" 
            step="0.01"
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition font-mono font-bold"
            value={formData.cost}
            onChange={e => setFormData({...formData, cost: e.target.value})}
            placeholder="0.00"
            required
          />
        </div>
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Storage Location</label>
          <input
            type="text"
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
            value={formData.location}
            onChange={e => setFormData({...formData, location: e.target.value})}
            placeholder="e.g. IT Store"
          />
        </div>
      </div>

      {budgets && budgets.length > 0 && (
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Charge to budget</label>
          <select
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
            value={formData.budget_id}
            onChange={e => setFormData({ ...formData, budget_id: e.target.value })}
          >
            <option value="">— No budget (uncharged) —</option>
            {budgets.map(b => {
              const total = Number(b.total_limit) || 0;
              const spent = Number(b.spent_amount) || 0;
              const remaining = total - spent;
              return (
                <option key={b.id} value={b.id}>
                  {b.person_name || b.category || b.id} · {currencySymbol} {remaining.toLocaleString()} remaining
                </option>
              );
            })}
          </select>
          <p className="text-[10px] text-slate-400 font-bold">
            Linking a budget will deduct this purchase from its <em>spent</em> column automatically.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Low-stock alert at (units)</label>
          <input
            type="number"
            min={0}
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
            value={formData.low_stock_threshold}
            onChange={e => setFormData({ ...formData, low_stock_threshold: e.target.value })}
            placeholder="0 = no alert"
          />
        </div>
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Annual depreciation (%)</label>
          <input
            type="number"
            step="0.1"
            min={0}
            max={100}
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
            value={formData.depreciation_rate_yearly}
            onChange={e => setFormData({ ...formData, depreciation_rate_yearly: e.target.value })}
            placeholder="e.g. 20 for 20%/yr"
          />
        </div>
      </div>

      <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100 flex items-start gap-3">
        <i className="fas fa-info-circle text-amber-500 mt-0.5"></i>
        <p className="text-[11px] text-amber-700 leading-relaxed font-medium">
          Completing this purchase will automatically allocate the cost to the selected department's budget. 
          The Budget Tracker will reflect this deduction immediately.
        </p>
      </div>

      <div className="pt-6 border-t border-slate-50">
        <button 
          type="submit" 
          className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-bold transition shadow-lg shadow-indigo-100 flex items-center justify-center gap-2"
        >
          <i className="fas fa-cart-plus"></i>
          <span>{initialData ? 'Update Purchase Record' : 'Execute Purchase'}</span>
        </button>
      </div>
    </form>
  );
};

export default PurchaseForm;
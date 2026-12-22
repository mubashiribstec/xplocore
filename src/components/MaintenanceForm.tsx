
import React, { useEffect, useState } from 'react';
import { InventoryItem } from '../types.ts';
import { apiService } from '../api.ts';
import { SubmitButton } from './ui.tsx';

const FALLBACK_ISSUE_TYPES = [
  'Hardware Failure', 'Physical Damage', 'Software Corruption', 'Screen Damage', 'Battery Issue'
];

interface MaintenanceFormProps {
  items: InventoryItem[];
  onSubmit: (log: any) => void;
  initialData?: any;
  currencySymbol?: string;
  busy?: boolean;
}

const MaintenanceForm: React.FC<MaintenanceFormProps> = ({ items, onSubmit, initialData, currencySymbol = 'Rs.', busy }) => {
  const [issueTypes, setIssueTypes] = useState<string[]>(FALLBACK_ISSUE_TYPES);
  useEffect(() => {
    apiService.getLookups('ISSUE_TYPE').then(rows => {
      const vals = (rows || []).map(r => r.value).filter(Boolean);
      if (vals.length) setIssueTypes(vals);
    }).catch(() => {});
  }, []);
  const [formData, setFormData] = useState({
    itemId:       initialData?.itemId       || '',
    issueType:    initialData?.issueType    || 'Hardware Failure',
    description:  initialData?.description  || '',
    cost:         initialData?.cost         ?? 0,
    status:       initialData?.status       || 'OPEN',
    isRepairable: initialData?.isRepairable ?? true
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const { itemId, ...rest } = formData;
    // The asset of an existing ticket is fixed; the server sets the id and start date.
    onSubmit({
      ...rest,
      ...(initialData?.id ? {} : { itemId }),
      cost: Number(formData.cost) || 0,
      isRepairable: !!formData.isRepairable
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <label className="block space-y-2">
          <span className="text-xs font-bold text-slate-500 ml-1">Asset Reference</span>
          <select
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.itemId}
            onChange={(e) => setFormData({ ...formData, itemId: e.target.value })}
            required
            disabled={!!initialData?.id}
          >
            <option value="">Select Asset...</option>
            {initialData?.itemId && !items.some(i => i.id === initialData.itemId) && <option value={initialData.itemId}>{initialData.itemId}</option>}
            {items.map(i => (
              <option key={i.id} value={i.id}>{i.name}{i.serial ? ` (${i.serial})` : ''}</option>
            ))}
          </select>
        </label>
        <label className="block space-y-2">
          <span className="text-xs font-bold text-slate-500 ml-1">Issue Category</span>
          <select
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.issueType}
            onChange={(e) => setFormData({ ...formData, issueType: e.target.value })}
          >
            {issueTypes.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
      </div>

      <div className="p-5 bg-slate-50 rounded-2xl border border-slate-100 space-y-4">
         <div className="flex items-center justify-between">
            <div>
               <p className="text-xs font-bold text-slate-800">Repair Assessment</p>
               <p className="text-xs text-slate-600 text-sm">Is this asset fixable or should it be scrapped?</p>
            </div>
            <div className="flex bg-white p-1 rounded-xl border border-slate-200">
               <button
                  type="button"
                  onClick={() => setFormData({ ...formData, isRepairable: true, status: formData.status === 'SCRAPPED' ? 'OPEN' : formData.status })}
                  className={`px-4 py-2.5 rounded-lg text-sm font-bold transition ${formData.isRepairable ? 'bg-primary-600 text-white' : 'text-slate-500 hover:text-slate-600'}`}
               >
                  Repairable
               </button>
               <button
                  type="button"
                  onClick={() => setFormData({ ...formData, isRepairable: false, status: 'SCRAPPED' })}
                  className={`px-4 py-2.5 rounded-lg text-sm font-bold transition ${!formData.isRepairable ? 'bg-rose-600 text-white' : 'text-slate-500 hover:text-slate-600'}`}
               >
                  Non-Repairable
               </button>
            </div>
         </div>
      </div>

      <label className="block space-y-2">
        <span className="text-xs font-bold text-slate-500 ml-1">Issue Description</span>
        <textarea
          className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500 min-h-[100px]"
          value={formData.description}
          onChange={(e) => setFormData({ ...formData, description: e.target.value })}
          placeholder="Describe the damage or fault..."
          required
        />
      </label>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <label className="block space-y-2">
          <span className="text-xs font-bold text-slate-500 ml-1">Estimated Cost ({currencySymbol})</span>
          <input
            type="number"
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.cost}
            onChange={(e) => setFormData({ ...formData, cost: Number(e.target.value) })}
            min={0}
          />
        </label>
        <label className="block space-y-2">
          <span className="text-xs font-bold text-slate-500 ml-1">Ticket Status</span>
          <select
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.status}
            onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
          >
            <option value="OPEN">OPEN (Awaiting Action)</option>
            <option value="PENDING">PENDING (In Workshop)</option>
            <option value="FIXED">FIXED (Restored to Stock)</option>
            <option value="SCRAPPED">SCRAPPED (Non-Functional)</option>
          </select>
        </label>
      </div>

      <div className="pt-6 border-t border-slate-50">
        <SubmitButton busy={busy} tone={formData.isRepairable ? 'primary' : 'danger'} icon="fa-tools">{initialData?.id ? 'Save ticket' : 'Open ticket'}</SubmitButton>
      </div>
    </form>
  );
};

export default MaintenanceForm;

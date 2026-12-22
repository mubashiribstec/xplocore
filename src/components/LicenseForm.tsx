
import React, { useState } from 'react';
import { Supplier } from '../types.ts';
import { toYmd } from '../lib/dates.ts';
import { SubmitButton } from './ui.tsx';

interface LicenseFormProps {
  suppliers: Supplier[];
  onSubmit: (license: any) => void;
  initialData?: any;
  busy?: boolean;
}

const LicenseForm: React.FC<LicenseFormProps> = ({ suppliers, onSubmit, initialData, busy }) => {
  const [formData, setFormData] = useState({
    softwareName: initialData?.softwareName || '',
    keyString:    initialData?.keyString    || '',
    seatsTotal:   initialData?.seatsTotal   ?? 1,
    seatsUsed:    initialData?.seatsUsed    ?? 0,
    expiryDate:   toYmd(initialData?.expiryDate),
    supplier:     initialData?.supplier     || '',
    cost:         initialData?.cost         ?? 0
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      ...formData,
      expiryDate: formData.expiryDate || null,
      supplier: formData.supplier || null,
      seatsTotal: Number(formData.seatsTotal) || 0,
      seatsUsed:  Number(formData.seatsUsed)  || 0,
      cost:       Number(formData.cost)       || 0
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <label className="block space-y-2">
        <span className="text-xs font-bold text-slate-500 ml-1">Software Package</span>
        <input
          type="text"
          className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
          value={formData.softwareName}
          onChange={(e) => setFormData({ ...formData, softwareName: e.target.value })}
          placeholder="e.g. Adobe Creative Cloud"
          required
        />
      </label>

      <label className="block space-y-2">
        <span className="text-xs font-bold text-slate-500 ml-1">License / Product Key</span>
        <input
          type="text"
          className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500 font-mono"
          value={formData.keyString}
          onChange={(e) => setFormData({ ...formData, keyString: e.target.value })}
          placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
          required
        />
      </label>

      <div className="grid grid-cols-2 gap-6">
        <label className="block space-y-2">
          <span className="text-xs font-bold text-slate-500 ml-1">Total Seats</span>
          <input
            type="number"
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.seatsTotal}
            onChange={(e) => setFormData({ ...formData, seatsTotal: Number(e.target.value) })}
            min={1}
            required
          />
        </label>
        <label className="block space-y-2">
          <span className="text-xs font-bold text-slate-500 ml-1">Seats Assigned</span>
          <input
            type="number"
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.seatsUsed}
            onChange={(e) => setFormData({ ...formData, seatsUsed: Number(e.target.value) })}
            min={0}
            max={formData.seatsTotal}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-6">
        <label className="block space-y-2">
          <span className="text-xs font-bold text-slate-500 ml-1">Expiration Date</span>
          <input
            type="date"
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.expiryDate}
            onChange={(e) => setFormData({ ...formData, expiryDate: e.target.value })}
            required
          />
        </label>
        <label className="block space-y-2">
          <span className="text-xs font-bold text-slate-500 ml-1">Vendor / Supplier</span>
          <select
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.supplier}
            onChange={(e) => setFormData({ ...formData, supplier: e.target.value })}
          >
            <option value="">Direct / Internal</option>
            {suppliers.map(s => (
              <option key={s.id} value={s.name}>{s.name}</option>
            ))}
          </select>
        </label>
      </div>

      <label className="block space-y-2">
        <span className="text-xs font-bold text-slate-500 ml-1">Cost</span>
        <input
          type="number"
          step="0.01"
          className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
          value={formData.cost}
          onChange={(e) => setFormData({ ...formData, cost: Number(e.target.value) })}
          min={0}
        />
      </label>

      <div className="pt-6 border-t border-slate-50">
        <SubmitButton busy={busy} icon="fa-key">{initialData?.id ? 'Save licence' : 'Add licence'}</SubmitButton>
      </div>
    </form>
  );
};

export default LicenseForm;

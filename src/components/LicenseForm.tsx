
import React, { useState } from 'react';
import { Supplier } from '../types.ts';

interface LicenseFormProps {
  suppliers: Supplier[];
  onSubmit: (license: any) => void;
  initialData?: any;
}

const LicenseForm: React.FC<LicenseFormProps> = ({ suppliers, onSubmit, initialData }) => {
  const [formData, setFormData] = useState({
    softwareName: initialData?.softwareName || '',
    keyString:    initialData?.keyString    || '',
    seatsTotal:   initialData?.seatsTotal   ?? 1,
    seatsUsed:    initialData?.seatsUsed    ?? 0,
    expiryDate:   initialData?.expiryDate
      ? String(initialData.expiryDate).split('T')[0]
      : '',
    supplier:     initialData?.supplier     || '',
    cost:         initialData?.cost         ?? 0
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      ...formData,
      id: initialData?.id || `LIC-${Date.now()}`,
      seatsTotal: Number(formData.seatsTotal) || 0,
      seatsUsed:  Number(formData.seatsUsed)  || 0,
      cost:       Number(formData.cost)       || 0
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="space-y-2">
        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Software Package</label>
        <input
          type="text"
          className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
          value={formData.softwareName}
          onChange={(e) => setFormData({ ...formData, softwareName: e.target.value })}
          placeholder="e.g. Adobe Creative Cloud"
          required
        />
      </div>

      <div className="space-y-2">
        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">License / Product Key</label>
        <input
          type="text"
          className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500 font-mono"
          value={formData.keyString}
          onChange={(e) => setFormData({ ...formData, keyString: e.target.value })}
          placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
          required
        />
      </div>

      <div className="grid grid-cols-2 gap-6">
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Total Seats</label>
          <input
            type="number"
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.seatsTotal}
            onChange={(e) => setFormData({ ...formData, seatsTotal: Number(e.target.value) })}
            min={1}
            required
          />
        </div>
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Seats Assigned</label>
          <input
            type="number"
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.seatsUsed}
            onChange={(e) => setFormData({ ...formData, seatsUsed: Number(e.target.value) })}
            min={0}
            max={formData.seatsTotal}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-6">
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Expiration Date</label>
          <input
            type="date"
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.expiryDate}
            onChange={(e) => setFormData({ ...formData, expiryDate: e.target.value })}
            required
          />
        </div>
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Vendor / Supplier</label>
          <select
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
            value={formData.supplier}
            onChange={(e) => setFormData({ ...formData, supplier: e.target.value })}
          >
            <option value="">Direct / Internal</option>
            {suppliers.map(s => (
              <option key={s.id} value={s.name}>{s.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-2">
        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Cost</label>
        <input
          type="number"
          step="0.01"
          className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500"
          value={formData.cost}
          onChange={(e) => setFormData({ ...formData, cost: Number(e.target.value) })}
          min={0}
        />
      </div>

      <div className="pt-6 border-t border-slate-50">
        <button type="submit" className="w-full py-4 bg-primary-600 hover:bg-primary-700 text-white rounded-2xl font-bold transition shadow-lg shadow-primary-100 flex items-center justify-center gap-2">
          <i className="fas fa-key"></i>
          <span>Save License</span>
        </button>
      </div>
    </form>
  );
};

export default LicenseForm;

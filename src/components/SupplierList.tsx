
import React from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { Supplier } from '../types.ts';
import { apiService } from '../api.ts';

interface SupplierProps {
  suppliers: Supplier[];
  onAdd: () => void;
  onEdit?: (s: Supplier) => void;
  onUpdate?: () => void;
}

const SupplierList: React.FC<SupplierProps> = ({ suppliers, onAdd, onEdit, onUpdate }) => {

  const handleDelete = async (s: Supplier) => {
    if (!await confirmDialog({ title: 'Delete this supplier?', body: s.name, tone: 'danger', confirmLabel: 'Delete' })) return;
    try {
      await apiService.genericDelete('suppliers', s.id);
      toast.success('Supplier deleted');
      onUpdate?.();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 animate-fadeIn">
      {suppliers.map(s => (
        <div key={s.id} className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition group">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-12 h-12 bg-slate-100 rounded-2xl flex items-center justify-center text-slate-500 text-xl group-hover:bg-primary-600 group-hover:text-white transition">
              <i className="fas fa-truck"></i>
            </div>
            <div>
              <h4 className="font-bold text-slate-800 poppins">{s.name}</h4>
              <p className="text-xs text-slate-500 font-bold">ID: {String(s.id).padStart(3, '0')}</p>
            </div>
          </div>
          <div className="space-y-3 mb-6">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 text-sm">Contact:</span>
              <span className="text-slate-700 font-bold">{s.contact_person || '-'}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 text-sm">Phone:</span>
              <a href={s.phone ? `tel:${s.phone}` : undefined} className="text-slate-700 font-bold">{s.phone || '-'}</a>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 text-sm">Email:</span>
              <a href={s.email ? `mailto:${s.email}` : undefined} className="text-primary-600 font-bold hover:underline">{s.email || '-'}</a>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 text-sm">Vendor Rating:</span>
              <div className="flex gap-0.5 text-amber-700">
                {[...Array(5)].map((_, i) => (
                  <i key={i} className={`fas fa-star ${i >= (s.rating || 0) ? 'opacity-20' : ''}`}></i>
                ))}
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            {onEdit && (
              <button type="button" onClick={() => onEdit(s)} className="flex-1 py-2 bg-amber-50 text-amber-700 rounded-xl text-xs font-bold hover:bg-amber-100 transition border border-amber-100">
                <i className="fas fa-edit mr-1"></i> Edit
              </button>
            )}
            <button type="button" onClick={() => handleDelete(s)} className="flex-1 py-2 bg-rose-50 text-rose-700 rounded-xl text-xs font-bold hover:bg-rose-100 transition border border-rose-100">
              <i className="fas fa-trash-alt mr-1"></i> Delete
            </button>
          </div>
        </div>
      ))}

      <button type="button"
        onClick={onAdd}
        className="bg-slate-50 border-2 border-dashed border-slate-200 rounded-xl p-6 flex flex-col items-center justify-center gap-2 group hover:bg-white hover:border-primary-200 transition min-h-[200px]"
      >
        <div className="w-10 h-10 bg-slate-200 rounded-full flex items-center justify-center text-slate-500 group-hover:bg-primary-100 group-hover:text-primary-600 transition">
          <i className="fas fa-plus"></i>
        </div>
        <p className="text-xs font-bold text-slate-500 group-hover:text-primary-600 transition">Onboard New Supplier</p>
      </button>
    </div>
  );
};

export default SupplierList;


import React from 'react';
import toast from 'react-hot-toast';
import { License, Supplier } from '../types.ts';
import { apiService } from '../api.ts';

interface LicenseListProps {
  licenses: License[];
  suppliers: Supplier[];
  onAdd: () => void;
  onEdit?: (license: License) => void;
  onUpdate?: () => void;
}

const LicenseList: React.FC<LicenseListProps> = ({ licenses, suppliers, onAdd, onEdit, onUpdate }) => {

  const handleDelete = async (id: string | number) => {
    if (!window.confirm('Delete this license? This cannot be undone.')) return;
    try {
      await apiService.deleteLicense(id);
      toast.success('License deleted');
      onUpdate?.();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  const handleResetData = async () => {
    if (!window.confirm('SECURITY ALERT: Permanently delete ALL software license data?')) return;
    if (!window.confirm('Are you absolutely sure? This cannot be undone.')) return;
    try {
      await Promise.all(licenses.map(l => apiService.deleteLicense(l.id)));
      toast.success('Software inventory has been reset.');
      onUpdate?.();
    } catch (err: any) {
      toast.error('Error resetting data: ' + (err.message || err));
    }
  };

  const totalAssigned = licenses.reduce((acc, l) => acc + (Number(l.seatsUsed) || 0), 0);
  const totalSeats    = licenses.reduce((acc, l) => acc + (Number(l.seatsTotal) || 0), 0);

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
          <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-1">Total Licenses</h4>
          <p className="text-3xl font-bold text-slate-800">{licenses.length}</p>
        </div>
        <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
          <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-1">Seats Assigned</h4>
          <p className="text-3xl font-bold text-slate-800">{totalAssigned} / {totalSeats}</p>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-bold text-slate-800 poppins">Software Assets & Seats</h3>
          <div className="flex gap-3">
            <button
              onClick={handleResetData}
              disabled={licenses.length === 0}
              className="px-4 py-2 bg-rose-50 text-rose-600 border border-rose-100 rounded-xl text-xs font-bold hover:bg-rose-100 transition disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <i className="fas fa-trash-alt mr-2"></i>Reset Software Data
            </button>
            <button
              onClick={onAdd}
              className="px-4 py-2 bg-primary-600 text-white rounded-xl text-xs font-bold hover:bg-primary-700 transition shadow-md shadow-primary-100"
            >
              <i className="fas fa-plus mr-2"></i>Add License
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
                <th className="px-6 py-4">Software</th>
                <th className="px-6 py-4">Expiration</th>
                <th className="px-6 py-4">Utilization</th>
                <th className="px-6 py-4">Supplier</th>
                <th className="px-6 py-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {licenses.map(license => {
                const total = Number(license.seatsTotal) || 0;
                const used  = Number(license.seatsUsed)  || 0;
                const pct   = total > 0 ? (used / total) * 100 : 0;
                const keyMasked = license.keyString ? license.keyString.replace(/./g, '*') : '';
                return (
                  <tr key={license.id} className="hover:bg-slate-50 transition">
                    <td className="px-6 py-4">
                      <p className="text-xs font-bold text-slate-800">{license.softwareName}</p>
                      <p className="text-[9px] text-slate-400 font-mono">{keyMasked}</p>
                    </td>
                    <td className="px-6 py-4 text-xs text-slate-600">
                      {license.expiryDate ? String(license.expiryDate).split('T')[0] : '-'}
                    </td>
                    <td className="px-6 py-4">
                      <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden mb-1">
                        <div
                          className={`h-full rounded-full ${pct > 90 ? 'bg-rose-500' : 'bg-primary-500'}`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        ></div>
                      </div>
                      <p className="text-[10px] font-bold text-slate-500">{used} / {total} Seats</p>
                    </td>
                    <td className="px-6 py-4 text-xs font-medium text-slate-600">
                      {license.supplier || suppliers.find(s => s.name === license.supplier)?.name || 'Direct'}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <div className="flex justify-center gap-2">
                        {onEdit && (
                          <button onClick={() => onEdit(license)} className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100 transition flex items-center justify-center" title="Edit">
                            <i className="fas fa-edit text-xs"></i>
                          </button>
                        )}
                        <button onClick={() => handleDelete(license.id)} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white transition flex items-center justify-center" title="Delete">
                          <i className="fas fa-trash-alt text-xs"></i>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {licenses.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-6 py-20 text-center">
                    <div className="flex flex-col items-center gap-3 opacity-20">
                      <i className="fas fa-key text-4xl"></i>
                      <p className="text-sm font-bold uppercase tracking-widest">No licenses found</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default LicenseList;

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { ItemStatus, InventoryItem, Department, Movement } from '../types.ts';
import { apiService } from '../api.ts';

interface AssignmentFormProps {
  items: InventoryItem[];
  departments?: Department[];
  initialItem?: InventoryItem;
  onSubmit: () => void;  // signal parent to refresh; component handles both writes.
  onCancel?: () => void;
}

const AssignmentForm: React.FC<AssignmentFormProps> = ({ items, departments = [], initialItem, onSubmit, onCancel }) => {
  const availableItems = items.filter(
    i => i.status === ItemStatus.AVAILABLE || i.status === ItemStatus.BACKUP || i.id === initialItem?.id
  );

  const [selectedItemId, setSelectedItemId] = useState(initialItem?.id || '');
  const [employee, setEmployee] = useState('');
  const [department, setDepartment] = useState(departments[0]?.name || '');
  const [markInUse, setMarkInUse] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const fmt = (d: any) => {
    if (!d) return new Date().toISOString().split('T')[0];
    try { return new Date(d).toISOString().split('T')[0]; }
    catch { return new Date().toISOString().split('T')[0]; }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItemId || !employee || submitting) return;

    const originalItem = items.find(i => i.id === selectedItemId);
    if (!originalItem) return;

    const newStatus = markInUse ? ItemStatus.IN_USE : ItemStatus.ASSIGNED;
    const updatedItem: InventoryItem = {
      ...originalItem,
      status: newStatus,
      assignedTo: employee,
      department,
      location: department ? `${department} Area` : originalItem.location,
      assignmentDate: new Date().toISOString().split('T')[0],
      purchaseDate: fmt(originalItem.purchaseDate),
      warranty: fmt(originalItem.warranty)
    };

    const movement: Movement = {
      id: `MOV-${Date.now()}-${originalItem.id}`,
      date: new Date().toISOString().slice(0, 19).replace('T', ' '),
      item: originalItem.name,
      from: originalItem.location || originalItem.department || '-',
      to: department || employee,
      employee,
      department,
      status: newStatus
    };

    setSubmitting(true);
    try {
      await apiService.genericSave('items', updatedItem);
      await apiService.genericSave('movements', movement);
      toast.success(`Assigned ${originalItem.name} to ${employee}`);
      onSubmit();
    } catch (err: any) {
      toast.error(err.message || 'Assignment failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="space-y-4">
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Select Item</label>
          <select
            className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
            value={selectedItemId}
            onChange={e => setSelectedItemId(e.target.value)}
            required
          >
            <option value="">Select an available asset...</option>
            {availableItems.map(item => (
              <option key={item.id} value={item.id}>{item.name} ({item.serial})</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Employee Name</label>
            <input
              type="text"
              placeholder="e.g. John Smith"
              className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
              value={employee}
              onChange={e => setEmployee(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Department</label>
            <select
              className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
              value={department}
              onChange={e => setDepartment(e.target.value)}
            >
              <option value="">Unassigned</option>
              {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-3 p-4 bg-indigo-50 rounded-2xl border border-indigo-100">
          <input
            type="checkbox"
            id="markInUse"
            className="w-5 h-5 accent-indigo-600 cursor-pointer"
            checked={markInUse}
            onChange={e => setMarkInUse(e.target.checked)}
          />
          <label htmlFor="markInUse" className="text-sm font-bold text-indigo-900 cursor-pointer">
            Mark as "In Use" immediately
          </label>
        </div>
      </div>

      <div className="pt-6 border-t border-slate-50 flex gap-3">
        {onCancel && (
          <button type="button" onClick={onCancel} className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-bold">
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={!selectedItemId || !employee || submitting}
          className="flex-[2] py-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-2xl font-bold transition shadow-lg shadow-indigo-100 flex items-center justify-center gap-2"
        >
          {submitting ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-user-plus"></i><span>Complete Assignment</span></>}
        </button>
      </div>
    </form>
  );
};

export default AssignmentForm;

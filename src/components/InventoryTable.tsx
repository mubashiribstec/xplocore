
import { TableWrap, StatusBadge, usePaged } from './ui.tsx';
import React, { useMemo, useState } from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus, Employee } from '../types.ts';
import { apiService } from '../api.ts';
import ItemImage from './ItemImage.tsx';

interface InventoryTableProps {
  items: InventoryItem[];
  onUpdate: () => void;
  onEdit: (item: InventoryItem) => void;
  onView: (item: InventoryItem) => void;
  onAddAsset?: () => void;
  onAssign?: (item: InventoryItem) => void;
  onDispose?: (item: InventoryItem) => void;
  /** Take an assigned asset back into stock. */
  onReturn?: (item: InventoryItem) => void;
  /** Mark an ordered asset as arrived. */
  onReceive?: (item: InventoryItem) => void;
  onViewEmployee?: (emp: Employee) => void;
  /** inv.manage: add / edit / dispose / delete. */
  canManage?: boolean;
  /** inv.manage or inv.move: assign and return. */
  canMove?: boolean;
  currencySymbol?: string;
}

const InventoryTable: React.FC<InventoryTableProps> = ({
  items, onUpdate, onEdit, onView, onAddAsset, onAssign, onDispose, onReturn, onReceive, onViewEmployee,
  canManage = false, canMove = false, currencySymbol = 'Rs.'
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ItemStatus | ''>('');

  // Imported rows can have empty name / serial / status, so never call string
  // methods on them directly.
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(i => {
      if (filter !== '' && i.status !== filter) return false;
      if (!q) return true;
      return [i.name, i.serial, i.id, i.assignedTo, i.category, i.model, i.location, i.department].some(v => String(v ?? '').toLowerCase().includes(q));
    });
  }, [items, search, filter]);
  const paged = usePaged(filteredItems);

  const handleDelete = async (id: string) => {
    if (!await confirmDialog({ title: `Delete asset ${id}?`, body: 'It disappears from the register for good. To keep its history, use Sell / Scrap instead.', tone: 'danger', confirmLabel: 'Delete' })) return;
    try {
      await apiService.del('items', id);
      toast.success('Item deleted');
      onUpdate();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center gap-4">
        <div className="relative flex-1 w-full">
          <i className="fas fa-search absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"></i>
          <input 
            type="text" 
            placeholder="Search assets..." aria-label="Search assets..." 
            className={`w-full pl-12 pr-4 py-3 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 transition text-sm`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-3 w-full md:w-auto">
          <select aria-label="Status"
            className="px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm font-medium focus:outline-none"
            value={filter}
            onChange={(e) => setFilter(e.target.value as any)}
          >
            <option value="">All Statuses</option>
            {/* Fix: Cast Object.values to string[] to ensure s is recognized as string */}
            {(Object.values(ItemStatus) as string[]).map(s => (
              <option key={s} value={s}>{s.replace('-', ' ')}</option>
            ))}
          </select>
          {canManage && onAddAsset && (
            <button type="button" 
              onClick={onAddAsset} 
              className={`px-4 py-3 bg-primary-600 text-white rounded-xl hover:bg-primary-700 transition font-bold text-sm flex items-center gap-2 whitespace-nowrap`}
            >
              <i className="fas fa-plus"></i> New Asset
            </button>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <TableWrap>
          <table className="w-full text-left">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 text-xs font-bold">
                <th className="px-6 py-5">Asset</th>
                <th className="px-6 py-5">Status</th>
                <th className="px-6 py-5">Location</th>
                <th className="px-6 py-5">User</th>
                <th className="px-6 py-5 text-right">Cost</th>
                <th className="px-6 py-5 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.rows.map(item => (
                <tr key={item.id} className="hover:bg-slate-50/50 transition">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 bg-slate-100 rounded-xl flex items-center justify-center text-slate-500 overflow-hidden">
                        {item.image ? (
                          <ItemImage
                            itemId={item.id}
                            version={item.image}
                            className="w-full h-full object-cover"
                            alt={item.name}
                            fallback={<i className={`fas ${item.category === 'Computers' ? 'fa-laptop' : 'fa-box'}`}></i>}
                          />
                        ) : (
                          <i className={`fas ${item.category === 'Computers' ? 'fa-laptop' : 'fa-box'}`}></i>
                        )}
                      </div>
                      <div>
                        <p className="text-sm font-bold text-slate-800">{item.name}</p>
                        <p className="text-xs font-semibold text-slate-500">{item.id}{item.serial ? ` • ${item.serial}` : ''}{item.is_kit ? ' • KIT' : ''}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <StatusBadge status={item.status} />
                  </td>
                  <td className="px-6 py-4 text-xs font-bold text-slate-700">{item.location || 'N/A'}</td>
                  <td className="px-6 py-4">
                    <button type="button"
                      onClick={() => {
                        if (onViewEmployee && item.assignedTo && item.assignedTo !== '-') {
                          onViewEmployee({ name: item.assignedTo, department: item.department } as any);
                        }
                      }}
                      className={`text-xs font-bold text-left ${item.assignedTo && item.assignedTo !== '-' ? `text-primary-600 hover:underline` : 'text-slate-800'}`}
                    >
                      {item.assignedTo || '-'}
                    </button>
                    <p className="text-xs text-slate-500">{item.department || '-'}</p>
                  </td>
                  <td className="px-6 py-4 text-xs font-bold text-right text-slate-700">{currencySymbol} {Number(item.cost || 0).toLocaleString()}</td>
                  <td className="px-6 py-4">
                    <div className="flex items-center justify-center gap-2">
                      <button type="button"
                        onClick={() => onView(item)}
                        className={`w-8 h-8 rounded-lg bg-primary-50 text-primary-600 hover:bg-primary-100 transition flex items-center justify-center`}
                        title="View Details" aria-label="View Details"
                      >
                        <i className="fas fa-eye text-xs"></i>
                      </button>
                      {canManage && onReceive && item.status === ItemStatus.PURCHASED && (
                        <button type="button" onClick={() => onReceive(item)} className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition flex items-center justify-center" title="Receive into stock" aria-label="Receive into stock">
                          <i className="fas fa-box-open text-xs"></i>
                        </button>
                      )}
                      {canMove && onReturn && (item.status === ItemStatus.ASSIGNED || item.status === ItemStatus.IN_USE) && (
                        <button type="button" onClick={() => onReturn(item)} className="w-8 h-8 rounded-lg bg-cyan-50 text-cyan-600 hover:bg-cyan-100 transition flex items-center justify-center" title="Return to stock" aria-label="Return to stock">
                          <i className="fas fa-rotate-left text-xs"></i>
                        </button>
                      )}
                      {canMove && onAssign && (item.status === ItemStatus.AVAILABLE || item.status === ItemStatus.BACKUP) && (
                        <button type="button"
                          onClick={() => onAssign(item)}
                          className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition flex items-center justify-center"
                          title="Assign" aria-label="Assign"
                        >
                          <i className="fas fa-user-plus text-xs"></i>
                        </button>
                      )}
                      {canManage && (
                      <button
                        type="button"
                        onClick={() => onEdit(item)}
                        className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 transition flex items-center justify-center"
                        title="Edit Asset" aria-label="Edit Asset"
                      >
                        <i className="fas fa-edit text-xs"></i>
                      </button>
                      )}
                      {canManage && onDispose && !item.is_kit && item.status !== ItemStatus.SOLD && item.status !== ItemStatus.SCRAPPED && (
                        <button type="button"
                          onClick={() => onDispose(item)}
                          className="w-8 h-8 rounded-lg bg-violet-50 text-violet-700 hover:bg-violet-100 transition flex items-center justify-center"
                          title="Dispose / Sell" aria-label="Dispose / Sell"
                        >
                          <i className="fas fa-tag text-xs"></i>
                        </button>
                      )}
                      {canManage && (
                      <button
                        type="button"
                        onClick={() => handleDelete(item.id)}
                        className="w-8 h-8 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 transition flex items-center justify-center"
                        title="Delete Asset" aria-label="Delete Asset"
                      >
                        <i className="fas fa-trash text-xs"></i>
                      </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </div>
    </div>
  );
};

export default InventoryTable;

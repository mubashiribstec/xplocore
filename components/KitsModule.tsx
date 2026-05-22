
import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus, SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import Modal from './Modal.tsx';
import ItemImage from './ItemImage.tsx';
import { ymdLocal } from '../dateUtils.ts';

interface Props {
  items: InventoryItem[];
  settings: SystemSettings;
  themeColor?: string;
  onUpdate: () => void;
}

const KitsModule: React.FC<Props> = ({ items, settings, themeColor = 'indigo', onUpdate }) => {
  const currency = settings.currency_symbol || 'Rs.';
  const [createOpen, setCreateOpen] = useState(false);
  const [addingTo, setAddingTo] = useState<InventoryItem | null>(null);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  // Kits and their members.
  const { kits, kitsById, looseItems } = useMemo(() => {
    const kits = items.filter(i => i.is_kit);
    const kitsById = new Map<string, InventoryItem>(kits.map(k => [k.id, k]));
    const memberCount = new Map<string, number>();
    items.forEach(i => {
      if (i.kit_parent_id && kitsById.has(i.kit_parent_id)) {
        memberCount.set(i.kit_parent_id, (memberCount.get(i.kit_parent_id) || 0) + 1);
      }
    });
    // Items eligible to be added to a kit: not a kit themselves, not already in
    // one, not sold or scrapped.
    const looseItems = items.filter(i =>
      !i.is_kit && !i.kit_parent_id &&
      i.status !== ItemStatus.SOLD && i.status !== ItemStatus.SCRAPPED
    );
    return { kits, kitsById, looseItems };
  }, [items]);

  const childrenOf = (kitId: string) =>
    items.filter(i => i.kit_parent_id === kitId);

  const handleCreateKit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const id = `KIT-${Date.now()}`;
      const today = ymdLocal();
      await apiService.genericSave('items', {
        id,
        name: newName.trim(),
        category: 'Kit',
        serial: id,
        status: ItemStatus.AVAILABLE,
        location: '—',
        assignedTo: '-',
        department: '-',
        purchaseDate: today,
        warranty: today,
        cost: 0,
        is_kit: true
      });
      toast.success('Kit created');
      setNewName('');
      setCreateOpen(false);
      onUpdate();
    } catch (err: any) {
      toast.error(err.message || 'Create failed');
    } finally { setBusy(false); }
  };

  const handleAddMember = async (kit: InventoryItem, member: InventoryItem) => {
    setBusy(true);
    try {
      await apiService.genericSave('items', { ...member, kit_parent_id: kit.id });
      toast.success(`Added ${member.name} to ${kit.name}`);
      setAddingTo(null);
      onUpdate();
    } catch (err: any) {
      toast.error(err.message || 'Add failed');
    } finally { setBusy(false); }
  };

  const handleRemoveMember = async (member: InventoryItem) => {
    if (!window.confirm(`Detach "${member.name}" from this kit?`)) return;
    try {
      await apiService.genericSave('items', { ...member, kit_parent_id: null });
      toast.success('Member detached');
      onUpdate();
    } catch (err: any) {
      toast.error(err.message || 'Detach failed');
    }
  };

  const handleDeleteKit = async (kit: InventoryItem) => {
    const memberCount = childrenOf(kit.id).length;
    const msg = memberCount > 0
      ? `Delete kit "${kit.name}"? Its ${memberCount} member(s) will be detached (not deleted).`
      : `Delete kit "${kit.name}"?`;
    if (!window.confirm(msg)) return;
    try {
      await apiService.genericDelete('items', kit.id);
      toast.success('Kit deleted');
      onUpdate();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <div className={`w-16 h-16 bg-${themeColor}-50 text-${themeColor}-600 rounded-2xl flex items-center justify-center text-3xl border border-${themeColor}-100`}>
            <i className="fas fa-cubes-stacked"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">Asset Kits</h3>
            <p className="text-slate-500 font-medium">Bundle related assets (e.g. laptop + charger + bag).</p>
          </div>
        </div>
        <button
          onClick={() => setCreateOpen(true)}
          className={`px-6 py-3 bg-${themeColor}-600 text-white rounded-2xl font-bold text-sm hover:bg-${themeColor}-700 shadow-lg shadow-${themeColor}-100 transition`}
        >
          <i className="fas fa-plus mr-2"></i> Create kit
        </button>
      </div>

      {kits.length === 0 ? (
        <div className="p-16 bg-white rounded-3xl border border-slate-100 text-center flex flex-col items-center gap-4">
          <div className="w-20 h-20 bg-slate-50 text-slate-300 rounded-full flex items-center justify-center text-3xl">
            <i className="fas fa-cubes-stacked"></i>
          </div>
          <p className="text-sm font-bold text-slate-500 uppercase tracking-widest">No kits yet</p>
          <p className="text-xs text-slate-400 max-w-md">
            Create a kit to group items that are usually issued together — the kit
            keeps an aggregated cost view and lets you track members.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {kits.map(kit => {
            const members = childrenOf(kit.id);
            const totalCost = members.reduce((acc, m) => acc + (Number(m.cost) || 0), 0);
            return (
              <div key={kit.id} className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
                <div className="p-6 border-b border-slate-50 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className={`w-12 h-12 bg-${themeColor}-50 text-${themeColor}-600 rounded-2xl flex items-center justify-center text-lg shrink-0`}>
                      <i className="fas fa-cubes-stacked"></i>
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold text-slate-800 truncate">{kit.name}</h4>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{kit.id}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{members.length} member(s)</p>
                    <p className="text-sm font-black text-slate-800">{currency} {totalCost.toLocaleString()}</p>
                  </div>
                </div>
                <div className="divide-y divide-slate-50 max-h-72 overflow-y-auto">
                  {members.length === 0 ? (
                    <p className="text-xs text-slate-400 italic text-center py-6">No members yet.</p>
                  ) : members.map(m => (
                    <div key={m.id} className="px-6 py-3 flex items-center justify-between gap-3 hover:bg-slate-50">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 bg-slate-50 rounded-lg overflow-hidden flex items-center justify-center text-slate-400">
                          {m.image ? (
                            <ItemImage itemId={m.id} version={m.image} className="w-full h-full object-cover" fallback={<i className="fas fa-box text-xs"></i>} />
                          ) : (
                            <i className="fas fa-box text-xs"></i>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 truncate">{m.name}</p>
                          <p className="text-[10px] text-slate-400">{m.serial} · {String(m.status).replace('-', ' ')}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-bold text-slate-600">{currency} {Number(m.cost || 0).toLocaleString()}</span>
                        <button
                          onClick={() => handleRemoveMember(m)}
                          className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 text-xs"
                          title="Remove from kit"
                        >
                          <i className="fas fa-unlink"></i>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="px-6 py-3 bg-slate-50 flex justify-end gap-2">
                  <button
                    onClick={() => setAddingTo(kit)}
                    className="px-3 py-1.5 bg-indigo-50 text-indigo-600 rounded-lg text-[10px] font-bold uppercase border border-indigo-100 hover:bg-indigo-100"
                  >
                    <i className="fas fa-plus mr-1"></i> Add member
                  </button>
                  <button
                    onClick={() => handleDeleteKit(kit)}
                    className="px-3 py-1.5 bg-rose-50 text-rose-600 rounded-lg text-[10px] font-bold uppercase border border-rose-100 hover:bg-rose-100"
                  >
                    <i className="fas fa-trash-alt mr-1"></i> Delete kit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {createOpen && (
        <Modal title="Create kit" onClose={() => setCreateOpen(false)}>
          <form onSubmit={handleCreateKit} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Kit name</label>
              <input
                required
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="e.g. Onboarding laptop kit"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl"
              />
            </div>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
              <button type="submit" disabled={busy} className="flex-1 py-3 bg-indigo-600 text-white rounded-2xl font-bold disabled:opacity-50">
                {busy ? <i className="fas fa-spinner animate-spin"></i> : 'Create kit'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {addingTo && (
        <Modal title={`Add member to ${addingTo.name}`} onClose={() => setAddingTo(null)}>
          <div className="space-y-3">
            <p className="text-xs text-slate-500">Pick an asset that isn't already part of a kit:</p>
            <div className="max-h-72 overflow-y-auto space-y-2">
              {looseItems.length === 0 ? (
                <p className="text-xs text-slate-400 italic text-center py-6">No eligible assets.</p>
              ) : looseItems.map(m => (
                <button
                  key={m.id}
                  onClick={() => handleAddMember(addingTo, m)}
                  disabled={busy}
                  className="w-full p-3 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-between hover:bg-indigo-50/40 transition text-left disabled:opacity-50"
                >
                  <div>
                    <p className="text-xs font-bold text-slate-800">{m.name}</p>
                    <p className="text-[10px] text-slate-400">{m.id} · {m.category}</p>
                  </div>
                  <i className="fas fa-arrow-right text-slate-400"></i>
                </button>
              ))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default KitsModule;

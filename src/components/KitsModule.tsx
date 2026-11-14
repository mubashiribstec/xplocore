
import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus, SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import Modal from './Modal.tsx';
import ItemImage from './ItemImage.tsx';
import { ymdLocal } from '../lib/dates.ts';

interface Props {
  items: InventoryItem[];
  settings: SystemSettings;
  onUpdate: () => void;
  canManage?: boolean;
}

const KitsModule: React.FC<Props> = ({ items, settings, onUpdate, canManage = false }) => {
  const currency = settings.currency_symbol || 'Rs.';
  const [createOpen, setCreateOpen] = useState(false);
  const [addingTo, setAddingTo] = useState<InventoryItem | null>(null);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  // Kits and their members.
  const { kits, membersByKit, looseItems } = useMemo(() => {
    const kits = items.filter(i => i.is_kit && i.status !== ItemStatus.SOLD && i.status !== ItemStatus.SCRAPPED);
    const membersByKit = new Map<string, InventoryItem[]>();
    items.forEach(i => {
      if (i.kit_parent_id) membersByKit.set(i.kit_parent_id, [...(membersByKit.get(i.kit_parent_id) || []), i]);
    });
    // Items eligible to be added to a kit: not a kit themselves, not already in
    // one, not sold or scrapped.
    const looseItems = items.filter(i =>
      !i.is_kit && !i.kit_parent_id &&
      i.status !== ItemStatus.SOLD && i.status !== ItemStatus.SCRAPPED
    );
    return { kits, membersByKit, looseItems };
  }, [items]);

  const childrenOf = (kitId: string) => membersByKit.get(kitId) || [];

  const handleCreateKit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      // The server assigns the kit's id; a kit has no cost or warranty of its own.
      await apiService.create('items', {
        name: newName.trim(), category: 'Kit', status: ItemStatus.AVAILABLE,
        purchaseDate: ymdLocal(), cost: 0, is_kit: true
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
      await apiService.update('items', member.id, { kit_parent_id: kit.id });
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
      await apiService.update('items', member.id, { kit_parent_id: null });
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
          <div className={`w-16 h-16 bg-primary-50 text-primary-600 rounded-2xl flex items-center justify-center text-3xl border border-primary-100`}>
            <i className="fas fa-cubes-stacked"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">Asset Kits</h3>
            <p className="text-slate-500 font-medium">Bundle related assets (e.g. laptop + charger + bag).</p>
          </div>
        </div>
        <button
          type="button"
          hidden={!canManage}
          onClick={() => setCreateOpen(true)}
          className={`px-6 py-3 bg-primary-600 text-white rounded-2xl font-bold text-sm hover:bg-primary-700 shadow-lg shadow-primary-100 transition`}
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
                    <div className={`w-12 h-12 bg-primary-50 text-primary-600 rounded-2xl flex items-center justify-center text-lg shrink-0`}>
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
                          <p className="text-[10px] text-slate-400">{[m.serial, String(m.status || '').replace('-', ' ')].filter(Boolean).join(' · ')}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-bold text-slate-600">{currency} {Number(m.cost || 0).toLocaleString()}</span>
                        <button
                          type="button"
                          hidden={!canManage}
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
                <div className="px-6 py-3 bg-slate-50 flex justify-end gap-2" hidden={!canManage}>
                  <button
                    type="button"
                    onClick={() => setAddingTo(kit)}
                    className="px-3 py-1.5 bg-primary-50 text-primary-600 rounded-lg text-[10px] font-bold uppercase border border-primary-100 hover:bg-primary-100"
                  >
                    <i className="fas fa-plus mr-1"></i> Add member
                  </button>
                  <button
                    type="button"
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
              <button type="submit" disabled={busy} className="flex-1 py-3 bg-primary-600 text-white rounded-2xl font-bold disabled:opacity-50">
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
                  className="w-full p-3 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-between hover:bg-primary-50/40 transition text-left disabled:opacity-50"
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

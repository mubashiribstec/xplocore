
import React, { useMemo, useState } from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus, PersonalBudget, Department, Supplier } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate } from '../lib/dates.ts';
import { money, TableWrap } from './ui.tsx';
import Modal from './Modal.tsx';
import PurchaseForm from './PurchaseForm.tsx';

interface PurchaseModuleProps {
    items: InventoryItem[];
    onUpdate: () => void;
    budgets: PersonalBudget[];
    departments: Department[];
    suppliers: Supplier[];
    currencySymbol?: string;
}

const PurchaseModule: React.FC<PurchaseModuleProps> = ({ items, onUpdate, budgets, departments, suppliers, currencySymbol = 'Rs.' }) => {
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [saving, setSaving] = useState(false);

    // Orders that have not arrived yet, newest first.
    const onOrder = useMemo(() => items
        .filter(i => i.status === ItemStatus.PURCHASED)
        .sort((a, b) => String(b.purchaseDate || '').localeCompare(String(a.purchaseDate || ''))), [items]);

    const handlePurchaseSubmit = async (newItem: Partial<InventoryItem>, batch?: { quantity: number; serials: string[] }) => {
        if (saving) return;
        setSaving(true);
        try {
            const order = { ...newItem, status: ItemStatus.PURCHASED };
            const res = batch ? await apiService.createItems(order, batch.quantity, batch.serials) : await apiService.create('items', order);
            toast.success(batch ? `Purchase of ${batch.quantity} items recorded` : 'Purchase recorded');
            if (res.warning) toast(res.warning, { icon: '⚠️', duration: 7000 });
            setIsModalOpen(false);
            onUpdate();
        } catch (err: any) {
            toast.error(err.message || 'Save failed');
        } finally { setSaving(false); }
    };

    const receive = async (item: InventoryItem) => {
        try {
            await apiService.receiveItem(item.id);
            toast.success(`${item.name} received into stock`);
            onUpdate();
        } catch (err: any) { toast.error(err.message || 'Could not receive the item'); }
    };

    // Ten chairs ordered together usually arrive together.
    const [receiving, setReceiving] = useState(false);
    const receiveAll = async (group: InventoryItem[]) => {
        if (!await confirmDialog({ title: `Receive all ${group.length} × ${group[0].name}?`, body: 'They go into stock.', confirmLabel: 'Receive all' })) return;
        setReceiving(true);
        let done = 0;
        try { for (const i of group) { await apiService.receiveItem(i.id); done++; } toast.success(`${done} items received into stock`); }
        catch (err: any) { toast.error(`${done} of ${group.length} received. ${err.message || ''}`); }
        finally { setReceiving(false); onUpdate(); }
    };
    const sameOrder = (i: InventoryItem) => onOrder.filter(o => o.name === i.name && o.supplier === i.supplier && o.purchaseDate === i.purchaseDate);

    return (
        <div className="space-y-6 animate-fadeIn">
            <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-6">
                    <div className="w-11 h-11 bg-violet-50 rounded-2xl flex items-center justify-center text-violet-700 text-lg border border-violet-100">
                        <i className="fas fa-shopping-cart"></i>
                    </div>
                    <div>
                        <p className="text-slate-600 text-sm">Manage new acquisitions and purchase orders</p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => setIsModalOpen(true)}
                    className="px-4 py-2.5 bg-violet-600 text-white rounded-xl font-bold text-sm hover:bg-violet-700 shadow-violet-100 transition flex items-center gap-2"
                >
                    <i className="fas fa-plus-circle"></i>
                    New Purchase Order
                </button>
            </div>

            <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
                <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                    <h3 className="font-bold text-slate-800 poppins">On order <span className="ml-2 text-xs font-bold text-slate-500 bg-slate-50 border border-slate-100 rounded-full px-2 py-0.5">{onOrder.length}</span></h3>
                    <p className="text-xs text-slate-500">Receive an order to put it into stock</p>
                </div>
                <TableWrap>
                    <table className="w-full text-left text-xs">
                        <thead><tr className="bg-slate-50 text-slate-500 text-xs font-bold">
                            <th className="px-6 py-4">Ordered</th><th className="px-6 py-4">Item</th><th className="px-6 py-4">Category</th>
                            <th className="px-6 py-4">Supplier</th><th className="px-6 py-4 text-right">Cost</th><th className="px-6 py-4 text-center">Action</th>
                        </tr></thead>
                        <tbody className="divide-y divide-slate-50">
                            {onOrder.map((i, idx) => (
                                <tr key={i.id} className="hover:bg-slate-50">
                                    <td className="px-6 py-4 text-slate-500">{formatDate(i.purchaseDate)}</td>
                                    <td className="px-6 py-4"><p className="font-bold text-slate-800">{i.name}</p><p className="text-xs text-slate-500">{i.id}</p></td>
                                    <td className="px-6 py-4">{i.category || '-'}</td>
                                    <td className="px-6 py-4">{i.supplier || '-'}</td>
                                    <td className="px-6 py-4 text-right font-bold">{money(i.cost, currencySymbol)}</td>
                                    <td className="px-6 py-4 text-center">
                                        <button type="button" onClick={() => receive(i)} className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold hover:bg-emerald-700 hover:text-white transition">
                                            <i className="fas fa-box-open mr-1"></i> Receive
                                        </button>
                                        {sameOrder(i).length > 1 && onOrder.findIndex(o => o.id === sameOrder(i)[0].id) === idx && <button type="button" disabled={receiving} onClick={() => receiveAll(sameOrder(i))} className="block mx-auto mt-1 text-xs font-semibold text-primary-700 hover:underline">Receive all {sameOrder(i).length}</button>}
                                    </td>
                                </tr>
                            ))}
                            {onOrder.length === 0 && <tr><td colSpan={6} className="px-6 py-16 text-center text-slate-500 font-bold text-xs">Nothing on order</td></tr>}
                        </tbody>
                    </table>
                </TableWrap>
            </div>

            {isModalOpen && (
                <Modal title="New Purchase Order" onClose={() => setIsModalOpen(false)}>
                    <PurchaseForm
                        onSubmit={handlePurchaseSubmit}
                        suppliers={suppliers}
                        departments={departments}
                        budgets={budgets}
                        currencySymbol={currencySymbol}
                        busy={saving}
                    />
                </Modal>
            )}
        </div>
    );
};

export default PurchaseModule;

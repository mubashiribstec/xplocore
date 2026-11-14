
import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus, PersonalBudget, Department, Supplier } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate } from '../lib/dates.ts';
import { money } from './ui.tsx';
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

    const handlePurchaseSubmit = async (newItem: Partial<InventoryItem>) => {
        if (saving) return;
        setSaving(true);
        try {
            const res = await apiService.create('items', { ...newItem, status: ItemStatus.PURCHASED });
            toast.success(`Purchase ${res.id} recorded`);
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

    return (
        <div className="space-y-6 animate-fadeIn">
            <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-6">
                    <div className="w-16 h-16 bg-violet-50 rounded-2xl flex items-center justify-center text-violet-600 text-3xl border border-violet-100">
                        <i className="fas fa-shopping-cart"></i>
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-slate-800 poppins">Procurement & Purchases</h3>
                        <p className="text-slate-500 font-medium">Manage new acquisitions and purchase orders</p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => setIsModalOpen(true)}
                    className="px-8 py-4 bg-violet-600 text-white rounded-2xl font-bold hover:bg-violet-700 shadow-lg shadow-violet-100 transition flex items-center gap-2"
                >
                    <i className="fas fa-plus-circle"></i>
                    New Purchase Order
                </button>
            </div>

            <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
                <div className="p-6 border-b border-slate-100 flex items-center justify-between">
                    <h3 className="font-bold text-slate-800 poppins">On order <span className="ml-2 text-[10px] font-bold text-slate-400 bg-slate-50 border border-slate-100 rounded-full px-2 py-0.5">{onOrder.length}</span></h3>
                    <p className="text-xs text-slate-400">Receive an order to put it into stock</p>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                        <thead><tr className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
                            <th className="px-6 py-4">Ordered</th><th className="px-6 py-4">Item</th><th className="px-6 py-4">Category</th>
                            <th className="px-6 py-4">Supplier</th><th className="px-6 py-4 text-right">Cost</th><th className="px-6 py-4 text-center">Action</th>
                        </tr></thead>
                        <tbody className="divide-y divide-slate-50">
                            {onOrder.map(i => (
                                <tr key={i.id} className="hover:bg-slate-50">
                                    <td className="px-6 py-4 text-slate-500">{formatDate(i.purchaseDate)}</td>
                                    <td className="px-6 py-4"><p className="font-bold text-slate-800">{i.name}</p><p className="text-[10px] text-slate-400">{i.id}</p></td>
                                    <td className="px-6 py-4">{i.category || '-'}</td>
                                    <td className="px-6 py-4">{i.supplier || '-'}</td>
                                    <td className="px-6 py-4 text-right font-bold">{money(i.cost, currencySymbol)}</td>
                                    <td className="px-6 py-4 text-center">
                                        <button type="button" onClick={() => receive(i)} className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold hover:bg-emerald-600 hover:text-white transition">
                                            <i className="fas fa-box-open mr-1"></i> Receive
                                        </button>
                                    </td>
                                </tr>
                            ))}
                            {onOrder.length === 0 && <tr><td colSpan={6} className="px-6 py-16 text-center text-slate-300 font-bold uppercase tracking-widest text-xs">Nothing on order</td></tr>}
                        </tbody>
                    </table>
                </div>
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

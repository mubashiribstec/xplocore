
import React, { useState } from 'react';
import { InventoryItem, ItemStatus } from '../types.ts';

interface SaleFormProps {
    item?: InventoryItem; // The item being sold
    onSubmit: (data: any) => void;
    currencySymbol?: string;
}

const SaleForm: React.FC<SaleFormProps> = ({ item, onSubmit, currencySymbol = 'Rs.' }) => {
    const [formData, setFormData] = useState({
        salePrice: '',
        buyerName: '',
        buyerContact: '',
        notes: '',
        saleDate: new Date().toISOString().split('T')[0]
    });

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!item) return;

        // Construct the data to pass back
        const saleData = {
            ...item,
            status: ItemStatus.SOLD,
            salePrice: parseFloat(formData.salePrice),
            buyerName: formData.buyerName,
            buyerContact: formData.buyerContact,
            saleDate: formData.saleDate,
            notes: formData.notes
        };
        onSubmit(saleData);
    };

    if (!item) return <div>No item selected for sale.</div>;

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100 mb-6">
                <h4 className="font-bold text-amber-800 text-sm mb-1">Selling Asset: {item.name}</h4>
                <p className="text-xs text-amber-600">Serial: {item.serial} | Current Status: {item.status}</p>
            </div>

            <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Sale Price ({currencySymbol})</label>
                    <input
                        type="number"
                        required
                        className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-black text-xl text-amber-600"
                        value={formData.salePrice}
                        onChange={e => setFormData({ ...formData, salePrice: e.target.value })}
                        placeholder="0.00"
                    />
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Sale Date</label>
                    <input
                        type="date"
                        required
                        className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold"
                        value={formData.saleDate}
                        onChange={e => setFormData({ ...formData, saleDate: e.target.value })}
                    />
                </div>
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Buyer Name</label>
                <input
                    required
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold"
                    value={formData.buyerName}
                    onChange={e => setFormData({ ...formData, buyerName: e.target.value })}
                    placeholder="Company or Person Name"
                />
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Buyer Contact / Details</label>
                <input
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold"
                    value={formData.buyerContact}
                    onChange={e => setFormData({ ...formData, buyerContact: e.target.value })}
                    placeholder="Phone, Address, etc."
                />
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Notes</label>
                <textarea
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-amber-500 font-bold min-h-[100px]"
                    value={formData.notes}
                    onChange={e => setFormData({ ...formData, notes: e.target.value })}
                    placeholder="Reason for sale, conditions..."
                />
            </div>

            <button type="submit" className="w-full py-5 bg-amber-600 text-white rounded-[2rem] font-bold shadow-xl shadow-amber-100 hover:bg-amber-700 transition flex items-center justify-center gap-2 text-lg">
                <i className="fas fa-hand-holding-usd"></i>
                Confirm Sale
            </button>
        </form>
    );
};

export default SaleForm;

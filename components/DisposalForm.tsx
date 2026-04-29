
import React, { useState } from 'react';
import { InventoryItem } from '../types.ts';

interface DisposalFormProps {
    item: InventoryItem;
    onDispose: (data: { status: string; notes: string; salePrice?: number }) => void;
    onCancel: () => void;
}

const DisposalForm: React.FC<DisposalFormProps> = ({ item, onDispose, onCancel }) => {
    const [method, setMethod] = useState<'SELL' | 'SCRAP'>('SELL');
    const [salePrice, setSalePrice] = useState<string>('');
    const [notes, setNotes] = useState('');

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onDispose({
            status: method === 'SELL' ? 'SOLD' : 'SCRAPPED',
            notes: method === 'SELL'
                ? `Sold for ${salePrice}. ${notes}`
                : `Scrapped. ${notes}`,
            salePrice: method === 'SELL' ? parseFloat(salePrice) : 0
        });
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 mb-6">
                <p className="text-xs text-slate-400 font-bold uppercase tracking-wider mb-1">Asset to Dispose</p>
                <p className="text-lg font-bold text-slate-800">{item.name}</p>
                <p className="text-sm text-slate-500 font-mono">{item.serial}</p>
            </div>

            <div className="flex gap-4 p-1 bg-slate-100 rounded-xl">
                <button
                    type="button"
                    onClick={() => setMethod('SELL')}
                    className={`flex-1 py-3 rounded-lg font-bold text-sm transition ${method === 'SELL' ? 'bg-white text-emerald-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                >
                    Sell Asset
                </button>
                <button
                    type="button"
                    onClick={() => setMethod('SCRAP')}
                    className={`flex-1 py-3 rounded-lg font-bold text-sm transition ${method === 'SCRAP' ? 'bg-white text-rose-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                >
                    Scrap / Dispose
                </button>
            </div>

            {method === 'SELL' && (
                <div className="space-y-2 animate-fadeIn">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Sale Price (PKR)</label>
                    <input
                        type="number"
                        required
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none transition font-mono font-bold text-lg"
                        value={salePrice}
                        onChange={e => setSalePrice(e.target.value)}
                        placeholder="0.00"
                    />
                </div>
            )}

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">
                    {method === 'SELL' ? 'Buyer Details / Remarks' : 'Reason for Scrapping'}
                </label>
                <textarea
                    required
                    className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
                    rows={3}
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    placeholder={method === 'SELL' ? "Buyer Name, Contact, Invoice #..." : "Faulty beyond repair, obsolete, etc..."}
                />
            </div>

            <div className="flex gap-4">
                <button
                    type="button"
                    onClick={onCancel}
                    className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-bold hover:bg-slate-200 transition"
                >
                    Cancel
                </button>
                <button
                    type="submit"
                    className={`flex-1 py-4 text-white rounded-2xl font-bold transition shadow-lg flex items-center justify-center gap-2 ${method === 'SELL' ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-100' : 'bg-rose-600 hover:bg-rose-700 shadow-rose-100'}`}
                >
                    <i className={`fas ${method === 'SELL' ? 'fa-money-bill-wave' : 'fa-trash'}`}></i>
                    <span>Confirm {method === 'SELL' ? 'Sale' : 'Disposal'}</span>
                </button>
            </div>
        </form>
    );
};

export default DisposalForm;

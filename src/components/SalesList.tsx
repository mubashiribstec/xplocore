import { usePaged } from './ui.tsx';
import { formatDate } from '../lib/dates.ts';
import React from 'react';
import { InventoryItem, ItemStatus } from '../types.ts';

interface SalesListProps {
    items: InventoryItem[];
    currencySymbol?: string;
}

const SalesList: React.FC<SalesListProps> = ({ items, currencySymbol = 'Rs.' }) => {
    // Determine sold items, assuming they might store sale data in the item object itself or extended properties.
    // Based on SaleForm, we are adding sale_price, buyer_name etc to the item.
    // So we just filter by status SOLD.
    const soldItems = items.filter(i => i.status === ItemStatus.SOLD)
        .sort((a, b) => String(b.saleDate || '').localeCompare(String(a.saleDate || '')));
    const paged = usePaged(soldItems);

    return (
        <div className="space-y-6 animate-fadeIn">
            <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-6">
                    <div className="w-11 h-11 bg-amber-50 rounded-2xl flex items-center justify-center text-amber-700 text-lg border border-amber-100">
                        <i className="fas fa-tags"></i>
                    </div>
                    <div>
                        <p className="text-slate-600 text-sm">Record of all sold or disposed assets</p>
                    </div>
                </div>
                <div className="bg-amber-50 px-6 py-3 rounded-2xl border border-amber-100">
                    <p className="text-xs font-bold text-amber-700">Total Sales Revenue</p>
                    <p className="text-xl font-bold text-amber-700">{currencySymbol} {soldItems.reduce((acc, i) => acc + (Number(i.salePrice) || 0), 0).toLocaleString()}</p>
                </div>
            </div>

            <div className="overflow-hidden bg-white rounded-2xl border border-slate-100 shadow-sm">
                <table className="w-full text-left">
                    <thead>
                        <tr className="bg-slate-50 text-slate-500 text-xs font-bold border-b border-slate-100">
                            <th className="px-6 py-4">Date</th>
                            <th className="px-6 py-4">Asset Name</th>
                            <th className="px-6 py-4">Serial</th>
                            <th className="px-6 py-4">Buyer</th>
                            <th className="px-6 py-4 text-right">Sale Price</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                        {paged.rows.map(item => (
                            <tr key={item.id} className="hover:bg-slate-50 transition">
                                <td className="px-6 py-4 text-xs font-bold text-slate-800">{formatDate(item.saleDate)}</td>
                                <td className="px-6 py-4 text-xs font-medium text-slate-700">{item.name}</td>
                                <td className="px-6 py-4 text-xs font-mono text-slate-500">{item.serial}</td>
                                <td className="px-6 py-4 text-xs text-slate-600">
                                    <div className="font-bold">{item.buyerName}</div>
                                    <div className="text-xs text-slate-500">{item.buyerContact}</div>
                                </td>
                                <td className="px-6 py-4 text-right text-xs font-bold text-emerald-700">
                                    {currencySymbol} {Number(item.salePrice || 0).toLocaleString()}
                                </td>
                            </tr>
                        ))}
                        {soldItems.length === 0 && (
                            <tr>
                                <td colSpan={5} className="py-12 text-center text-slate-500 text-sm">No sales records found.</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        {paged.pager}
        </div>
    );
};

export default SalesList;


import React, { useMemo } from 'react';
import { InventoryItem, ItemStatus, Supplier, SystemSettings } from '../types.ts';
import { isActiveAsset, isInStock } from '../lib/stock.ts';

interface Props {
  items: InventoryItem[];
  suppliers: Supplier[];
  settings: SystemSettings;
  /** Pre-fill PurchaseForm for the chosen category. */
  onCreatePurchase: (seed: Partial<InventoryItem>) => void;
}

interface Suggestion {
  category: string;
  available: number;
  threshold: number;
  shortBy: number;
  suggestedQty: number;
  /** Units already ordered but not yet received. */
  onOrder: number;
  topSupplier?: string;
  unitCost: number;
  totalCost: number;
}

const ReorderSuggestions: React.FC<Props> = ({ items, settings, onCreatePurchase }) => {
  const currency = settings.currency_symbol || 'Rs.';

  const suggestions = useMemo<Suggestion[]>(() => {
    // Bucket items by category, only counting items that are still in stock
    // as "available" (AVAILABLE or BACKUP).
    type Bucket = {
      threshold: number;
      available: number;
      totalSeen: number;
      onOrder: number;
      costSum: number;
      costCount: number;
      supplierCount: Map<string, number>;
    };
    const byCat = new Map<string, Bucket>();
    items.forEach(i => {
      if (!isActiveAsset(i)) return;                 // same rule as the dashboard and the sidebar badge
      const cat = i.category || 'Uncategorised';
      const slot = byCat.get(cat) || {
        threshold: 0, available: 0, totalSeen: 0, onOrder: 0, costSum: 0, costCount: 0,
        supplierCount: new Map()
      };
      slot.threshold = Math.max(slot.threshold, Number(i.low_stock_threshold) || 0);
      slot.totalSeen++;
      if (isInStock(i)) slot.available++;
      if (i.status === ItemStatus.PURCHASED) slot.onOrder++;
      const c = Number(i.cost) || 0;
      if (c > 0) { slot.costSum += c; slot.costCount++; }
      const sup = (i as any).supplier as string | undefined;
      if (sup) slot.supplierCount.set(sup, (slot.supplierCount.get(sup) || 0) + 1);
      byCat.set(cat, slot);
    });

    const out: Suggestion[] = [];
    byCat.forEach((b, category) => {
      if (b.threshold <= 0 || b.available > b.threshold) return;
      const shortBy = Math.max(0, b.threshold - b.available);
      // Suggest enough to reach 2× the threshold (round up). Tunable.
      const suggestedQty = Math.max(0, b.threshold * 2 - b.available - b.onOrder);
      const unitCost = b.costCount > 0 ? Math.round(b.costSum / b.costCount) : 0;
      let topSupplier: string | undefined;
      let topCount = 0;
      b.supplierCount.forEach((n, name) => {
        if (n > topCount) { topCount = n; topSupplier = name; }
      });
      out.push({
        category, available: b.available, threshold: b.threshold,
        shortBy, suggestedQty, onOrder: b.onOrder,
        topSupplier, unitCost,
        totalCost: unitCost * suggestedQty
      });
    });
    return out.sort((a, b) => b.shortBy - a.shortBy || a.category.localeCompare(b.category));
  }, [items]);

  const totalCost = suggestions.reduce((acc, s) => acc + s.totalCost, 0);

  const handleCreate = (s: Suggestion) => {
    onCreatePurchase({
      category: s.category,
      cost: s.unitCost,
      supplier: s.topSupplier,
      low_stock_threshold: s.threshold
    } as any);
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <div className={`w-16 h-16 bg-primary-50 text-primary-600 rounded-2xl flex items-center justify-center text-3xl border border-primary-100`}>
            <i className="fas fa-cart-plus"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">Reorder Suggestions</h3>
            <p className="text-slate-500 font-medium">
              Categories whose available stock has fallen to or below the configured threshold.
            </p>
          </div>
        </div>
        {suggestions.length > 0 && (
          <div className="bg-amber-50 px-6 py-3 rounded-2xl border border-amber-100">
            <p className="text-xs font-bold text-amber-500 uppercase tracking-wider">Estimated total to restock</p>
            <p className="text-xl font-black text-amber-700">{currency} {totalCost.toLocaleString()}</p>
          </div>
        )}
      </div>

      {suggestions.length === 0 ? (
        <div className="p-16 bg-white rounded-3xl border border-slate-100 text-center flex flex-col items-center gap-4">
          <div className="w-20 h-20 bg-emerald-50 text-emerald-500 rounded-full flex items-center justify-center text-3xl">
            <i className="fas fa-check-double"></i>
          </div>
          <p className="text-sm font-bold text-slate-500 uppercase tracking-widest">Stock levels healthy</p>
          <p className="text-xs text-slate-400 max-w-md">
            Set a <strong>Low-stock alert</strong> threshold on individual items (in the Purchase
            form) so reorder suggestions appear here once stock falls.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
                <th className="px-6 py-4">Category</th>
                <th className="px-6 py-4 text-right">Available / Threshold</th>
                <th className="px-6 py-4 text-right">Short by</th>
                <th className="px-6 py-4 text-right">Suggested qty</th>
                <th className="px-6 py-4">Top supplier</th>
                <th className="px-6 py-4 text-right">Unit cost</th>
                <th className="px-6 py-4 text-right">Total</th>
                <th className="px-6 py-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {suggestions.map(s => (
                <tr key={s.category} className="hover:bg-slate-50/50 transition">
                  <td className="px-6 py-4 text-xs font-bold text-slate-800">{s.category}</td>
                  <td className="px-6 py-4 text-right text-xs font-bold text-slate-700">
                    <span className="text-rose-600">{s.available}</span>
                    <span className="text-slate-300"> / {s.threshold}</span>
                  </td>
                  <td className="px-6 py-4 text-right text-xs font-bold text-rose-600">{s.shortBy}</td>
                  <td className="px-6 py-4 text-right text-xs font-bold text-primary-600">
                    {s.suggestedQty}
                    {s.onOrder > 0 && <span className="block text-[10px] font-medium text-slate-400">{s.onOrder} already on order</span>}
                  </td>
                  <td className="px-6 py-4 text-xs font-medium text-slate-600">
                    {s.topSupplier || <span className="text-slate-300 italic">No history</span>}
                  </td>
                  <td className="px-6 py-4 text-right text-xs font-bold text-slate-700">
                    {s.unitCost > 0 ? `${currency} ${s.unitCost.toLocaleString()}` : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="px-6 py-4 text-right text-xs font-black text-slate-800">
                    {s.totalCost > 0 ? `${currency} ${s.totalCost.toLocaleString()}` : '—'}
                  </td>
                  <td className="px-6 py-4 text-center">
                    <button
                      type="button"
                      disabled={s.suggestedQty === 0}
                      onClick={() => handleCreate(s)}
                      className={`px-3 py-1.5 bg-primary-600 text-white rounded-lg text-[10px] font-bold uppercase tracking-wider hover:bg-primary-700 transition disabled:opacity-40`}
                    >
                      <i className="fas fa-plus mr-1"></i> Create PO
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default ReorderSuggestions;

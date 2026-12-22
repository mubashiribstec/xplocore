import { confirmDialog } from './Confirm.tsx';
import React, { useState } from 'react';
import { InventoryItem } from '../types.ts';
import { todayYmd } from '../lib/dates.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { Field, SubmitButton, inputCls, money } from './ui.tsx';

export interface DisposeBody { mode: 'SOLD' | 'SCRAPPED'; salePrice?: number; buyerName?: string; buyerContact?: string; saleDate?: string; note?: string }

interface SaleFormProps {
  item?: InventoryItem;
  onSubmit: (body: DisposeBody) => Promise<unknown>;
  currencySymbol?: string;
}

/** Sell or scrap an asset. Both are final: the asset leaves the register. */
const SaleForm: React.FC<SaleFormProps> = ({ item, onSubmit, currencySymbol = 'Rs.' }) => {
  const [mode, setMode] = useState<'SOLD' | 'SCRAPPED'>('SOLD');
  const [f, setF] = useState({ salePrice: '', buyerName: '', buyerContact: '', note: '', saleDate: todayYmd() });

  const [submit, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) return;
    const what = mode === 'SOLD' ? `Sell "${item.name}" to ${f.buyerName} for ${money(f.salePrice, currencySymbol)}?` : `Scrap "${item.name}"?`;
    if (!await confirmDialog({ title: what, body: 'This removes it from the active register and cannot be undone.', tone: 'danger' })) return;
    await onSubmit(mode === 'SOLD'
      ? { mode, salePrice: Number(f.salePrice) || 0, buyerName: f.buyerName.trim(), buyerContact: f.buyerContact.trim(), saleDate: f.saleDate, note: f.note }
      : { mode, note: f.note });
  });

  if (!item) return <p className="text-sm text-slate-500">No asset selected.</p>;

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 text-sm">
        <p className="font-bold text-slate-800">{item.name}</p>
        <p className="text-xs text-slate-500">{item.id}{item.serial ? ` · ${item.serial}` : ''} · bought for {money(item.cost, currencySymbol)}{item.assignedTo ? ` · currently with ${item.assignedTo}` : ''}</p>
      </div>
      <div className="flex gap-2 bg-slate-100 p-1 rounded-xl w-fit">
        {(['SOLD', 'SCRAPPED'] as const).map(m => (
          <button key={m} type="button" onClick={() => setMode(m)} className={`px-4 py-2.5 rounded-lg text-sm font-bold transition ${mode === m ? (m === 'SOLD' ? 'bg-primary-600 text-white' : 'bg-rose-600 text-white') : 'text-slate-500'}`}>
            {m === 'SOLD' ? 'Sell' : 'Scrap'}
          </button>
        ))}
      </div>
      {mode === 'SOLD' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Field label={`Sale price (${currencySymbol})`}><input required type="number" min={0} step="0.01" className={inputCls} value={f.salePrice} onChange={e => setF({ ...f, salePrice: e.target.value })} /></Field>
          <Field label="Sale date"><input required type="date" max={todayYmd()} className={inputCls} value={f.saleDate} onChange={e => setF({ ...f, saleDate: e.target.value })} /></Field>
          <Field label="Buyer name"><input required maxLength={255} className={inputCls} value={f.buyerName} onChange={e => setF({ ...f, buyerName: e.target.value })} /></Field>
          <Field label="Buyer contact"><input maxLength={255} className={inputCls} value={f.buyerContact} onChange={e => setF({ ...f, buyerContact: e.target.value })} /></Field>
        </div>
      )}
      <Field label="Note (optional)"><input maxLength={255} className={inputCls} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
      <SubmitButton busy={busy} tone={mode === 'SCRAPPED' ? 'danger' : 'primary'} icon={mode === 'SOLD' ? 'fa-tag' : 'fa-trash'}>
        {mode === 'SOLD' ? 'Record sale' : 'Scrap asset'}
      </SubmitButton>
    </form>
  );
};

export default SaleForm;

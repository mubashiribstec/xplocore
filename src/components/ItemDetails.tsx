import React, { useState } from 'react';
import toast from 'react-hot-toast';
import QRCode from 'qrcode';
import { InventoryItem, ItemStatus, Movement } from '../types.ts';
import { can } from '../lib/permissions.ts';
import { html, raw, printDocument } from '../lib/html.ts';
import { parseDate, formatDate, formatDateTime, daysBetween, todayYmd } from '../lib/dates.ts';
import { apiService } from '../api.ts';
import ItemImage from './ItemImage.tsx';

interface ItemDetailsProps {
  item: InventoryItem;
  movements?: Movement[];
  currencySymbol?: string;
  onChanged?: () => void;
}

const ItemDetails: React.FC<ItemDetailsProps> = ({ item, movements = [], currencySymbol = 'Rs.', onChanged }) => {
  const [imageVersion, setImageVersion] = useState<string | undefined>(item.image);
  const [imageBusy, setImageBusy] = useState(false);

  const canEditImage = can('inv.manage');

  const handleUploadImage = async (file: File) => {
    setImageBusy(true);
    try {
      const r = await apiService.uploadItemImage(item.id, file);
      setImageVersion(r.image);
      toast.success('Image updated');
      onChanged?.();
    } catch (err: any) {
      toast.error(err.message || 'Upload failed');
    } finally { setImageBusy(false); }
  };

  const handleRemoveImage = async () => {
    if (!window.confirm('Remove this image?')) return;
    setImageBusy(true);
    try {
      await apiService.deleteItemImage(item.id);
      setImageVersion(undefined);
      toast.success('Image removed');
      onChanged?.();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    } finally { setImageBusy(false); }
  };
  const getStatusBadge = (status: ItemStatus) => {
    switch (status) {
      case ItemStatus.IN_USE: return 'bg-emerald-50 text-emerald-600 border-emerald-100';
      case ItemStatus.ASSIGNED: return 'bg-blue-50 text-blue-600 border-blue-100';
      case ItemStatus.AVAILABLE: return 'bg-primary-50 text-primary-600 border-primary-100';
      case ItemStatus.BACKUP: return 'bg-amber-50 text-amber-600 border-amber-100';
      case ItemStatus.FAULTY: return 'bg-rose-50 text-rose-600 border-rose-100';
      default: return 'bg-slate-50 text-slate-600 border-slate-100';
    }
  };

  const itemMovements = movements
    .filter(m => (m.item_id ? m.item_id === item.id : m.item === item.name))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  // Straight-line depreciation. Years elapsed since purchase × rate%.
  const depreciation = (() => {
    const rate = Number(item.depreciation_rate_yearly) || 0;
    const cost = Number(item.cost) || 0;
    if (!rate || !cost || !item.purchaseDate) return null;
    const purchased = parseDate(item.purchaseDate);
    if (!purchased) return null;
    const years = (Date.now() - purchased.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    const depPct = Math.min(100, years * rate);
    const bookValue = Math.max(0, cost * (1 - depPct / 100));
    return { years, depPct, bookValue, rate };
  })();

  // The QR code is generated in the browser; nothing is sent to a third party,
  // and every value is escaped before it reaches the print window.
  const printLabel = async () => {
    try {
      const qr = await QRCode.toDataURL(item.id, { width: 140, margin: 1 });
      const ok = await printDocument({
        title: `${item.id} label`,
        styles: '.row{display:flex;gap:20px;align-items:center} .sub{color:#64748b;font-size:11px;margin-top:2px} .meta{font-size:11px;margin-top:6px} img{border:1px solid #e2e8f0;padding:4px}',
        body: html`<div class="row"><img src="${raw(qr)}" alt="QR" width="140" height="140" /><div>
          <h1>${item.name}</h1>
          <div class="sub">${[item.id, item.serial].filter(Boolean).join(' • ')}</div>
          <div class="meta">${[item.category, item.department].filter(Boolean).join(' • ')}</div>
          <div class="meta">${item.assignedTo ? `Assigned: ${item.assignedTo}` : ''}</div>
        </div></div>`
      });
      if (!ok) toast.error('Allow pop-ups to print the label');
    } catch (err: any) { toast.error(err.message || 'Could not create the label'); }
  };

  const copyId = async () => {
    try { await navigator.clipboard.writeText(item.id); toast.success('Asset ID copied'); }
    catch { toast.error('Copy failed'); }
  };

  return (
    <div className="space-y-8">
      <div className="flex items-start gap-6">
        <div className="relative w-24 h-24 bg-primary-50 text-primary-600 rounded-3xl overflow-hidden shadow-inner flex items-center justify-center text-3xl">
          {imageVersion ? (
            <ItemImage
              itemId={item.id}
              version={imageVersion}
              className="w-full h-full object-cover"
              alt={item.name}
              fallback={<i className={`fas ${item.category === 'Computers' ? 'fa-laptop' : 'fa-box-open'}`}></i>}
            />
          ) : (
            <i className={`fas ${item.category === 'Computers' ? 'fa-laptop' : 'fa-box-open'}`}></i>
          )}
          {canEditImage && (
            <div className="absolute inset-x-0 bottom-0 bg-slate-900/60 backdrop-blur-sm py-1 flex justify-center gap-2">
              <label className="text-[10px] font-bold text-white cursor-pointer hover:underline" title="Upload image">
                {imageBusy ? <i className="fas fa-spinner animate-spin"></i> : <i className="fas fa-camera"></i>}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={imageBusy}
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleUploadImage(f); e.target.value = ''; }}
                />
              </label>
              {imageVersion && (
                <button onClick={handleRemoveImage} disabled={imageBusy} className="text-[10px] font-bold text-rose-200 hover:text-white" title="Remove image">
                  <i className="fas fa-times"></i>
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-1">
            <h2 className="text-2xl font-bold text-slate-800 poppins">{item.name}</h2>
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${getStatusBadge(item.status)}`}>
              {String(item.status).replace('-', ' ')}
            </span>
          </div>
          <p className="text-slate-500 font-medium text-sm flex items-center gap-4">
            <button onClick={copyId} className="hover:text-primary-600" title="Copy asset ID">
              <i className="fas fa-fingerprint mr-1.5 text-slate-300"></i> {item.id}
            </button>
            <span><i className="fas fa-barcode mr-1.5 text-slate-300"></i> {item.serial}</span>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-y-6 gap-x-10 p-6 bg-slate-50 rounded-3xl border border-slate-100">
        <div>
          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Category</label>
          <p className="text-sm font-bold text-slate-700">{item.category || '-'}</p>
        </div>
        <div>
          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Location</label>
          <p className="text-sm font-bold text-slate-700">{item.location || 'Not Set'}</p>
        </div>
        <div>
          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Assigned To</label>
          <p className="text-sm font-bold text-slate-700">{item.assignedTo || '-'}</p>
        </div>
        <div>
          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Department</label>
          <p className="text-sm font-bold text-slate-700">{item.department || '-'}</p>
        </div>
        <div>
          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Purchase Date</label>
          <p className="text-sm font-bold text-slate-700">{formatDate(item.purchaseDate, '-')}</p>
        </div>
        <div>
          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Warranty Until</label>
          <p className={`text-sm font-bold ${item.warranty && daysBetween(todayYmd(), item.warranty) < 0 ? 'text-rose-500' : 'text-slate-700'}`}>
            {formatDate(item.warranty, '-')}
          </p>
        </div>
        <div>
          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Estimated Cost</label>
          <p className="text-sm font-bold text-slate-700">{currencySymbol} {Number(item.cost || 0).toLocaleString()}</p>
        </div>
        {depreciation && (
          <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block mb-1">Book Value (after depreciation)</label>
            <p className="text-sm font-bold text-emerald-600">
              {currencySymbol} {depreciation.bookValue.toLocaleString(undefined, { maximumFractionDigits: 0 })}
            </p>
            <p className="text-[10px] text-slate-400 mt-0.5">
              {depreciation.rate}% / year × {depreciation.years.toFixed(1)} yrs = {depreciation.depPct.toFixed(1)}% depreciated
            </p>
          </div>
        )}
      </div>

      {itemMovements.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">Life Cycle History</h4>
          <div className="max-h-60 overflow-y-auto custom-scrollbar pr-2 space-y-2">
            {itemMovements.map(m => (
              <div key={m.id} className="p-3 bg-white border border-slate-100 rounded-2xl text-xs flex items-center justify-between">
                <div>
                  <p className="font-bold text-slate-800">{m.from || '?'} <i className="fas fa-arrow-right text-slate-300 mx-1"></i> {m.to || m.employee}</p>
                  <p className="text-[10px] text-slate-400">{formatDateTime(m.date)}{m.employee ? ` • ${m.employee}` : ''}{m.note ? ` • ${m.note}` : ''}</p>
                </div>
                <span className="text-[9px] font-bold text-slate-500 px-2 py-0.5 bg-slate-50 rounded">{m.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex gap-4 border-t border-slate-100 pt-8">
          <button onClick={copyId} className="flex-1 py-3 bg-white border border-slate-200 text-slate-600 rounded-2xl font-bold text-sm hover:bg-slate-50 transition flex items-center justify-center gap-2">
            <i className="fas fa-copy"></i> Copy Asset ID
          </button>
          <button onClick={printLabel} className="flex-1 py-3 bg-primary-50 border border-primary-100 text-primary-600 rounded-2xl font-bold text-sm hover:bg-primary-100 transition flex items-center justify-center gap-2">
            <i className="fas fa-print"></i> Print QR Label
          </button>
      </div>
    </div>
  );
};

export default ItemDetails;

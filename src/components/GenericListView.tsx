
import { TableWrap, StatusBadge, statusText } from './ui.tsx';
import React, { useMemo, useState } from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { formatDate, formatDateTime } from '../lib/dates.ts';

const PAGE_SIZE = 50;
const COLUMN_LABEL: Record<string, string> = { id: 'ID', is_active: 'Status', role: 'Job title', joining_date: 'Joined', head: 'Second contact', budget_allocated: 'Yearly budget' };
const DATE_COLS = new Set(['joining_date', 'payment_date', 'purchaseDate', 'expiryDate', 'startDate']);
const DATETIME_COLS = new Set(['timestamp', 'date', 'posted_at', 'created_at']);

interface GenericListViewProps {
  title: string;
  icon: string;
  items: any[];
  columns: string[];
  onAdd?: () => void;
  onView?: (item: any) => void;
  onEdit?: (item: any) => void;
  onDelete?: (item: any) => void;
  /** Enables CSV import + export + bulk delete buttons. Must be a real server module. */
  module?: string;
  /** Whether the current user can import (admin only on the server). */
  canImport?: boolean;
  /** Show the CSV export button (the server still checks the permission). */
  canExport?: boolean;
  /** Called after a successful import / bulk delete to refresh data. */
  onUpdate?: () => void;
  /** Plug in extra columns to show — e.g. computed status from the parent. */
  currencySymbol?: string;
}

const GenericListView: React.FC<GenericListViewProps> = ({
  title, icon, items, columns, onAdd, onView, onEdit, onDelete,
  module, canImport, canExport, onUpdate, currencySymbol = 'Rs.'
}) => {
  const [search, setSearchRaw] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(i =>
      columns.some(c => String(i?.[c] ?? '').toLowerCase().includes(q))
    );
  }, [items, columns, search]);

  // Searching resets the page and drops the selection, so a bulk delete can
  // only ever touch rows the user can currently see.
  const setSearch = (v: string) => { setSearchRaw(v); setPage(1); setSelected(new Set()); };
  const pageCount = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageItems = useMemo(() => filteredItems.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE), [filteredItems, safePage]);

  const allSelectedOnPage = pageItems.length > 0 && pageItems.every(i => selected.has(i.id));

  const toggleOne = (id: string) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };
  const togglePage = () => {
    if (allSelectedOnPage) {
      const next = new Set(selected);
      pageItems.forEach(i => next.delete(i.id));
      setSelected(next);
    } else {
      const next = new Set(selected);
      pageItems.forEach(i => i.id && next.add(i.id));
      setSelected(next);
    }
  };
  const clearSelection = () => setSelected(new Set());

  const handleBulkDelete = async () => {
    if (!module || selected.size === 0) return;
    if (!await confirmDialog({ title: `Delete ${selected.size} record${selected.size === 1 ? '' : 's'}?`, body: 'This cannot be undone.', tone: 'danger', confirmLabel: 'Delete' })) return;
    setBulkDeleting(true);
    let failed = 0;
    let firstError = '';
    for (const id of selected) {
      try { await apiService.genericDelete(module, id); }
      catch (e: any) { failed++; firstError = firstError || e.message; }
    }
    setBulkDeleting(false);
    clearSelection();
    if (failed === 0) toast.success(`Deleted ${selected.size} record(s)`);
    else toast.error(`Deleted ${selected.size - failed} of ${selected.size}. ${firstError}`, { duration: 7000 });
    onUpdate?.();
  };

  const handleExport = async () => {
    if (!module) return;
    try {
      await apiService.exportCsv(module);
      toast.success('Export downloaded');
    } catch (err: any) {
      toast.error(err.message || 'Export failed');
    }
  };

  const handleImport = async (file: File) => {
    if (!module) return;
    setImporting(true);
    try {
      // Pass the File directly: the server handles both CSV text and .xlsx
      // binary via the same endpoint. Small CSVs still go through as JSON
      // when the caller chooses; we use multipart here because it works for
      // both formats without extra logic.
      const r = await apiService.importSpreadsheet(module, file);
      if (r.failed > 0) {
        toast(`${r.inserted} imported, ${r.failed} failed. ${(r.errors || []).slice(0, 3).join(' · ')}`, { icon: '⚠️', duration: 10000 });
      } else {
        toast.success(`${r.created} added, ${r.updated} updated`);
      }
      if (r.ignored_columns?.length) toast(`Ignored unknown columns: ${r.ignored_columns.join(', ')}`, { duration: 8000 });
      onUpdate?.();
    } catch (err: any) {
      toast.error(err.message || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const formatValue = (item: any, col: string, val: any) => {
    if (col === 'is_active') {
      const active = val !== false && val !== 0 && val !== '0';
      return (
        <StatusBadge status={active ? 'ACTIVE' : 'INACTIVE'} />
      );
    }
    if (col === 'details' && typeof val === 'string') {
      try {
        const parsed = JSON.parse(val);
        return <span className="text-xs text-slate-500 truncate max-w-[200px] block">{JSON.stringify(parsed)}</span>;
      } catch { return val; }
    }
    if (col === 'spent') {
      return (
        <button
          type="button"
          onClick={() => onView && onView(item)}
          className={`font-bold text-left transition ${onView ? 'text-primary-600 hover:text-primary-800 hover:underline' : 'text-slate-800'}`}
        >
          {currencySymbol} {(Number(val) || 0).toLocaleString()}
        </button>
      );
    }
    if (['budget', 'cost', 'remaining', 'amount_paid', 'total_limit', 'spent_amount', 'budget_allocated'].includes(col)) {
      return <span className={`font-bold ${col === 'remaining' && Number(val) < 0 ? 'text-rose-700' : 'text-slate-800'}`}>{currencySymbol} {(Number(val) || 0).toLocaleString()}</span>;
    }
    if (col === 'utilization') {
      const percent = Math.min(Math.max(Number(val) || 0, 0), 100);
      const color = percent > 90 ? 'bg-rose-500' : percent > 70 ? 'bg-amber-500' : 'bg-primary-600';
      return (
        <div className="w-full min-w-[120px]">
          <div className="flex justify-between items-center mb-1">
            <span className="text-xs font-bold text-slate-500">{percent.toFixed(1)}%</span>
          </div>
          <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
            <div className={`h-full rounded-full transition-all duration-500 ${color}`} style={{ width: `${percent}%` }}></div>
          </div>
        </div>
      );
    }
    if (col === 'status' || col === 'budget_status' || col === 'action') {
      return <StatusBadge status={String(val || '')} />;
    }
    if (DATE_COLS.has(col)) return val ? formatDate(val) : '-';
    if (DATETIME_COLS.has(col)) return <span className="text-xs text-slate-500">{formatDateTime(val)}</span>;
    if (val === null || val === undefined || val === '') return '-';
    return typeof val === 'object' ? JSON.stringify(val) : String(val);
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden animate-fadeIn">
      <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between bg-white sticky top-0 z-10 gap-3">
        <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary-50 text-primary-600 rounded-xl flex items-center justify-center">
                <i className={`fas ${icon}`}></i>
            </div>
            <p className="text-sm text-slate-600">{items.length} {items.length === 1 ? 'record' : 'records'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search…" aria-label="Search…"
              className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm w-40"
            />
            {module && canExport && (
              <button type="button" onClick={handleExport} className="px-3 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold hover:bg-emerald-700 hover:text-white transition" title="Export CSV" aria-label="Export CSV">
                <i className="fas fa-file-csv"></i>
              </button>
            )}
            {module && canImport && (
              <label className="px-3 py-2 bg-amber-50 text-amber-700 border border-amber-200 rounded-xl text-xs font-bold hover:bg-amber-100 transition cursor-pointer" title="Import CSV">
                {importing ? <i className="fas fa-spinner animate-spin"></i> : <i className="fas fa-file-import"></i>}
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                  disabled={importing}
                  className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleImport(f); e.target.value = ''; }}
                />
              </label>
            )}
            {onAdd && (
              <button
                type="button"
                onClick={onAdd}
                className="px-4 py-2.5 bg-primary-600 text-white rounded-xl text-sm font-bold hover:bg-primary-700 transition"
              >
                  <i className="fas fa-plus mr-2"></i> Add
              </button>
            )}
        </div>
      </div>

      {selected.size > 0 && module && onDelete && (
        <div className="px-6 py-3 bg-primary-50/40 border-b border-primary-100 flex items-center justify-between">
          <p className="text-xs font-bold text-primary-700">
            <i className="fas fa-check-circle mr-2"></i>
            {selected.size} selected
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={clearSelection} className="px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-lg text-xs font-bold">Clear</button>
            <button
              type="button"
              onClick={handleBulkDelete}
              disabled={bulkDeleting}
              className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-xs font-bold disabled:opacity-50"
            >
              {bulkDeleting ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-trash-alt mr-1"></i> Delete selected</>}
            </button>
          </div>
        </div>
      )}

      <TableWrap label={title}>
        <table className="w-full text-left">
          <thead>
            <tr className="bg-slate-50 text-slate-500 text-xs font-bold">
              {module && onDelete && (
                <th className="pl-6 pr-2 py-4 w-8">
                  <input type="checkbox" aria-label="Select this page" checked={allSelectedOnPage} onChange={togglePage} className="accent-primary-600" />
                </th>
              )}
              {columns.map(col => (
                <th key={col} className="px-6 py-4">{COLUMN_LABEL[col] || statusText(col)}</th>
              ))}
              {(onView || onEdit || onDelete) && <th className="px-6 py-4 text-center">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {pageItems.map((item, idx) => (
              <tr key={item.id || idx} className={`hover:bg-slate-50 transition ${selected.has(item.id) ? 'bg-primary-50/30' : ''}`}>
                {module && onDelete && (
                  <td className="pl-6 pr-2 py-4">
                    <input
                      type="checkbox" aria-label={`Select ${item.name || item.id}`}
                      checked={!!item.id && selected.has(item.id)}
                      onChange={() => item.id && toggleOne(item.id)}
                      disabled={!item.id}
                      className="accent-primary-600"
                    />
                  </td>
                )}
                {columns.map(col => (
                  <td key={col} className="px-6 py-4 text-xs font-medium text-slate-700">
                    {formatValue(item, col, item[col])}
                  </td>
                ))}
                {(onView || onEdit || onDelete) && (
                  <td className="px-6 py-4 text-center">
                    <div className="flex justify-center gap-2">
                        {onView && (
                          <button type="button" onClick={() => onView(item)} className="w-8 h-8 rounded-lg bg-primary-50 text-primary-600 hover:bg-primary-100 flex items-center justify-center transition" title="Details" aria-label="Details">
                            <i className="fas fa-search-plus text-xs"></i>
                          </button>
                        )}
                        {onEdit && (
                          <button type="button" onClick={() => onEdit(item)} className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 flex items-center justify-center transition" title="Edit" aria-label="Edit">
                            <i className="fas fa-edit text-xs"></i>
                          </button>
                        )}
                        {onDelete && (
                          <button type="button" onClick={() => onDelete(item)} className="w-8 h-8 rounded-lg bg-slate-50 text-slate-500 hover:bg-rose-50 hover:text-rose-700 flex items-center justify-center transition" title="Delete" aria-label="Delete">
                            <i className="fas fa-trash-alt text-xs"></i>
                          </button>
                        )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {filteredItems.length === 0 && (
                <tr>
                    <td colSpan={columns.length + (module && onDelete ? 2 : 1)} className="px-6 py-20 text-center">
                        <div className="flex flex-col items-center gap-3 text-slate-500">
                            <i className="fas fa-folder-open text-4xl"></i>
                            <p className="text-sm font-bold">{search ? 'No matches' : 'No records yet'}</p>
                        </div>
                    </td>
                </tr>
            )}
          </tbody>
        </table>
      </TableWrap>
      {pageCount > 1 && (
        <div className="px-6 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>{(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredItems.length)} of {filteredItems.length}</span>
          <div className="flex gap-2">
            <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-bold disabled:opacity-40">Previous</button>
            <button type="button" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)} className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-bold disabled:opacity-40">Next</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default GenericListView;

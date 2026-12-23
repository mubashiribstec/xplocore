import React from 'react';
import { GatePassRecord } from '../types.ts';
import { formatDate, formatDateTime, todayYmd, toYmd } from '../lib/dates.ts';
import { IconButton, StatusBadge, TableWrap, usePaged } from './ui.tsx';
import { printGatePass } from '../lib/papers.ts';
import toast from 'react-hot-toast';

interface GatePassListProps {
  records: GatePassRecord[];
  canManage?: boolean;
  company: string;
  onAdd?: () => void;
  onEdit?: (record: GatePassRecord) => void;
  /** Mark an outward pass as returned. */
  onClose?: (record: GatePassRecord) => void;
  onDelete?: (record: GatePassRecord) => void;
}

const GatePassList: React.FC<GatePassListProps> = ({ records, canManage, company, onAdd, onEdit, onClose, onDelete }) => {
  const paged = usePaged(records);
  const open = records.filter(r => r.status === 'OPEN');
  const overdue = (r: GatePassRecord) => r.status === 'OPEN' && !!r.expectedReturn && toYmd(r.expectedReturn) < todayYmd();
  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 bg-primary-50 text-primary-600 rounded-2xl flex items-center justify-center text-2xl"><i className="fas fa-ticket-alt"></i></div>
          <div>
            <p className="text-sm text-slate-500">{open.length} asset(s) currently outside{open.some(overdue) ? ` · ${open.filter(overdue).length} overdue` : ''}</p>
          </div>
        </div>
        {canManage && onAdd && (
          <button type="button" onClick={onAdd} className="px-4 py-2.5 bg-primary-600 text-white rounded-xl font-bold text-sm hover:bg-primary-700 transition">
            <i className="fas fa-plus mr-2"></i>New gate pass
          </button>
        )}
      </div>
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <TableWrap>
          <table className="w-full text-left text-xs">
            <thead><tr className="bg-slate-50 text-slate-500 text-xs font-bold">
              <th className="px-6 py-4">Pass</th><th className="px-6 py-4">Date</th><th className="px-6 py-4">Asset</th><th className="px-6 py-4">Person</th>
              <th className="px-6 py-4">Reason</th><th className="px-6 py-4">Status</th>{canManage && <th className="px-6 py-4 text-center">Action</th>}
            </tr></thead>
            <tbody className="divide-y divide-slate-50">
              {paged.rows.map(r => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-6 py-4">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${r.type === 'OUT' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>{r.type}</span>
                    <p className="text-xs text-slate-500 mt-1">{r.id}</p>
                  </td>
                  <td className="px-6 py-4 text-slate-600">{formatDate(r.date)}{r.time ? ` ${r.time}` : ''}</td>
                  <td className="px-6 py-4 font-semibold text-slate-700">{r.itemName}<p className="text-xs text-slate-500 font-normal">{r.itemId}</p></td>
                  <td className="px-6 py-4 text-slate-600">{r.personName}{r.contact ? <p className="text-xs text-slate-500">{r.contact}</p> : null}</td>
                  <td className="px-6 py-4 text-slate-600 max-w-[220px]">{r.reason}</td>
                  <td className="px-6 py-4">
                    <StatusBadge status={r.status} />
                    {r.status === 'OPEN' && r.expectedReturn && <p className={`text-xs mt-1 ${overdue(r) ? 'text-rose-700 font-bold' : 'text-slate-500'}`}>{overdue(r) ? 'Overdue since' : 'Due'} {formatDate(r.expectedReturn)}</p>}
                    {r.returned_at && <p className="text-xs text-slate-500 mt-1">Back {formatDateTime(r.returned_at)}</p>}
                  </td>
                  {canManage && (
                    <td className="px-6 py-4">
                      <div className="flex justify-center gap-2">
                        <IconButton icon="fa-print" label="Print gate pass" onClick={async () => { if (!await printGatePass(r, company)) toast.error('Allow pop-ups to print'); }} />
                        {onClose && r.type === 'OUT' && r.status === 'OPEN' && (
                          <button type="button" onClick={() => onClose(r)} title="Mark as returned" aria-label="Mark as returned" className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 flex items-center justify-center"><i className="fas fa-rotate-left text-xs"></i></button>
                        )}
                        {onEdit && <button type="button" onClick={() => onEdit(r)} title="Edit" aria-label="Edit" className="w-8 h-8 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-100 flex items-center justify-center"><i className="fas fa-edit text-xs"></i></button>}
                        {onDelete && <button type="button" onClick={() => onDelete(r)} title="Delete" aria-label="Delete" className="w-8 h-8 rounded-lg bg-slate-50 text-slate-500 hover:bg-rose-50 hover:text-rose-700 flex items-center justify-center"><i className="fas fa-trash-alt text-xs"></i></button>}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {records.length === 0 && <tr><td colSpan={7} className="py-20 text-center text-slate-500 font-bold text-xs">No gate passes yet</td></tr>}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </div>
    </div>
  );
};

export default GatePassList;

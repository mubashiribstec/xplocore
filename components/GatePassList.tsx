
import React from 'react';
import { GatePassRecord } from '../types';

interface GatePassListProps {
    records: GatePassRecord[];
    onAdd: () => void;
    onEdit?: (record: GatePassRecord) => void;
    onDelete?: (id: string) => void;
}

const GatePassList: React.FC<GatePassListProps> = ({ records, onAdd, onEdit, onDelete }) => {
    return (
        <div className="space-y-6 animate-fadeIn">
            <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-6">
                    <div className="w-16 h-16 bg-violet-50 rounded-2xl flex items-center justify-center text-violet-600 text-3xl border border-violet-100">
                        <i className="fas fa-door-open"></i>
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-slate-800 poppins">Gate Pass Log</h3>
                        <p className="text-slate-500 font-medium">Track assets moving In/Out</p>
                    </div>
                </div>
                <button
                    onClick={onAdd}
                    className="px-8 py-4 bg-violet-600 text-white rounded-2xl font-bold hover:bg-violet-700 shadow-lg shadow-violet-100 transition flex items-center gap-2"
                >
                    <i className="fas fa-plus-circle"></i>
                    Create Entry
                </button>
            </div>

            <div className="overflow-hidden bg-white rounded-3xl border border-slate-100 shadow-sm">
                <table className="w-full text-left">
                    <thead>
                        <tr className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider border-b border-slate-100">
                            <th className="px-6 py-4">Date</th>
                            <th className="px-6 py-4">Type</th>
                            <th className="px-6 py-4">Asset</th>
                            <th className="px-6 py-4">Person</th>
                            <th className="px-6 py-4">Reason</th>
                            <th className="px-6 py-4">Status</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                        {records.map(r => (
                            <tr key={r.id} className="hover:bg-slate-50 transition">
                                <td className="px-6 py-4">
                                    <div className="text-xs font-bold text-slate-800">{r.date}</div>
                                    <div className="text-[10px] text-slate-400 font-medium uppercase tracking-tight">{r.time || '00:00'}</div>
                                </td>
                                <td className="px-6 py-4">
                                    <span className={`px-2 py-1 rounded text-[10px] font-bold uppercase ${r.type === 'IN' ? 'bg-emerald-50 text-emerald-600' : 'bg-orange-50 text-orange-600'}`}>
                                        {r.type}
                                    </span>
                                </td>
                                <td className="px-6 py-4 text-xs font-semibold text-slate-700">{r.itemName}</td>
                                <td className="px-6 py-4 text-xs text-slate-600">{r.personName}</td>
                                <td className="px-6 py-4 text-xs text-slate-600 italic">{r.reason}</td>
                                <td className="px-6 py-4 flex items-center justify-between gap-4">
                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${r.status === 'OPEN' ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-500'}`}>
                                        {r.status}
                                    </span>
                                    <div className="flex gap-2">
                                        {onEdit && (
                                            <button
                                                onClick={() => onEdit(r)}
                                                className="w-8 h-8 flex items-center justify-center bg-slate-50 text-slate-400 rounded-lg hover:bg-slate-100 hover:text-indigo-600 transition"
                                                title="Edit Log"
                                            >
                                                <i className="fas fa-edit text-xs"></i>
                                            </button>
                                        )}
                                        {onDelete && (
                                            <button
                                                onClick={() => onDelete(r.id)}
                                                className="w-8 h-8 flex items-center justify-center bg-rose-50 text-rose-400 rounded-lg hover:bg-rose-100 hover:text-rose-600 transition"
                                                title="Delete Log"
                                            >
                                                <i className="fas fa-trash-alt text-xs"></i>
                                            </button>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        ))}
                        {records.length === 0 && (
                            <tr>
                                <td colSpan={6} className="py-20 text-center opacity-30 italic text-sm">No gate pass entries found.</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default GatePassList;


import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { AuditLogEntry } from '../types.ts';
import { can } from '../lib/permissions.ts';
import { formatDateTime } from '../lib/dates.ts';

const PAGE = 200;

interface AuditLogViewerProps {
  onJump?: (tab: string) => void;
}

const TABLE_TO_TAB: Record<string, string> = {
  employees: 'employees',
  users: 'user-mgmt',
  roles: 'roles',
  departments: 'departments',
  items: 'items',
  movements: 'movements',
  maintenance_logs: 'maintenance',
  suppliers: 'suppliers',
  licenses: 'licenses',
  gate_passes: 'gate_pass',
  budgets: 'budgets',
  leave_requests: 'leaves',
  attendance: 'attendance',
  salary_history: 'salaries',
  notifications: 'notifications'
};

const ACTIONS = ['', 'CREATE', 'UPDATE', 'DELETE', 'LOGIN', 'PASSWORD', 'APPROVED', 'REJECTED', 'CANCELLED', 'PAY', 'CHECK-IN', 'CHECK-OUT', 'ASSIGN', 'RETURN', 'RECEIVE', 'DISPOSE', 'IMPORT', 'EXPORT', 'RESET'];

const AuditLogViewer: React.FC<AuditLogViewerProps> = ({ onJump }) => {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState({
    table: '', user: '', action: '', from: '', to: ''
  });

  const isAdmin = can('system.settings');
  const [hasMore, setHasMore] = useState(false);

  const fetchEntries = async (append = false) => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const data = await apiService.getAuditLogs({ ...filters, limit: PAGE, offset: append ? entries.length : 0 });
      setEntries(append ? [...entries, ...data] : data);
      setHasMore(data.length === PAGE);
    } catch (err: any) {
      toast.error(err.message || 'Could not load audit logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchEntries(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- load once on mount

  const exportCsv = async () => {
    try { await apiService.exportCsv('audit_logs'); toast.success('Audit log exported'); }
    catch (err: any) { toast.error(err.message || 'Export failed'); }
  };

  if (!isAdmin) {
    return (
      <div className="p-12 text-center bg-white rounded-2xl border border-rose-100">
        <i className="fas fa-lock text-3xl text-rose-700 mb-4"></i>
        <p className="text-sm font-bold text-slate-700">Audit logs are restricted to users with the System config permission.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm">
        <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
          <input placeholder="Table" aria-label="Table" value={filters.table} onChange={e => setFilters({ ...filters, table: e.target.value })} className="px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm" />
          <input placeholder="User ID" aria-label="User ID" value={filters.user} onChange={e => setFilters({ ...filters, user: e.target.value })} className="px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm" />
          <select aria-label="Action" value={filters.action} onChange={e => setFilters({ ...filters, action: e.target.value })} className="px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm">
            {ACTIONS.map(a => <option key={a} value={a}>{a || 'Any action'}</option>)}
          </select>
          <input type="date" aria-label="From date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} className="px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm" />
          <input type="date" aria-label="To date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} className="px-4 py-3 bg-white border border-slate-300 rounded-xl text-sm" />
          <div className="flex gap-2">
            <button type="button" onClick={() => fetchEntries(false)} disabled={loading} className="flex-1 px-4 py-3 bg-primary-600 text-white rounded-xl text-xs font-bold hover:bg-primary-700 disabled:opacity-50">
              {loading ? <i className="fas fa-spinner animate-spin"></i> : 'Apply'}
            </button>
            <button type="button" onClick={exportCsv} className="px-4 py-3 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold hover:bg-emerald-700 hover:text-white transition" title="Export CSV" aria-label="Export CSV">
              <i className="fas fa-file-csv"></i>
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <table className="w-full text-left">
          <thead className="bg-slate-50 text-slate-500 text-xs font-bold">
            <tr>
              <th className="px-6 py-4">Timestamp</th>
              <th className="px-6 py-4">User</th>
              <th className="px-6 py-4">Action</th>
              <th className="px-6 py-4">Table</th>
              <th className="px-6 py-4">Record ID</th>
              <th className="px-6 py-4">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {entries.map(e => {
              const targetTab = TABLE_TO_TAB[e.table_name];
              const canJump = !!(targetTab && onJump);
              return (
                <tr key={e.id} className="hover:bg-slate-50 transition text-xs">
                  <td className="px-6 py-3 font-mono text-slate-700">{formatDateTime(e.timestamp)}</td>
                  <td className="px-6 py-3 font-bold">{e.user_name || e.user_id}</td>
                  <td className="px-6 py-3">
                    <span className={`px-2 py-0.5 rounded text-xs font-bold ${
                      ['DELETE', 'REJECTED', 'RESET', 'DISPOSE'].includes(e.action) ? 'bg-rose-50 text-rose-700' :
                      e.action === 'UPDATE' ? 'bg-amber-50 text-amber-700' :
                      'bg-emerald-50 text-emerald-700'
                    }`}>{e.action}</span>
                  </td>
                  <td className="px-6 py-3">
                    {canJump ? (
                      <button type="button"
                        onClick={() => onJump!(targetTab)}
                        className="text-primary-600 hover:underline font-bold"
                        title={`Open ${e.table_name}`}
                      >
                        {e.table_name}
                      </button>
                    ) : e.table_name}
                  </td>
                  <td className="px-6 py-3 font-mono text-slate-500">{e.record_id}</td>
                  <td className="px-6 py-3 text-slate-500 max-w-xs truncate" title={e.details || ''}>{e.details || ''}</td>
                </tr>
              );
            })}
            {entries.length === 0 && !loading && (
              <tr><td colSpan={5} className="py-16 text-center text-slate-500 italic">No audit entries match those filters.</td></tr>
            )}
          </tbody>
        </table>
        {hasMore && (
          <div className="p-4 text-center border-t border-slate-50">
            <button type="button" onClick={() => fetchEntries(true)} disabled={loading} className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-600 disabled:opacity-50">Load older entries</button>
          </div>
        )}
      </div>
    </div>
  );
};

export default AuditLogViewer;


import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { AuditLogEntry, User } from '../types.ts';

interface AuditLogViewerProps {
  currentUser: User;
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

const ACTIONS = ['', 'UPSERT', 'DELETE', 'UPDATE'];

const AuditLogViewer: React.FC<AuditLogViewerProps> = ({ currentUser, onJump }) => {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState({
    table: '', user: '', action: '', from: '', to: ''
  });

  const isAdmin = currentUser.role === 'ADMIN';

  const fetchEntries = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const data = await apiService.getAuditLogs({ ...filters, limit: 500 });
      setEntries(data);
    } catch (err: any) {
      toast.error(err.message || 'Could not load audit logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchEntries(); /* eslint-disable-next-line */ }, []);

  const exportCsv = async () => {
    try { await apiService.exportCsv('audit_logs'); toast.success('Audit log exported'); }
    catch (err: any) { toast.error(err.message || 'Export failed'); }
  };

  if (!isAdmin) {
    return (
      <div className="p-12 text-center bg-white rounded-3xl border border-rose-100">
        <i className="fas fa-lock text-3xl text-rose-400 mb-4"></i>
        <p className="text-sm font-bold text-slate-700">Audit logs are restricted to administrators.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
        <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
          <input placeholder="Table" value={filters.table} onChange={e => setFilters({ ...filters, table: e.target.value })} className="px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm" />
          <input placeholder="User ID" value={filters.user} onChange={e => setFilters({ ...filters, user: e.target.value })} className="px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm" />
          <select value={filters.action} onChange={e => setFilters({ ...filters, action: e.target.value })} className="px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm">
            {ACTIONS.map(a => <option key={a} value={a}>{a || 'Any action'}</option>)}
          </select>
          <input type="date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} className="px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm" />
          <input type="date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} className="px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm" />
          <div className="flex gap-2">
            <button onClick={fetchEntries} disabled={loading} className="flex-1 px-4 py-3 bg-primary-600 text-white rounded-xl text-xs font-bold hover:bg-primary-700 disabled:opacity-50">
              {loading ? <i className="fas fa-spinner animate-spin"></i> : 'Apply'}
            </button>
            <button onClick={exportCsv} className="px-4 py-3 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold hover:bg-emerald-600 hover:text-white transition" title="Export CSV">
              <i className="fas fa-file-csv"></i>
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        <table className="w-full text-left">
          <thead className="bg-slate-50 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
            <tr>
              <th className="px-6 py-4">Timestamp</th>
              <th className="px-6 py-4">User</th>
              <th className="px-6 py-4">Action</th>
              <th className="px-6 py-4">Table</th>
              <th className="px-6 py-4">Record ID</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {entries.map(e => {
              const targetTab = TABLE_TO_TAB[e.table_name];
              const canJump = !!(targetTab && onJump);
              return (
                <tr key={e.id} className="hover:bg-slate-50 transition text-xs">
                  <td className="px-6 py-3 font-mono text-slate-700">{new Date(e.timestamp).toLocaleString()}</td>
                  <td className="px-6 py-3 font-bold">{e.user_id}</td>
                  <td className="px-6 py-3">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      e.action === 'DELETE' ? 'bg-rose-50 text-rose-600' :
                      e.action === 'UPDATE' ? 'bg-amber-50 text-amber-600' :
                      'bg-emerald-50 text-emerald-600'
                    }`}>{e.action}</span>
                  </td>
                  <td className="px-6 py-3">
                    {canJump ? (
                      <button
                        onClick={() => onJump!(targetTab)}
                        className="text-primary-600 hover:underline font-bold"
                        title={`Open ${e.table_name}`}
                      >
                        {e.table_name}
                      </button>
                    ) : e.table_name}
                  </td>
                  <td className="px-6 py-3 font-mono text-slate-500">{e.record_id}</td>
                </tr>
              );
            })}
            {entries.length === 0 && !loading && (
              <tr><td colSpan={5} className="py-16 text-center text-slate-400 italic">No audit entries match those filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AuditLogViewer;

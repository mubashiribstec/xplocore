
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { SystemInfo } from '../types.ts';
import { can } from '../lib/permissions.ts';
import { formatDateTime } from '../lib/dates.ts';

const fmtBytes = (b: number) => {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0; let n = b;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(2)} ${u[i]}`;
};
const fmtUptime = (s: number) => {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [d && `${d}d`, h && `${h}h`, `${m}m`].filter(Boolean).join(' ');
};

const SystemHealthDashboard: React.FC = () => {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [loading, setLoading] = useState(false);

  const isAdmin = can('system.settings');

  const refresh = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const data = await apiService.getSystemInfo();
      setInfo(data);
    } catch (err: any) {
      toast.error(err.message || 'Could not fetch system info');
    } finally { setLoading(false); }
  };

  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- load once on mount

  if (!isAdmin) {
    return (
      <div className="p-12 text-center bg-white rounded-3xl border border-rose-100">
        <i className="fas fa-lock text-3xl text-rose-400 mb-4"></i>
        <p className="text-sm font-bold text-slate-700">System health is restricted to administrators.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex items-center justify-between bg-white p-8 rounded-3xl border border-slate-100 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center text-xl border border-emerald-100">
            <i className="fas fa-heartbeat"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">System Health</h3>
            <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">Database, runtime, and configuration</p>
          </div>
        </div>
        <button
          onClick={refresh}
          disabled={loading}
          className="px-4 py-2 bg-primary-50 text-primary-600 rounded-xl text-xs font-bold border border-primary-100 hover:bg-primary-100 disabled:opacity-50"
        >
          {loading ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-sync mr-2"></i>Refresh</>}
        </button>
      </div>

      {!info ? (
        <div className="p-12 text-center bg-white rounded-3xl border border-slate-100 text-slate-400 italic">
          Loading…
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              ['Node', info.node],
              ['Environment', info.env],
              ['Database', info.db_version || '—'],
              ['Uptime', fmtUptime(info.uptime_seconds)],
              ['DB Size', fmtBytes(info.db_bytes)],
              ['SMTP', info.smtp_configured ? 'Configured' : 'Not set'],
              ['System ID', info.system_id || '-'],
              ['License Expiry', info.license_expiry || '-'],
              ['Server Time', formatDateTime(info.server_time)]
            ].map(([k, v]) => (
              <div key={k as string} className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{k}</p>
                <p className="text-sm font-bold text-slate-800 mt-1 break-all">{v as string}</p>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <h4 className="font-bold text-slate-800 poppins">Row counts</h4>
              <p className="text-[10px] text-slate-400 font-bold uppercase">{Object.keys(info.counts).length} tables{info.schema_version ? ` · schema v${info.schema_version}` : ''}</p>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-px bg-slate-100">
              {Object.entries(info.counts).map(([t, n]) => (
                <div key={t} className="p-4 bg-white">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{t}</p>
                  <p className="text-2xl font-black text-slate-800 mt-1">{n === null ? '—' : n.toLocaleString()}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6">
            <h4 className="font-bold text-slate-800 poppins mb-4">Process memory</h4>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {Object.entries(info.memory).map(([k, v]) => (
                <div key={k} className="p-4 bg-slate-50 rounded-2xl">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{k}</p>
                  <p className="text-sm font-bold text-slate-800 mt-1">{fmtBytes(v)}</p>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default SystemHealthDashboard;

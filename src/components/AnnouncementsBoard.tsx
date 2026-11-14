
import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { Announcement, User, THEME_COLORS } from '../types.ts';
import Modal from './Modal.tsx';

interface Props {
  currentUser: User;
  themeColor?: string;
}

const TYPES = [
  { value: 'GENERAL', label: 'General',   color: 'slate' },
  { value: 'UPDATE',  label: 'Update',    color: 'indigo' },
  { value: 'POLICY',  label: 'Policy',    color: 'rose' },
  { value: 'EVENT',   label: 'Event',     color: 'emerald' }
];

const TYPE_BADGE: Record<string, string> = {
  GENERAL: 'bg-slate-100 text-slate-600',
  UPDATE:  'bg-indigo-50 text-indigo-600 border-indigo-100',
  POLICY:  'bg-rose-50 text-rose-600 border-rose-100',
  EVENT:   'bg-emerald-50 text-emerald-600 border-emerald-100'
};

const fmtDate = (v: any) => {
  if (!v) return '';
  try {
    const d = typeof v === 'string' ? new Date(v) : v;
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString();
  } catch { return ''; }
};

const ymdLocal = (d: Date) => {
  const p = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const emptyForm = (): Partial<Announcement> => ({
  title: '',
  body: '',
  type: 'UPDATE',
  audience: 'ALL',
  audience_value: '',
  pinned: false,
  expires_at: '',
  color: 'indigo'
});

const AnnouncementsBoard: React.FC<Props> = ({ currentUser, themeColor = 'indigo' }) => {
  const canWrite = currentUser.role === 'ADMIN' || currentUser.role === 'HR';
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<Partial<Announcement> | null>(null);
  const [filter, setFilter] = useState<string>('ALL');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await apiService.getAnnouncements();
      setItems(data || []);
    } catch (err: any) {
      toast.error(err.message || 'Failed to load announcements');
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  // Audience filter: ADMIN sees everything; otherwise an announcement is
  // visible when its audience is ALL, when it targets the user's department
  // (DEPT), or when it targets the user's role (ROLE).
  const matchesAudience = (a: Announcement) => {
    if (!a.audience || a.audience === 'ALL') return true;
    if (currentUser.role === 'ADMIN') return true;
    if (a.audience === 'DEPT')
      return !!currentUser.department && currentUser.department === a.audience_value;
    if (a.audience === 'ROLE')
      return currentUser.role === a.audience_value;
    return true;
  };

  const visible = useMemo(() => {
    const now = Date.now();
    return (items || [])
      .filter(a => !a.expires_at || new Date(a.expires_at).getTime() > now)
      .filter(a => filter === 'ALL' || a.type === filter)
      .filter(matchesAudience)
      // Pinned first, then newest first.
      .sort((a, b) => {
        const ap = a.pinned ? 1 : 0;
        const bp = b.pinned ? 1 : 0;
        if (ap !== bp) return bp - ap;
        return (b.posted_at || '').localeCompare(a.posted_at || '');
      });
  }, [items, filter]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.title?.trim()) { toast.error('Title is required'); return; }
    setBusy(true);
    try {
      const id = editing.id || `ANN-${Date.now()}`;
      // Normalise the optional expiry into a value MariaDB DATETIME accepts.
      const expires_at = editing.expires_at
        ? (editing.expires_at.length === 10
            ? `${editing.expires_at} 23:59:59`
            : editing.expires_at)
        : null;
      await apiService.genericSave('announcements', {
        ...editing,
        id,
        pinned: editing.pinned ? 1 : 0,
        expires_at,
        posted_by_name: currentUser.full_name || currentUser.username
      });
      toast.success(editing.id ? 'Announcement updated' : 'Announcement posted');
      setEditing(null);
      load();
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    } finally { setBusy(false); }
  };

  const handleDelete = async (a: Announcement) => {
    if (!window.confirm(`Delete "${a.title}"?`)) return;
    try {
      await apiService.genericDelete('announcements', a.id);
      toast.success('Removed');
      load();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  const togglePin = async (a: Announcement) => {
    try {
      await apiService.genericSave('announcements', {
        ...a,
        pinned: a.pinned ? 0 : 1,
        expires_at: a.expires_at || null
      });
      load();
    } catch (err: any) { toast.error(err.message || 'Update failed'); }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <div className={`w-16 h-16 bg-${themeColor}-50 text-${themeColor}-600 rounded-2xl flex items-center justify-center text-3xl border border-${themeColor}-100`}>
            <i className="fas fa-bullhorn"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">Announcements</h3>
            <p className="text-slate-500 font-medium">Company updates, policy changes, and events.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={filter}
            onChange={e => setFilter(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-100 rounded-xl text-xs font-bold"
          >
            <option value="ALL">All types</option>
            {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          {canWrite && (
            <button
              onClick={() => setEditing(emptyForm())}
              className={`px-5 py-2.5 bg-${themeColor}-600 text-white rounded-xl text-xs font-bold hover:bg-${themeColor}-700 transition`}
            >
              <i className="fas fa-plus mr-2"></i> New announcement
            </button>
          )}
        </div>
      </div>

      {loading && items.length === 0 && (
        <div className="p-16 bg-white rounded-3xl border border-slate-100 text-center text-slate-400 italic">
          Loading…
        </div>
      )}

      {!loading && visible.length === 0 && (
        <div className="p-16 bg-white rounded-3xl border border-slate-100 text-center flex flex-col items-center gap-4">
          <div className="w-20 h-20 bg-slate-50 text-slate-300 rounded-full flex items-center justify-center text-3xl">
            <i className="fas fa-bullhorn"></i>
          </div>
          <p className="text-sm font-bold text-slate-500 uppercase tracking-widest">No announcements yet</p>
          <p className="text-xs text-slate-400 max-w-md">
            {canWrite
              ? 'Post company-wide updates and policies that everyone can read on this page.'
              : 'Check back later — admin and HR will post updates here.'}
          </p>
        </div>
      )}

      <div className="space-y-4">
        {visible.map(a => {
          const badge = TYPE_BADGE[a.type] || 'bg-slate-50 text-slate-500 border-slate-100';
          return (
            <div key={a.id} className={`bg-white rounded-3xl border ${a.pinned ? 'border-amber-200 ring-1 ring-amber-100' : 'border-slate-100'} shadow-sm overflow-hidden`}>
              <div className={`h-1 w-full bg-${a.color || 'slate'}-500`} />
              <div className="p-6">
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-center gap-3 flex-wrap">
                    {a.pinned && (
                      <span className="px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest bg-amber-50 text-amber-700 border border-amber-100">
                        <i className="fas fa-thumbtack mr-1"></i> Pinned
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest border ${badge}`}>{a.type}</span>
                    <h4 className="text-base font-bold text-slate-800 poppins">{a.title}</h4>
                  </div>
                  {canWrite && (
                    <div className="flex gap-1 shrink-0">
                      <button onClick={() => togglePin(a)} className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100" title={a.pinned ? 'Unpin' : 'Pin to top'}>
                        <i className="fas fa-thumbtack text-xs"></i>
                      </button>
                      <button onClick={() => setEditing({ ...a, expires_at: a.expires_at ? String(a.expires_at).slice(0, 10) : '' })} className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 hover:bg-indigo-100" title="Edit">
                        <i className="fas fa-edit text-xs"></i>
                      </button>
                      <button onClick={() => handleDelete(a)} className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100" title="Delete">
                        <i className="fas fa-trash-alt text-xs"></i>
                      </button>
                    </div>
                  )}
                </div>
                {a.body && (
                  <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap mb-3">{a.body}</p>
                )}
                <div className="flex items-center gap-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                  <span><i className="fas fa-user-circle mr-1"></i> {a.posted_by_name || 'System'}</span>
                  <span><i className="fas fa-calendar mr-1"></i> {fmtDate(a.posted_at)}</span>
                  {a.expires_at && <span className="text-rose-400"><i className="fas fa-hourglass-half mr-1"></i> expires {fmtDate(a.expires_at)}</span>}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {editing && canWrite && (
        <Modal title={editing.id ? 'Edit announcement' : 'New announcement'} onClose={() => setEditing(null)}>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Title</label>
              <input required value={editing.title || ''} onChange={e => setEditing({ ...editing, title: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" placeholder="e.g. New leave policy effective Jan 1" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Body</label>
              <textarea value={editing.body || ''} onChange={e => setEditing({ ...editing, body: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm min-h-[140px]" placeholder="Write the announcement here…" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Type</label>
                <select value={editing.type || 'UPDATE'} onChange={e => setEditing({ ...editing, type: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold">
                  {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Expires (optional)</label>
                <input type="date" value={editing.expires_at || ''} onChange={e => setEditing({ ...editing, expires_at: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Audience</label>
                <select
                  value={editing.audience || 'ALL'}
                  onChange={e => setEditing({ ...editing, audience: e.target.value, audience_value: '' })}
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold"
                >
                  <option value="ALL">Everyone</option>
                  <option value="DEPT">Specific department</option>
                  <option value="ROLE">Specific role</option>
                </select>
              </div>
              {(editing.audience === 'DEPT' || editing.audience === 'ROLE') && (
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">
                    {editing.audience === 'DEPT' ? 'Department name' : 'Role id'}
                  </label>
                  <input
                    value={editing.audience_value || ''}
                    onChange={e => setEditing({ ...editing, audience_value: e.target.value })}
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl"
                    placeholder={editing.audience === 'DEPT' ? 'e.g. Engineering' : 'e.g. STAFF'}
                  />
                </div>
              )}
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Accent colour</label>
              <div className="grid grid-cols-9 gap-2">
                {THEME_COLORS.map(c => (
                  <button key={c} type="button" onClick={() => setEditing({ ...editing, color: c })}
                    className={`h-9 rounded-xl border-2 bg-${c}-500 ${editing.color === c ? 'ring-2 ring-offset-2 ring-slate-400 border-white' : 'border-transparent opacity-60 hover:opacity-100'}`}>
                    {editing.color === c && <i className="fas fa-check text-white text-xs"></i>}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-3 p-3 rounded-xl bg-amber-50/50 border border-amber-100 cursor-pointer">
              <input type="checkbox" className="w-4 h-4 accent-amber-600" checked={!!editing.pinned} onChange={e => setEditing({ ...editing, pinned: e.target.checked })} />
              <span className="text-xs font-bold text-amber-700">
                <i className="fas fa-thumbtack mr-1"></i> Pin to the top
              </span>
            </label>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setEditing(null)} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Cancel</button>
              <button type="submit" disabled={busy} className="flex-1 py-3 bg-indigo-600 text-white rounded-2xl font-bold disabled:opacity-50">
                {busy ? <i className="fas fa-spinner animate-spin"></i> : (editing.id ? 'Update' : 'Post announcement')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};

export default AnnouncementsBoard;

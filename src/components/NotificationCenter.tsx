
import React, { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import { Notification, User } from '../types.ts';
import { apiService } from '../api.ts';

interface NotificationCenterProps {
  currentUser: User;
}

const NotificationCenter: React.FC<NotificationCenterProps> = ({ currentUser }) => {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [busy, setBusy] = useState(false);
  const knownIds = useRef<Set<number>>(new Set());

  const fetchNotifications = async (silent = false) => {
    if (!silent) setBusy(true);
    try {
      const data = await apiService.getNotifications(currentUser.id);
      setNotifications(data);
      // Toast for newly-arrived notifications (only after first load).
      if (knownIds.current.size > 0) {
        const fresh = data.filter(n => !knownIds.current.has(n.id) && !n.is_read);
        fresh.forEach(n => toast(n.message, { icon: '🔔' }));
      }
      knownIds.current = new Set(data.map(n => n.id));
      // Broadcast unread count so the sidebar badge can update without its
      // own duplicate poll.
      window.dispatchEvent(new CustomEvent('smartstock:notifications-loaded', {
        detail: { unread: data.filter(n => !n.is_read).length }
      }));
    } catch (e: any) {
      if (!silent) toast.error(e.message || 'Failed to load notifications');
    } finally {
      if (!silent) setBusy(false);
    }
  };

  useEffect(() => {
    fetchNotifications();
    const id = setInterval(() => fetchNotifications(true), 60_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser.id]);

  const unread = notifications.filter(n => !n.is_read);

  const markAllRead = async () => {
    if (unread.length === 0) return;
    try {
      await apiService.markNotificationsAsRead(unread.map(n => n.id));
      toast.success(`Marked ${unread.length} as read`);
      fetchNotifications();
    } catch (e: any) {
      toast.error(e.message || 'Mark-all-read failed');
    }
  };

  const markOneRead = async (id: number) => {
    try {
      await apiService.markNotificationsAsRead([id]);
      fetchNotifications();
    } catch (_) {}
  };

  const clearRead = async () => {
    const readCount = notifications.length - unread.length;
    if (readCount === 0) { toast('Nothing to clear'); return; }
    if (!window.confirm(`Delete ${readCount} read notification(s)?`)) return;
    try {
      await apiService.clearReadNotifications();
      toast.success('Read notifications cleared');
      fetchNotifications();
    } catch (e: any) {
      toast.error(e.message || 'Clear failed');
    }
  };

  const getIcon = (type: string) => {
    switch (type) {
      case 'ATTENDANCE': return 'fa-clock text-indigo-500';
      case 'LEAVE':      return 'fa-calendar-alt text-emerald-500';
      case 'REQUEST':    return 'fa-clipboard-list text-amber-500';
      default:           return 'fa-info-circle text-slate-400';
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <div className="w-16 h-16 bg-rose-50 rounded-2xl flex items-center justify-center text-rose-600 text-3xl border border-rose-100">
            <i className="fas fa-bell"></i>
          </div>
          <div>
            <h3 className="text-xl font-bold text-slate-800 poppins">
              Notification Center {unread.length > 0 && <span className="text-rose-500">({unread.length})</span>}
            </h3>
            <p className="text-slate-500 font-medium">Real-time alerts for your team and organizational changes</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => fetchNotifications()}
            disabled={busy}
            className="px-4 py-2 bg-slate-50 text-slate-600 rounded-xl text-xs font-bold hover:bg-slate-100 transition border border-slate-200 disabled:opacity-50"
          >
            <i className="fas fa-sync-alt mr-2"></i> Refresh
          </button>
          <button
            onClick={markAllRead}
            disabled={unread.length === 0}
            className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition disabled:opacity-40"
          >
            <i className="fas fa-check-double mr-2"></i> Mark all read
          </button>
          <button
            onClick={clearRead}
            className="px-4 py-2 bg-rose-50 text-rose-600 rounded-xl text-xs font-bold hover:bg-rose-100 transition border border-rose-100"
          >
            <i className="fas fa-broom mr-2"></i> Clear read
          </button>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-100">
           <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Recent Activity Feed</h4>
        </div>
        <div className="divide-y divide-slate-50">
          {notifications.length > 0 ? (
            notifications.map(notif => (
              <div key={notif.id} className={`p-6 flex items-start gap-4 transition hover:bg-slate-50 ${!notif.is_read ? 'bg-indigo-50/20' : ''}`}>
                <div className="w-10 h-10 rounded-xl bg-white border border-slate-100 shadow-sm flex items-center justify-center text-sm">
                  <i className={`fas ${getIcon(notif.type)}`}></i>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-xs font-bold text-slate-800 uppercase tracking-tighter">{notif.sender_name || 'System'}</p>
                    <p className="text-[10px] text-slate-400 font-medium">{new Date(notif.timestamp).toLocaleString()}</p>
                  </div>
                  <p className="text-sm text-slate-600 leading-relaxed">{notif.message}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="px-2 py-0.5 bg-slate-100 rounded text-[9px] font-bold text-slate-400 uppercase">{notif.type}</span>
                    {!notif.is_read && (
                      <button onClick={() => markOneRead(notif.id)} className="text-[9px] font-bold text-indigo-600 hover:underline uppercase tracking-tighter">
                        Mark read
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="py-20 text-center flex flex-col items-center gap-4">
              <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center text-slate-200 text-3xl">
                <i className="fas fa-check-double"></i>
              </div>
              <div>
                <p className="text-sm font-bold text-slate-400 uppercase tracking-widest">All caught up!</p>
                <p className="text-xs text-slate-300">No new alerts found in your activity feed.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default NotificationCenter;

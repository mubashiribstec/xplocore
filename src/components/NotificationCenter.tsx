import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Notification } from '../types.ts';
import { apiService } from '../api.ts';
import { formatAgo, formatDateTime } from '../lib/dates.ts';
import { matchesSearch } from '../lib/text.ts';
import { TAB_BY_ID, mayOpen } from '../nav.ts';
import { confirmDialog } from './Confirm.tsx';
import { Button, Card, EmptyState, IconButton, Menu, PageActions, SearchBox, Tabs, usePaged } from './ui.tsx';

const ICONS: Record<string, string> = {
  LEAVE: 'fa-calendar-alt', ATTENDANCE: 'fa-user-clock', PAYROLL: 'fa-receipt', LOAN: 'fa-hand-holding-dollar', REQUEST: 'fa-hand', ANNOUNCEMENT: 'fa-bullhorn',
  DOCUMENT: 'fa-file-lines', PROBATION: 'fa-user-check', ASSET: 'fa-cube'
};
const news = (list: Notification[]) => window.dispatchEvent(new CustomEvent('xplocore:notifications-loaded', { detail: { unread: list.filter(n => !n.is_read).length } }));

/** Everything the software told this person. An alert opens the page it is about. */
const NotificationCenter: React.FC = () => {
  const [list, setList] = useState<Notification[] | null>(null);
  const [show, setShow] = useState<'NEW' | 'ALL' | null>(null), [search, setSearch] = useState('');
  const known = useRef<Set<number> | null>(null);
  const load = useCallback(async (quiet = false) => {
    try {
      const data = await apiService.getNotifications();
      if (known.current) data.filter(n => !known.current!.has(n.id) && !n.is_read).forEach(n => toast(n.message, { icon: '🔔' }));
      known.current = new Set(data.map(n => n.id));
      setList(data); news(data);
    } catch (e: any) { if (!quiet) toast.error(e.message || 'Could not load the alerts'); }
  }, []);
  useEffect(() => { load(); const id = setInterval(() => load(true), 60_000); return () => clearInterval(id); }, [load]);

  const unread = list?.filter(n => !n.is_read) || [], view = show ?? (unread.length ? 'NEW' : 'ALL');
  const paged = usePaged((list || []).filter(n => (view === 'ALL' || !n.is_read) && matchesSearch(search, [n.message, n.sender_name])), 25);
  const read = async (ids: number[]) => {
    const next = (list || []).map(n => (ids.includes(n.id) ? { ...n, is_read: true } : n));
    if (view === 'NEW') setShow('NEW');                                   // stay on the tab the person is reading
    setList(next); news(next);
    try { await apiService.markNotificationsAsRead(ids); } catch (e: any) { toast.error(e.message); load(); }
  };
  const clear = async () => {
    const n = (list || []).length - unread.length;
    if (!n || !await confirmDialog({ title: `Delete ${n} read alert${n === 1 ? '' : 's'}?`, tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.clearReadNotifications(); toast.success('Deleted'); load(); } catch (e: any) { toast.error(e.message); }
  };
  const target = (n: Notification) => { const tab = (n.link || '').split('/')[0]; return n.link && mayOpen(TAB_BY_ID[tab]) ? n.link : null; };

  return (
    <div className="space-y-5 max-w-4xl">
      <PageActions>
        <Button tone="secondary" icon="fa-check-double" disabled={!unread.length} onClick={() => read(unread.map(n => n.id))}>Mark all as read</Button>
        <Menu label="More" items={[{ label: 'Delete the read ones', icon: 'fa-trash', tone: 'danger', onClick: clear }]} />
      </PageActions>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs<'NEW' | 'ALL'> label="Which alerts" value={view} onChange={setShow} options={[{ value: 'NEW', label: 'New', count: unread.length }, { value: 'ALL', label: 'All' }]} />
        {(list?.length || 0) > 10 && <SearchBox value={search} onChange={setSearch} label="Find an alert" />}
      </div>
      <Card flush>
        {!list ? <p className="py-10 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-2xl" aria-label="Loading"></i></p>
          : !paged.rows.length ? <EmptyState icon="fa-bell" title={search ? 'Nothing found' : view === 'NEW' ? 'Nothing new' : 'No alerts yet'} hint={search ? undefined : 'Requests, decisions and reminders appear here.'} />
          : (
            <ul className="divide-y divide-slate-100">
              {paged.rows.map(n => {
                const to = target(n), [first, ...rest] = n.message.split('\n');
                const text = <><span className={`block text-sm break-words ${n.is_read ? 'text-slate-600' : 'font-semibold text-slate-800'}`}>{first}</span>{rest.length > 0 && <span className="block mt-1 text-sm text-slate-600 whitespace-pre-line break-words">{rest.join('\n')}</span>}</>;
                return (
                  <li key={n.id} className="px-4 sm:px-5 py-4 flex items-start gap-4">
                    <span className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${n.is_read ? 'bg-slate-100 text-slate-500' : 'bg-primary-50 text-primary-700'}`}><i className={`fas ${ICONS[n.type] || 'fa-circle-info'}`} aria-hidden="true"></i></span>
                    <div className="flex-1 min-w-0">
                      {to ? <a href={`#/${to}`} onClick={() => { if (!n.is_read) read([n.id]); }} className="block hover:underline">{text}</a> : text}
                      <p className="mt-1 text-xs text-slate-500" title={formatDateTime(n.timestamp)}>{n.sender_name && n.sender_name !== 'System' ? `${n.sender_name} · ` : ''}{formatAgo(n.timestamp)}</p>
                    </div>
                    {!n.is_read && <IconButton icon="fa-check" label="Mark as read" onClick={() => read([n.id])} />}
                  </li>
                );
              })}
            </ul>
          )}
        {paged.pager}
      </Card>
    </div>
  );
};
export default NotificationCenter;

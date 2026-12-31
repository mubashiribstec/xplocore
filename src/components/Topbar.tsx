import React, { useState } from 'react';
import { Session } from '../lib/permissions.ts';
import { Look, chooseLook, lookNow } from '../lib/look.ts';
import { Avatar, Menu } from './ui.tsx';

interface TopbarProps { session: Session; unread: number; onMenu: () => void; onOpen: (tab: string) => void; onSignOut: () => void; children?: React.ReactNode }

const LOOKS: [Look, string, string][] = [['LIGHT', 'Light background', 'fa-sun'], ['DARK', 'Dark background', 'fa-moon'], ['SYSTEM', 'As this computer is set', 'fa-circle-half-stroke']];

/** Line across the top: menu (phones), search, alerts and the signed-in person. */
const Topbar: React.FC<TopbarProps> = ({ session, unread, onMenu, onOpen, onSignOut, children }) => {
  const [, redraw] = useState(0);
  return (
  <header className="no-print sticky top-0 z-20 h-16 bg-white border-b border-slate-200 flex items-center gap-2 sm:gap-3 px-4 sm:px-6 lg:px-8">
    <button type="button" onClick={onMenu} aria-label="Open menu" className="lg:hidden w-10 h-10 shrink-0 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50"><i className="fas fa-bars" aria-hidden="true"></i></button>
    <div className="flex-1 min-w-0">{children}</div>
    <button type="button" onClick={() => onOpen('notifications')} aria-label={unread ? `Alerts, ${unread} new` : 'Alerts'} title="Alerts" className="relative w-10 h-10 shrink-0 rounded-xl text-slate-600 hover:bg-slate-100">
      <i className="fas fa-bell" aria-hidden="true"></i>
      {unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>
    <Menu label="Your account" className="flex items-center gap-2.5 rounded-xl p-1 sm:pr-3 hover:bg-slate-100 shrink-0"
      header={<><p className="font-semibold text-sm text-slate-800 truncate">{session.user.full_name}</p><p className="text-xs text-slate-500 truncate">@{session.user.username} · {session.role.label}</p></>}
      items={[
        { label: 'My account', icon: 'fa-user', onClick: () => onOpen('account') },
        ...LOOKS.map(([look, label, icon], i) => ({ label, icon, checked: lookNow() === look, divider: !i, onClick: () => { chooseLook(look); redraw(n => n + 1); } })),
        { label: 'Sign out', icon: 'fa-right-from-bracket', onClick: onSignOut, divider: true }
      ]}>
      <Avatar name={session.user.full_name} />
      <span className="hidden sm:block text-left min-w-0 max-w-40"><span className="block text-sm font-semibold text-slate-800 truncate">{session.user.full_name}</span><span className="block text-xs text-slate-500 truncate">{session.role.label}</span></span>
    </Menu>
  </header>
  );
};
export default Topbar;

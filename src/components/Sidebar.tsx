import React, { useState, useEffect, useMemo } from 'react';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { NAV_GROUPS } from '../nav.ts';
import { daysBetween, todayYmd } from '../lib/dates.ts';

interface SidebarProps {
  userName: string;
  roleLabel: string;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onLogout: () => void;
  onChangePassword?: () => void;
  onEditProfile?: () => void;
  appName?: string;
  logoIcon?: string;
  licenseExpiry?: string | null;
  /** Optional small numeric badges keyed by nav id. */
  badges?: Record<string, number>;
  /** Mobile drawer state controlled by parent. */
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({
  userName,
  roleLabel,
  activeTab,
  setActiveTab,
  onLogout,
  onChangePassword,
  onEditProfile,
  appName = 'Registry',
  logoIcon = 'fa-warehouse',
  licenseExpiry,
  badges = {},
  mobileOpen = false,
  onMobileClose
}) => {
  const handleNav = (tab: string) => {
    setActiveTab(tab);
    if (onMobileClose) onMobileClose();
  };
  const [unreadCount, setUnreadCount] = useState(0);

  const licenseStatus = useMemo(() => {
    if (!licenseExpiry) return { text: 'Unknown', color: 'slate' };
    const diffDays = daysBetween(todayYmd(), licenseExpiry);
    if (diffDays < 0) return { text: 'Expired', color: 'rose' };
    if (diffDays < 30) return { text: `${diffDays}d Left`, color: 'amber' };
    return { text: 'Active', color: 'emerald' };
  }, [licenseExpiry]);

  // One lightweight poll for the unread badge (the Alerts page reports its own count).
  useEffect(() => {
    let alive = true;
    const load = () => apiService.getUnreadCount().then(n => { if (alive) setUnreadCount(n); }).catch(() => {});
    load();
    const interval = setInterval(load, 60_000);
    const handler = (e: any) => { if (typeof e?.detail?.unread === 'number') setUnreadCount(e.detail.unread); };
    window.addEventListener('smartstock:notifications-loaded', handler);
    return () => { alive = false; clearInterval(interval); window.removeEventListener('smartstock:notifications-loaded', handler); };
  }, []);

  const navGroups = NAV_GROUPS;

  const mainName = appName.split(' ')[0];
  const suffix = appName.includes(' ') ? appName.split(' ').slice(1).join(' ') : '';

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-30 lg:hidden"
          onClick={onMobileClose}
        />
      )}
    <div className={`fixed inset-y-0 left-0 w-64 bg-white border-r border-slate-200 flex-col z-40 shadow-2xl lg:shadow-sm poppins overflow-y-auto custom-scrollbar transition-transform duration-200 ${mobileOpen ? 'flex translate-x-0' : '-translate-x-full lg:flex lg:translate-x-0'}`}>
      <div className="p-6 border-b border-slate-50 mb-4 sticky top-0 bg-white z-10">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 bg-primary-600 rounded-xl flex items-center justify-center text-white text-xl shadow-lg shadow-primary-100`}>
            <i className={`fas ${logoIcon}`}></i>
          </div>
          <h2 className="text-xl font-bold text-slate-800 poppins tracking-tight">
            {mainName}<span className={`text-primary-600`}>{suffix ? ` ${suffix}` : ''}</span>
          </h2>
        </div>
        {userName && (
          <div className="mt-4 p-3 bg-slate-50 rounded-xl border border-slate-100">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none mb-1">Authenticated</p>
            <p className="text-sm font-bold text-slate-800 truncate">{userName}</p>
            <div className="flex items-center gap-2 mt-1">
              <span className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-tighter bg-primary-50 text-primary-600 border border-primary-100`}>
                {roleLabel}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="px-4 pb-6 space-y-6 flex-1">
        {navGroups.map((group, groupIdx) => {
          const visibleItems = group.items.filter(i => can(i.permission));
          if (visibleItems.length === 0) return null;

          return (
            <div key={groupIdx}>
              <p className="px-4 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-3 opacity-60">{group.title}</p>
              <div className="space-y-1">
                {visibleItems.map(item => {
                  const badge = item.id === 'notifications' ? unreadCount : badges[item.id];
                  return (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => handleNav(item.id)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 rounded-2xl transition-all duration-200 group ${activeTab === item.id
                      ? `bg-primary-600 text-white shadow-xl shadow-primary-100`
                      : 'text-slate-500 hover:bg-slate-50'
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <i className={`fas ${item.icon} w-6 text-center ${activeTab === item.id ? 'text-white' : `text-slate-400 group-hover:text-primary-600`}`}></i>
                      <span className="font-bold text-sm">{item.label}</span>
                    </div>
                    {badge ? (
                      <span className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${activeTab === item.id ? 'bg-white/20 text-white' : 'bg-amber-50 text-amber-600'}`}>
                        {badge}
                      </span>
                    ) : null}
                  </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-6 border-t border-slate-50 space-y-3">
        <div className="px-4 py-3 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
          <div className="flex flex-col">
            <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">License</span>
            <span className={`text-[10px] font-bold text-${licenseStatus.color}-600`}>{licenseStatus.text}</span>
          </div>
          <i className={`fas fa-check-circle text-${licenseStatus.color}-500 text-sm`}></i>
        </div>

        {can('system.settings') && (
          <button
            onClick={() => handleNav('settings')}
            className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-2xl transition-all ${activeTab === 'settings' ? `bg-slate-800 text-white` : 'text-slate-500 hover:bg-slate-50'}`}
          >
            <i className="fas fa-cog w-6 text-center"></i>
            <span className="text-sm font-bold">Settings</span>
          </button>
        )}

        {onEditProfile && (
          <button
            onClick={() => { onEditProfile(); onMobileClose?.(); }}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-2xl text-slate-500 hover:bg-slate-50 transition font-bold text-sm"
          >
            <i className="fas fa-user-circle w-6 text-center"></i>
            <span>My Profile</span>
          </button>
        )}
        {onChangePassword && (
          <button
            onClick={() => { onChangePassword(); onMobileClose?.(); }}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-2xl text-slate-500 hover:bg-slate-50 transition font-bold text-sm"
          >
            <i className="fas fa-key w-6 text-center"></i>
            <span>Change Password</span>
          </button>
        )}

        <button
          onClick={onLogout}
          className="w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-rose-500 hover:bg-rose-50 transition font-bold text-sm"
        >
          <i className="fas fa-sign-out-alt w-6 text-center"></i>
          <span>Logout</span>
        </button>
      </div>
    </div>
    </>
  );
};

export default Sidebar;

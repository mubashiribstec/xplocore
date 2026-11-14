
import React, { useState, useEffect, useMemo } from 'react';
import { UserRole } from '../types.ts';
import { apiService } from '../api.ts';

interface SidebarProps {
  userRole: UserRole;
  activeTab: string;
  setActiveTab: (tab: any) => void;
  onLogout: () => void;
  onChangePassword?: () => void;
  onEditProfile?: () => void;
  permissions: string[];
  appName?: string;
  themeColor?: string;
  logoIcon?: string;
  licenseExpiry?: string;
  /** Optional small numeric badges keyed by nav id. */
  badges?: Record<string, number>;
  /** Mobile drawer state controlled by parent. */
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

interface NavItem {
  id: string;
  icon: string;
  label: string;
  permission?: string;
  badge?: number;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const Sidebar: React.FC<SidebarProps> = ({
  userRole,
  activeTab,
  setActiveTab,
  onLogout,
  onChangePassword,
  onEditProfile,
  permissions,
  appName = 'Registry',
  themeColor = 'indigo',
  logoIcon = 'fa-warehouse',
  licenseExpiry,
  badges = {},
  mobileOpen = false,
  onMobileClose
}) => {

  const handleNav = (tab: any) => {
    setActiveTab(tab);
    if (onMobileClose) onMobileClose();
  };
  const [unreadCount, setUnreadCount] = useState(0);
  const [userData, setUserData] = useState<any>(null);
  const isAdmin = userRole === UserRole.ADMIN;

  const hasPermission = (key: string) => isAdmin || permissions.includes(key);

  const licenseStatus = useMemo(() => {
    if (!licenseExpiry) return { text: 'Unknown', color: 'slate' };
    const expiry = new Date(licenseExpiry);
    const today = new Date();
    const diffDays = Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 3600 * 24));

    if (diffDays < 0) return { text: 'Expired', color: 'rose' };
    if (diffDays < 30) return { text: `${diffDays}d Left`, color: 'amber' };
    return { text: 'Active', color: 'emerald' };
  }, [licenseExpiry]);

  const fetchUnread = async () => {
    try {
      const userStr = localStorage.getItem('smartstock_user');
      if (userStr) {
        const user = JSON.parse(userStr);
        setUserData(user);
        const all = await apiService.getNotifications(user.id);
        setUnreadCount(all.filter(n => !n.is_read).length);
      }
    } catch (e) { }
  };

  useEffect(() => {
    fetchUnread();
    // Pause our poll while NotificationCenter is the active page — it's
    // already polling there every 60s, no point doubling the traffic.
    if (activeTab === 'notifications') return;
    const interval = setInterval(fetchUnread, 60_000);
    // Refresh once when the user comes back to a non-notifications tab from
    // notifications so the badge updates after they read things.
    return () => clearInterval(interval);
  }, [activeTab]);

  // Whenever NotificationCenter fires its own load it dispatches an event;
  // the sidebar piggy-backs on that to update its badge without an extra fetch.
  useEffect(() => {
    const handler = (e: any) => {
      if (typeof e?.detail?.unread === 'number') setUnreadCount(e.detail.unread);
    };
    window.addEventListener('smartstock:notifications-loaded', handler);
    return () => window.removeEventListener('smartstock:notifications-loaded', handler);
  }, []);

  const navGroups: NavGroup[] = [
    {
      title: 'Human Resources',
      items: [
        // Announcements + Alerts are intentionally public (everyone reads, alerts are per-user).
        { id: 'announcements', icon: 'fa-bullhorn', label: 'Announcements' },
        { id: 'employees', icon: 'fa-users-cog', label: 'Staff Directory', permission: 'hr.view' },
        { id: 'org-chart', icon: 'fa-sitemap', label: 'Org Chart', permission: 'hr.view' },
        { id: 'attendance', icon: 'fa-user-clock', label: 'Attendance', permission: 'hr.attendance' },
        { id: 'notifications', icon: 'fa-bell', label: 'Alerts', badge: unreadCount },
        { id: 'leaves', icon: 'fa-calendar-alt', label: 'Leaves', permission: 'hr.leaves' },
        { id: 'salaries', icon: 'fa-file-invoice-dollar', label: 'Payroll', permission: 'hr.salaries' },
      ]
    },
    {
      title: 'Inventory Control',
      items: [
        { id: 'dashboard', icon: 'fa-chart-pie', label: 'Dashboard', permission: 'inv.view' },
        { id: 'items', icon: 'fa-cube', label: 'Asset Registry', permission: 'inv.view' },
        { id: 'kits', icon: 'fa-cubes-stacked', label: 'Asset Kits', permission: 'inv.view' },
        { id: 'purchases', icon: 'fa-shopping-cart', label: 'Procurement', permission: 'inv.procure' },
        { id: 'reorder', icon: 'fa-cart-plus', label: 'Reorder Suggestions', permission: 'inv.procure' },
        { id: 'budgets', icon: 'fa-wallet', label: 'Budgets', permission: 'inv.budget' },
        { id: 'gate_pass', icon: 'fa-ticket-alt', label: 'Gate Pass', permission: 'inv.view' },
        { id: 'movements', icon: 'fa-exchange-alt', label: 'Movements', permission: 'inv.move' },
        { id: 'maintenance', icon: 'fa-tools', label: 'Maintenance', permission: 'inv.maintenance' },
        { id: 'sales', icon: 'fa-tags', label: 'Sales & Disposal', permission: 'inv.view' },
      ]
    },
    {
      title: 'Infrastructure',
      items: [
        { id: 'departments', icon: 'fa-building', label: 'Departments', permission: 'hr.departments' },
        { id: 'suppliers', icon: 'fa-truck-loading', label: 'Suppliers', permission: 'sys.suppliers' },
        { id: 'licenses', icon: 'fa-key', label: 'Software Licenses', permission: 'sys.licenses' },
      ]
    },
    {
      title: 'Access Control',
      items: [
        { id: 'user-mgmt', icon: 'fa-user-shield', label: 'Accounts', permission: 'hr.users' },
        { id: 'audit-logs', icon: 'fa-clipboard-list', label: 'Audit Log', permission: 'system.settings' },
        { id: 'system-health', icon: 'fa-heartbeat', label: 'System Health', permission: 'system.settings' },
      ]
    }
  ];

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
          <div className={`w-10 h-10 bg-${themeColor}-600 rounded-xl flex items-center justify-center text-white text-xl shadow-lg shadow-${themeColor}-100`}>
            <i className={`fas ${logoIcon}`}></i>
          </div>
          <h2 className="text-xl font-bold text-slate-800 poppins tracking-tight">
            {mainName}<span className={`text-${themeColor}-600`}>{suffix ? ` ${suffix}` : ''}</span>
          </h2>
        </div>
        {userData && (
          <div className="mt-4 p-3 bg-slate-50 rounded-xl border border-slate-100">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none mb-1">Authenticated</p>
            <p className="text-sm font-bold text-slate-800 truncate">{userData.full_name}</p>
            <div className="flex items-center gap-2 mt-1">
              <span className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-tighter bg-${themeColor}-50 text-${themeColor}-600 border border-${themeColor}-100`}>
                {userData.role}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="px-4 pb-6 space-y-6 flex-1">
        {navGroups.map((group, groupIdx) => {
          const visibleItems = group.items.filter(i => !i.permission || hasPermission(i.permission));
          if (visibleItems.length === 0) return null;

          return (
            <div key={groupIdx}>
              <p className="px-4 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-3 opacity-60">{group.title}</p>
              <div className="space-y-1">
                {visibleItems.map(item => {
                  const badge = item.badge ?? badges[item.id];
                  return (
                  <button
                    key={item.id}
                    onClick={() => handleNav(item.id)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 rounded-2xl transition-all duration-200 group ${activeTab === item.id
                      ? `bg-${themeColor}-600 text-white shadow-xl shadow-${themeColor}-100`
                      : 'text-slate-500 hover:bg-slate-50'
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <i className={`fas ${item.icon} w-6 text-center ${activeTab === item.id ? 'text-white' : `text-slate-400 group-hover:text-${themeColor}-600`}`}></i>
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

        {(isAdmin || hasPermission('system.settings')) && (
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

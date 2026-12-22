/** One definition of every screen: who may open it, its menu entry and title. */
export interface NavItem { id: string; icon: string; label: string; permission?: string | string[] }
export interface NavGroup { title: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'My work',
    items: [
      { id: 'home', icon: 'fa-house', label: 'Home' },
      { id: 'announcements', icon: 'fa-bullhorn', label: 'Announcements' },
      { id: 'notifications', icon: 'fa-bell', label: 'Alerts' },
      { id: 'my-payslips', icon: 'fa-receipt', label: 'My Payslips' }
    ]
  },
  {
    title: 'Human Resources',
    items: [
      { id: 'employees', icon: 'fa-users-cog', label: 'Staff Directory', permission: 'hr.view' },
      { id: 'org-chart', icon: 'fa-sitemap', label: 'Org Chart', permission: 'hr.view' },
      { id: 'attendance', icon: 'fa-user-clock', label: 'Attendance', permission: 'hr.attendance' },
      { id: 'leaves', icon: 'fa-calendar-alt', label: 'Leave', permission: 'hr.leaves' },
      { id: 'salaries', icon: 'fa-file-invoice-dollar', label: 'Payroll', permission: 'hr.salaries' }
    ]
  },
  {
    title: 'Assets',
    items: [
      { id: 'dashboard', icon: 'fa-chart-pie', label: 'Asset Overview', permission: 'inv.view' },
      { id: 'items', icon: 'fa-cube', label: 'Asset Register', permission: 'inv.view' },
      { id: 'kits', icon: 'fa-cubes-stacked', label: 'Asset Kits', permission: 'inv.view' },
      { id: 'purchases', icon: 'fa-shopping-cart', label: 'Procurement', permission: 'inv.procure' },
      { id: 'reorder', icon: 'fa-cart-plus', label: 'Reorder Suggestions', permission: 'inv.procure' },
      { id: 'budgets', icon: 'fa-wallet', label: 'Budgets', permission: 'inv.budget' },
      { id: 'gate_pass', icon: 'fa-ticket-alt', label: 'Gate Pass', permission: ['inv.view', 'inv.move'] },
      { id: 'movements', icon: 'fa-exchange-alt', label: 'Movements', permission: ['inv.move', 'inv.view'] },
      { id: 'maintenance', icon: 'fa-tools', label: 'Maintenance', permission: 'inv.maintenance' },
      { id: 'sales', icon: 'fa-tags', label: 'Sales & Disposal', permission: 'inv.view' }
    ]
  },
  {
    title: 'Organisation',
    items: [
      { id: 'departments', icon: 'fa-building', label: 'Departments', permission: 'hr.departments' },
      { id: 'suppliers', icon: 'fa-truck-loading', label: 'Suppliers', permission: 'sys.suppliers' },
      { id: 'licenses', icon: 'fa-key', label: 'Software Licences', permission: 'sys.licenses' },
      { id: 'reports', icon: 'fa-chart-column', label: 'Reports', permission: ['hr.attendance', 'hr.leaves', 'hr.salaries', 'inv.view', 'inv.move'] }
    ]
  },
  {
    title: 'Administration',
    items: [
      { id: 'user-mgmt', icon: 'fa-user-shield', label: 'Accounts', permission: 'hr.users' },
      { id: 'roles', icon: 'fa-id-badge', label: 'Roles & Permissions', permission: 'system.settings' },
      { id: 'audit-logs', icon: 'fa-clipboard-list', label: 'Audit Log', permission: 'system.settings' },
      { id: 'system-health', icon: 'fa-heartbeat', label: 'System Health', permission: 'system.settings' }
    ]
  }
];

// Reached from buttons rather than the main menu.
const EXTRA: NavItem[] = [
  { id: 'settings', icon: 'fa-cog', label: 'Settings', permission: 'system.settings' }
];

export const ALL_TABS: NavItem[] = [...NAV_GROUPS.flatMap(g => g.items), ...EXTRA];
export const TAB_BY_ID: Record<string, NavItem> = Object.fromEntries(ALL_TABS.map(t => [t.id, t]));

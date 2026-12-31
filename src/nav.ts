import { can, feature } from './lib/permissions.ts';

/** One definition of every screen: who may open it, its menu entry and title. */
export interface NavItem {
  id: string; icon: string; label: string;
  permission?: string | string[];
  /** Part of the software that must be switched on. */
  feature?: string;
  /** Other words people may search for. */
  words?: string;
}
export interface NavGroup { title: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'My work',
    items: [
      { id: 'home', icon: 'fa-house', label: 'Home', words: 'start dashboard today' },
      { id: 'announcements', icon: 'fa-bullhorn', label: 'Announcements', feature: 'announcements', words: 'news policy' },
      { id: 'notifications', icon: 'fa-bell', label: 'Alerts', words: 'notifications messages' },
      { id: 'my-assets', icon: 'fa-laptop', label: 'My assets', feature: 'assets', words: 'equipment laptop broken problem request ask need' },
      { id: 'my-payslips', icon: 'fa-receipt', label: 'My pay', feature: 'payroll', words: 'salary payslips advance loan' }
    ]
  },
  {
    title: 'Human resources',
    items: [
      { id: 'employees', icon: 'fa-users', label: 'Staff', permission: 'hr.view', words: 'employees directory people' },
      { id: 'org-chart', icon: 'fa-sitemap', label: 'Org chart', permission: 'hr.view', words: 'managers teams reporting' },
      { id: 'attendance', icon: 'fa-user-clock', label: 'Attendance', permission: 'hr.attendance', words: 'check in out time absent late' },
      { id: 'leaves', icon: 'fa-calendar-alt', label: 'Leave', permission: 'hr.leaves', words: 'vacation holiday sick time off' },
      { id: 'salaries', icon: 'fa-file-invoice-dollar', label: 'Payroll', permission: ['hr.salaries.view', 'hr.loans'], words: 'salary payslip pay advance loan bank' }
    ]
  },
  {
    title: 'Assets',
    items: [
      { id: 'dashboard', icon: 'fa-chart-pie', label: 'Asset overview', permission: 'inv.view', words: 'charts value' },
      { id: 'items', icon: 'fa-cube', label: 'Asset register', permission: 'inv.view', words: 'inventory equipment laptop tag label scan' },
      { id: 'requests', icon: 'fa-hand', label: 'Staff requests', permission: 'inv.requests', feature: 'requests', words: 'ask need problem report' },
      { id: 'maintenance', icon: 'fa-tools', label: 'Maintenance', permission: 'inv.maintenance', words: 'repair ticket broken service' },
      { id: 'purchases', icon: 'fa-shopping-cart', label: 'Purchases', permission: 'inv.procure', feature: 'purchasing', words: 'orders procurement buy reorder low stock delivery' },
      { id: 'budgets', icon: 'fa-wallet', label: 'Budgets', permission: 'inv.budget', feature: 'purchasing', words: 'money limit spent' },
      { id: 'kits', icon: 'fa-cubes-stacked', label: 'Kits', permission: 'inv.view', words: 'bundle set' },
      { id: 'gate_pass', icon: 'fa-ticket-alt', label: 'Gate passes', permission: ['inv.view', 'inv.move'], feature: 'gatepass', words: 'out return' },
      { id: 'stock-checks', icon: 'fa-clipboard-check', label: 'Stock checks', permission: 'inv.stockcheck', feature: 'stockcheck', words: 'audit count inventory missing scan' },
      { id: 'movements', icon: 'fa-exchange-alt', label: 'Movements', permission: ['inv.move', 'inv.view'], words: 'history ledger' },
      { id: 'sales', icon: 'fa-tags', label: 'Sold, scrapped, lost', permission: 'inv.view', words: 'disposal sales written off restore' }
    ]
  },
  {
    title: 'Organisation',
    items: [
      { id: 'departments', icon: 'fa-building', label: 'Departments', permission: 'hr.departments', words: 'teams' },
      { id: 'suppliers', icon: 'fa-truck-loading', label: 'Suppliers', permission: 'sys.suppliers', words: 'vendors' },
      { id: 'licenses', icon: 'fa-key', label: 'Software licences', permission: 'sys.licenses', words: 'keys seats subscriptions' },
      { id: 'reports', icon: 'fa-chart-column', label: 'Reports', permission: 'reports.view', words: 'export statistics' }
    ]
  },
  {
    title: 'Administration',
    items: [
      { id: 'user-mgmt', icon: 'fa-user-shield', label: 'Accounts', permission: 'hr.users', words: 'users logins password' },
      { id: 'roles', icon: 'fa-id-badge', label: 'Roles', permission: 'system.roles', words: 'permissions access rights' },
      { id: 'lists', icon: 'fa-list-check', label: 'Lists and fields', permission: ['system.lists', 'hr.calendar', 'hr.salaries.edit'], words: 'dropdown options holidays shifts own fields letters leave types allowances categories locations' },
      { id: 'audit-logs', icon: 'fa-clipboard-list', label: 'Audit log', permission: 'system.audit', words: 'history who changed' },
      { id: 'system-health', icon: 'fa-heart-pulse', label: 'System health', permission: ['system.settings', 'system.audit'], words: 'database status version' },
      { id: 'settings', icon: 'fa-gear', label: 'Settings', permission: ['system.settings', 'system.backup'], words: 'configuration company logo e-mail security backup licence' }
    ]
  }
];

/** Reached from the menu at the top right. */
const EXTRA: NavItem[] = [{ id: 'account', icon: 'fa-user', label: 'My account', words: 'profile password two-step devices phone address' }];

export const ALL_TABS: NavItem[] = [...NAV_GROUPS.flatMap(g => g.items), ...EXTRA];
export const TAB_BY_ID: Record<string, NavItem> = Object.fromEntries(ALL_TABS.map(t => [t.id, t]));
/** Screens that moved: old bookmarks and links in e-mails still work. */
export const MOVED: Record<string, [string, string]> = { reorder: ['purchases', 'reorder'] };
/** May the signed-in person open this screen? */
export const mayOpen = (t?: NavItem) => !!t && can(t.permission) && feature(t.feature);

import { can, feature, seesOthers } from './lib/permissions.ts';

/** One definition of every screen: who may open it, its menu entry and title. */
export interface NavItem {
  id: string; icon: string; label: string;
  permission?: string | string[];
  /** Part of the software that must be switched on. */
  feature?: string;
  /** Only for people who see others than themselves. */
  others?: boolean;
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
      { id: 'staff-overview', icon: 'fa-chart-line', label: 'Staff overview', permission: 'hr.view', others: true, words: 'charts headcount turnover joined left dashboard' },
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
      { id: 'dashboard', icon: 'fa-chart-pie', label: 'Asset overview', permission: 'inv.view', words: 'charts value dashboard worth age' },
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

/** The pages under "Lists and fields"; what each one can do is in components/Lists.tsx. */
export interface ListPage { title: string; icon: string; group: string; permission: string; feature?: string; words?: string }
const listPages = <K extends string>(p: Record<K, ListPage>) => p;
export const LIST_PAGES = listPages({
  'leave-types': { title: 'Leave types', icon: 'fa-calendar-alt', group: 'Working time', permission: 'system.lists', feature: 'leave', words: 'vacation sick casual allowance days a year carry over' },
  'holidays': { title: 'Holidays', icon: 'fa-umbrella-beach', group: 'Working time', permission: 'hr.calendar', words: 'public days off calendar' },
  'holiday-types': { title: 'Kinds of holiday', icon: 'fa-tag', group: 'Working time', permission: 'system.lists' },
  'shifts': { title: 'Shifts', icon: 'fa-clock', group: 'Working time', permission: 'hr.calendar', feature: 'attendance', words: 'night working hours late grace' },
  'job-titles': { title: 'Job titles', icon: 'fa-briefcase', group: 'Staff', permission: 'system.lists', words: 'designation position' },
  'document-types': { title: 'Kinds of document', icon: 'fa-file-lines', group: 'Staff', permission: 'system.lists', words: 'passport contract papers' },
  'leaving-reasons': { title: 'Reasons for leaving', icon: 'fa-door-open', group: 'Staff', permission: 'system.lists', words: 'resigned' },
  'letters': { title: 'Letters', icon: 'fa-envelope-open-text', group: 'Staff', permission: 'system.lists', words: 'certificate template offer experience' },
  'staff-fields': { title: 'Own staff fields', icon: 'fa-pen-ruler', group: 'Staff', permission: 'system.lists', words: 'custom extra columns people' },
  'salary-parts': { title: 'Allowances and deductions', icon: 'fa-coins', group: 'Pay', permission: 'hr.salaries.edit', feature: 'payroll', words: 'tax house rent provident fund bonus' },
  'payment-methods': { title: 'Ways to pay', icon: 'fa-money-check', group: 'Pay', permission: 'system.lists', feature: 'payroll', words: 'bank cash cheque' },
  'asset-categories': { title: 'Asset categories', icon: 'fa-cube', group: 'Assets', permission: 'system.lists', feature: 'assets', words: 'low stock reminder depreciation computers' },
  'locations': { title: 'Locations', icon: 'fa-location-dot', group: 'Assets', permission: 'system.lists', feature: 'assets', words: 'rooms offices store' },
  'budget-categories': { title: 'Kinds of budget', icon: 'fa-wallet', group: 'Assets', permission: 'system.lists', feature: 'purchasing' },
  'issue-types': { title: 'Kinds of fault', icon: 'fa-screwdriver-wrench', group: 'Assets', permission: 'system.lists', feature: 'maintenance', words: 'repair problem' },
  'asset-fields': { title: 'Own asset fields', icon: 'fa-pen-ruler', group: 'Assets', permission: 'system.lists', feature: 'assets', words: 'custom extra columns equipment' }
});

/** What people often want to do, offered by the search. Each screen opens the form named in the address. */
export interface QuickAction { label: string; icon: string; to: [string, string]; permission?: string | string[]; feature?: string; words?: string }
export const ACTIONS: QuickAction[] = [
  { label: 'Apply for leave', icon: 'fa-calendar-plus', to: ['leaves', 'new'], permission: 'hr.leaves', words: 'vacation sick day off request' },
  { label: 'Ask for equipment', icon: 'fa-hand', to: ['my-assets', 'ask'], feature: 'requests', words: 'need laptop phone request' },
  { label: 'Report a problem', icon: 'fa-screwdriver-wrench', to: ['my-assets', 'problem'], feature: 'requests', words: 'broken damaged repair' },
  { label: 'Add a staff member', icon: 'fa-user-plus', to: ['employees', 'new'], permission: 'hr.employees.manage', words: 'new employee hire person' },
  { label: 'Pay salaries', icon: 'fa-money-bill-wave', to: ['salaries', ''], permission: 'hr.salaries', words: 'payroll month' },
  { label: 'Post an announcement', icon: 'fa-bullhorn', to: ['announcements', 'new'], permission: 'hr.announce', feature: 'announcements', words: 'news policy tell everyone' },
  { label: 'Add an asset', icon: 'fa-plus', to: ['items', 'new'], permission: 'inv.manage', words: 'new item equipment register' },
  { label: 'Scan a label', icon: 'fa-qrcode', to: ['items', 'scan'], permission: 'inv.view', words: 'qr code barcode camera' },
  { label: 'Order something', icon: 'fa-shopping-cart', to: ['purchases', 'new'], permission: 'inv.procure', feature: 'purchasing', words: 'buy purchase new order' },
  { label: 'Open a repair ticket', icon: 'fa-tools', to: ['maintenance', 'new'], permission: 'inv.maintenance', words: 'fault broken maintenance new' },
  { label: 'Write a gate pass', icon: 'fa-ticket-alt', to: ['gate_pass', 'new'], permission: 'inv.move', feature: 'gatepass', words: 'take out new' },
  { label: 'Start a stock check', icon: 'fa-clipboard-check', to: ['stock-checks', 'new'], permission: 'inv.stockcheck', feature: 'stockcheck', words: 'count inventory' },
  { label: 'Create an account', icon: 'fa-user-shield', to: ['user-mgmt', 'new'], permission: 'hr.users', words: 'new login user' },
  { label: 'Add a supplier', icon: 'fa-truck-loading', to: ['suppliers', 'new'], permission: 'sys.suppliers', words: 'new vendor' }
];

/** Reached from the menu at the top right. */
const EXTRA: NavItem[] = [{ id: 'account', icon: 'fa-user', label: 'My account', words: 'profile password two-step devices phone address' }];

export const ALL_TABS: NavItem[] = [...NAV_GROUPS.flatMap(g => g.items), ...EXTRA];
export const TAB_BY_ID: Record<string, NavItem> = Object.fromEntries(ALL_TABS.map(t => [t.id, t]));
/** Screens that moved: old bookmarks and links in e-mails still work. */
export const MOVED: Record<string, [string, string]> = { reorder: ['purchases', 'reorder'] };
/** May the signed-in person open this screen? */
export const mayOpen = (t?: Pick<NavItem, 'permission' | 'feature' | 'others'>) => !!t && can(t.permission) && feature(t.feature) && (!t.others || seesOthers());

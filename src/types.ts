
export enum UserRole {
  ADMIN = 'ADMIN',
  STAFF = 'STAFF',
  TEAM_LEAD = 'TEAM_LEAD',
  MANAGER = 'MANAGER',
  HR = 'HR'
}

export interface User {
  id: string;
  username: string;
  password?: string;
  /** A built-in role id or any custom role created in Role Management. */
  role: UserRole | string;
  full_name: string;
  department: string;
  email?: string;
  is_active: boolean;
  force_password_change?: boolean;
  team_lead_id?: string;
  manager_id?: string;
  joining_date?: string;
  designation?: string;
  shift_start_time?: string;
  shift_id?: string | null;
  /** Linked staff record (set by the server). */
  employee_id?: string | null;
}

export interface AuditLogEntry {
  id: number;
  user_id: string;
  action: string;
  table_name: string;
  record_id: string;
  timestamp: string;
  details?: string | null;
  user_name?: string | null;
}

export interface LeaveBalance {
  id: string;
  user_id: string | null;
  employee_id?: string | null;
  leave_type: string;
  year: number;
  total_days: number;
  used_days: number;
  /** Days in requests that are still waiting for a decision. */
  pending_days?: number;
  remaining_days?: number;
}

export interface Role {
  id: string;
  label: string;
  description: string;
  permissions: string;
  color?: string;
  /** Whose HR data the role can see: everyone, own department, own team or only itself. */
  scope?: DataScope;
  /** Account managers may hand this role out although it contains access they lack. */
  delegable?: boolean;
}

export interface Employee {
  id: string;
  name: string;
  email: string;
  department: string;
  role: string;
  team_lead_id?: string;
  manager_id?: string;
  joining_date?: string;
  is_active?: boolean;
  base_salary?: number;
  probation_months?: number;
  /** Login linked to this staff record, if the person has one. */
  user_id?: string | null;
  last_increment_date?: string | null;
  shift_id?: string | null;
  leaving_date?: string | null;
  leaving_reason?: string | null;
  phone?: string | null;
  /** The rest is only sent to HR, payroll and the person themselves. */
  national_id?: string | null;
  address?: string | null;
  emergency_contact?: string | null;
  bank_account?: string | null;
}

/** Minimal person entry for asset pickers (no HR data). */
export interface PersonRef { id: string; name: string; department?: string | null }

export interface SalaryHistory {
  id: string;
  employee_id: string;
  employee_name: string;
  amount_paid: number;
  pf_deduction: number;
  bonus: number;
  payment_date: string;
  month_year: string;
  deduction?: number;
  base_salary?: number;
  earned_base?: number | null;
  unpaid_days?: number;
  notes?: string | null;
  paid_by?: string;
}

export interface AttendanceDeleteRequest {
  id: string;
  attendance_id: string;
  requested_by: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  timestamp: string;
  user_id?: string | null;
  decided_by?: string | null;
}

export interface AttendanceRecord {
  id: string;
  user_id: string | null;
  employee_id?: string | null;
  username: string;
  date: string;
  check_in: string | null;
  check_out: string | null;
  status: 'PRESENT' | 'LATE' | 'HALF-DAY' | 'ABSENT' | 'ON-LEAVE';
  location: string;
  logged_by?: string;
  note?: string | null;
}

export interface LeaveRequest {
  id: string;
  user_id: string | null;
  employee_id?: string | null;
  username: string;
  start_date: string;
  end_date: string;
  /** A value from the LEAVE_TYPE lookup list. */
  leave_type: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  logged_by?: string;
  /** Working days charged, computed by the server. */
  days?: number;
  half_day?: boolean;
  /** What the approver wrote when deciding. */
  decision_note?: string | null;
  decided_by?: string | null;
  decided_at?: string | null;
  created_at?: string | null;
}

export interface Holiday {
  id: string;
  date: string;
  label: string;
  type?: 'PUBLIC' | 'COMPANY' | 'OPTIONAL';
  recurring?: boolean;
}

export interface Shift {
  id: string;
  label: string;
  start_time: string;       // "HH:MM"
  end_time: string;         // "HH:MM"
  grace_minutes: number;
  working_days: string;     // CSV of day numbers, 0 = Sunday … 6 = Saturday
  color?: string;
}

export interface EmployeeDocument {
  id: string;
  employee_id: string;
  type?: string;
  original_filename: string;
  stored_filename: string;
  size: number;
  mime_type?: string;
  uploaded_by?: string;
  uploaded_at: string;
}

export interface LookupOption {
  id: string;
  category: string;
  value: string;
  label: string;
  sort_order: number;
  active: boolean;
  color?: string;
  /** Leave types only: days per year (empty = general default). */
  default_days?: number | null;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  type: 'GENERAL' | 'POLICY' | 'UPDATE' | 'EVENT' | string;
  audience?: 'ALL' | 'DEPT' | 'ROLE' | string;
  audience_value?: string;
  pinned?: boolean;
  posted_by?: string;
  posted_by_name?: string;
  posted_at: string;
  expires_at?: string;
  color?: string;
}

export const LOOKUP_CATEGORIES = [
  'LEAVE_TYPE',
  'ASSET_CATEGORY',
  'ISSUE_TYPE',
  'DOC_TYPE',
  'HOLIDAY_TYPE',
  'PERMISSION_KEY'
] as const;
export type LookupCategory = typeof LOOKUP_CATEGORIES[number];

export interface Notification {
  id: number;
  recipient_id: string;
  sender_name: string;
  message: string;
  type: string;
  is_read: boolean;
  timestamp: string;
}

export enum ItemStatus {
  IN_USE = 'IN-USE',
  ASSIGNED = 'ASSIGNED',
  AVAILABLE = 'AVAILABLE',
  BACKUP = 'BACKUP',
  FAULTY = 'FAULTY',
  PURCHASED = 'PURCHASED',
  SCRAPPED = 'SCRAPPED',
  SOLD = 'SOLD'
}

export type GatePassType = 'IN' | 'OUT';

export interface GatePassRecord {
  id: string;
  itemId: string;
  itemName: string;
  type: GatePassType;
  personName: string;
  contact?: string;
  reason: string;
  date: string;
  time?: string;
  expectedReturn?: string;
  status: 'OPEN' | 'CLOSED';
  returned_at?: string | null;
}

export interface InventoryItem {
  id: string;
  name: string;
  model: string;
  category: string;
  serial: string;
  status: ItemStatus;
  location: string;
  assignedTo: string;
  department: string;
  purchaseDate: string;
  assignmentDate?: string;
  warranty: string;
  cost: number;
  budget_id?: string;
  cpu?: string;
  ram?: string;
  storage?: string;
  specs?: string;
  salePrice?: number;
  buyerName?: string;
  buyerContact?: string;
  saleDate?: string;
  /** Per-item reorder threshold. Stock <= this raises a low-stock alert. */
  low_stock_threshold?: number;
  /** Yearly straight-line depreciation rate (percent). */
  depreciation_rate_yearly?: number;
  /** Filename inside the item-images uploads dir (set by the upload endpoint). */
  image?: string;
  /** When this item is a member of a kit, the parent kit item's id. */
  kit_parent_id?: string | null;
  /** True when this item *is* the kit itself (parent row). */
  is_kit?: boolean;
  /** Staff record the asset is assigned to (name is kept in assignedTo). */
  assigned_employee_id?: string | null;
  supplier?: string | null;
  description?: string | null;
  condition_status?: string | null;
}

export interface Movement {
  id: string;
  date: string;
  item: string;
  from: string;
  to: string;
  employee: string;
  department: string;
  status: string;
  item_id?: string | null;
  note?: string | null;
  logged_by?: string | null;
}

export interface Supplier {
  id: string;
  name: string;
  contact_person: string;
  phone?: string;
  email: string;
  address?: string;
  category: string;
  rating: number;
}

export interface LocationRecord {
  id: string;
  name: string;
}

export interface Category {
  id: string;
  name: string;
  icon: string;
}

export interface License {
  id: string | number;
  softwareName: string;
  keyString: string;
  seatsTotal: number;
  seatsUsed: number;
  expiryDate: string;
  supplier?: string;
  cost?: number;
}

export interface MaintenanceLog {
  id: string | number;
  itemId: string;
  issueType: string;
  description: string;
  cost: number;
  status: 'OPEN' | 'PENDING' | 'FIXED' | 'SCRAPPED';
  isRepairable: boolean;
  startDate: string;
}

export interface DashboardStats {
  purchased: number;
  assigned: number;
  backup: number;
  faulty: number;
}

export interface SystemSettings {
  id: string;
  software_name: string;
  primary_color: string;
  system_id?: string;
  license_key?: string;
  license_expiry?: string;
  /** Computed by the server; the client never decodes the key itself. */
  license_valid?: boolean;
  license_reason?: string;
  is_db_connected?: boolean;
  /** True once an admin has saved the organisation time zone. */
  timezone_confirmed?: boolean;
  /** Prefix for generated asset tags, e.g. IBS-AST-000123. */
  id_prefix?: string;
  /** Default working days, CSV with 0 = Sunday. */
  working_days?: string;
  /** Days before this are never absences. */
  attendance_start_date?: string | null;
  audit_retention_days?: number;
  notification_retention_days?: number;
  software_logo?: string;
  software_description?: string;
  min_checkout_hours?: number;
  working_hours_start?: string;
  working_hours_end?: string;
  currency_symbol?: string;
  timezone?: string;
  default_leave_days?: number;
  smtp_host?: string;
  smtp_port?: number;
  smtp_secure?: boolean;
  smtp_user?: string;
  smtp_password?: string;
  smtp_from?: string;
  public_url?: string;
  // Payroll
  pf_amount?: number;
  pf_percent_of_base?: number;
  pf_eligible_after_months?: number;
  annual_increment_percent?: number;
  default_probation_months?: number;
}

export interface SystemInfo {
  counts: Record<string, number | null>;
  db_bytes: number;
  node: string;
  uptime_seconds: number;
  memory: Record<string, number>;
  env: string;
  smtp_configured: boolean;
  system_id?: string;
  software_name?: string;
  license_expiry?: string;
  server_time: string;
  table_count?: number;
  db_version?: string;
  schema_version?: number;
}

// Allowed Tailwind theme accent colors. Listed explicitly so the JIT compiler
// keeps the matching utility classes (see index.html safelist).
export const THEME_COLORS = [
  'indigo', 'rose', 'emerald', 'amber', 'blue', 'violet', 'cyan', 'teal', 'slate'
] as const;
export type ThemeColor = typeof THEME_COLORS[number];

export type DataScope = 'ALL' | 'DEPARTMENT' | 'TEAM' | 'SELF';
export const DATA_SCOPES: { value: DataScope; label: string; desc: string }[] = [
  { value: 'ALL', label: 'Everyone', desc: 'Sees and manages records of all staff' },
  { value: 'DEPARTMENT', label: 'Own department', desc: 'Limited to people in the same department' },
  { value: 'TEAM', label: 'Own team', desc: 'Limited to people who report to them' },
  { value: 'SELF', label: 'Self only', desc: 'Only their own attendance, leave and profile' }
];

// Must match server/authz/permissions.js. "View" keys open a screen; the
// manage / approve keys allow changing other people's records.
export const PERMISSION_GROUPS = {
  'Human Resources': [
    { key: 'hr.view', label: 'Staff directory', desc: 'Open the staff directory and org chart' },
    { key: 'hr.employees.manage', label: 'Manage staff', desc: 'Add, edit and remove staff records and documents' },
    { key: 'hr.attendance', label: 'Attendance', desc: 'Open attendance and check in / out' },
    { key: 'hr.attendance.manage', label: 'Manage attendance', desc: 'Record or correct attendance for others, holidays and shifts' },
    { key: 'hr.leaves', label: 'Leave', desc: 'Open leave and request time off' },
    { key: 'hr.leaves.approve', label: 'Approve leave', desc: 'Approve or reject requests and set allowances' },
    { key: 'hr.salaries', label: 'Payroll', desc: 'Run payroll, see salaries, apply increments' },
    { key: 'hr.announce', label: 'Announcements', desc: 'Post and edit announcements' },
  ],
  'Inventory Control': [
    { key: 'inv.view', label: 'View stock', desc: 'Open the dashboard, asset register and kits' },
    { key: 'inv.manage', label: 'Manage assets', desc: 'Add, edit, assign, return and dispose of assets' },
    { key: 'inv.move', label: 'Movements', desc: 'Gate passes, assignments and the ledger' },
    { key: 'inv.maintenance', label: 'Maintenance', desc: 'Log and resolve faulty assets' },
    { key: 'inv.procure', label: 'Procurement', desc: 'Register purchases and reorders' },
    { key: 'inv.budget', label: 'Budgets', desc: 'Manage budgets' },
  ],
  'Infrastructure': [
    { key: 'sys.suppliers', label: 'Vendors', desc: 'Manage supplier contacts' },
    { key: 'sys.licenses', label: 'Software', desc: 'Manage product licences' },
  ],
  'Access Control': [
    { key: 'hr.users', label: 'Manage accounts', desc: 'Create and edit user logins' },
    { key: 'hr.departments', label: 'Manage departments', desc: 'Configure organisational units' },
  ],
  'System': [
    { key: 'system.settings', label: 'System config', desc: 'Settings, roles, lists, licence, backup, audit log' },
  ]
};

export interface PayrollRow {
  employee_id: string;
  name: string;
  department?: string;
  joining_date?: string | null;
  base_salary: number;
  /** Salary for the part of the month the person was employed (= base for a full month). */
  earned_base: number;
  employed_days: number;
  leaving_date?: string | null;
  /** Nothing recorded all month: attendance is probably not kept for this person. */
  no_attendance: boolean;
  salary_missing: boolean;
  months_of_service: number | null;
  on_probation: boolean;
  pf_deduction: number;
  increment_due: boolean;
  attendance: { present: number; late: number; half_day: number; on_leave: number; unpaid_leave: number; absent: number; working_days: number };
  unpaid_days: number;
  suggested_deduction: number;
  total_pf: number;
  paid: SalaryHistory | null;
}
export interface PayrollPreview { month: string; month_year: string; rows: PayrollRow[] }

export interface AttendanceSummaryRow {
  employee_id: string;
  user_id: string | null;
  name: string;
  department?: string;
  is_active: boolean;
  working_days: number;
  month_working_days: number;
  present: number;
  late: number;
  half_day: number;
  on_leave: number;
  unpaid_leave: number;
  absent: number;
  unpaid_days: number;
  /** Day of month -> P present, L late, D half-day, V leave, U unpaid leave, A absent, H holiday, O day off. */
  days: Record<number, string>;
}
export interface AttendanceSummary { month: string; today: string; now: string; server_stamped: boolean; rows: AttendanceSummaryRow[] }

export interface Department {
  id: string;
  name: string;
  manager?: string;
  head?: string;
  budget_id?: string;
  location?: string;
  budget_allocated?: number;
}

export interface PersonalBudget {
  id: string;
  person_name: string;
  total_limit: number;
  spent_amount: number;
  category: string;
  frequency?: 'ONE-TIME' | 'MONTHLY' | 'ANNUAL';
  notes?: string;
  department_id?: string;
}

/** Home screen data; a part is null when the role has no access to it. */
export interface HomeData {
  today: string;
  /** Current time in the organisation's time zone. */
  now: string;
  me: {
    attendance: { open: AttendanceRecord | null; today: AttendanceRecord | null } | null;
    balances: LeaveBalance[] | null;
    requests: LeaveRequest[] | null;
    assets: Pick<InventoryItem, 'id' | 'name' | 'serial' | 'category' | 'assignmentDate'>[];
  };
  announcements: Announcement[];
  holidays: { date: string; label: string }[];
  approvals: { leave: LeaveRequest[] | null; removals: { id: string; requested_by: string; reason: string }[] | null } | null;
  away: { username: string; leave_type: string; end_date: string }[] | null;
  inventory: {
    low_stock: { category: string; available: number; threshold: number }[] | null;
    overdue_passes: { id: string; itemName: string; personName: string; expectedReturn: string }[] | null;
    warranties: { id: string; name: string; warranty: string }[] | null;
  } | null;
}

export interface ReportInfo { id: string; title: string; hint: string }
export interface ReportColumn { key: string; label: string; type?: 'number' | 'money' | 'date' | 'datetime'; total?: boolean }
export interface ReportResult { id: string; title: string; from: string; to: string; columns: ReportColumn[]; rows: Record<string, unknown>[]; totals: Record<string, number> }

export interface DaySheetData {
  date: string; today: string; holiday: boolean;
  rows: {
    employee_id: string; name: string; department: string | null; has_login: boolean; self: boolean; working: boolean;
    shift_start: string; shift_end: string; leave: { type: string; half_day: boolean } | null;
    record: { id: string; status: string; check_in: string | null; check_out: string | null; note: string | null } | null;
  }[];
}
export interface ImportResult {
  created: number; updated: number; skipped: number; failed: number; errors: string[]; notes: string[];
  used_columns: { head: string; column: string }[]; ignored_columns: string[];
}
export type ContactDetails = Pick<Employee, 'phone' | 'address' | 'emergency_contact'>;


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
  role: UserRole;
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
}

export interface AuditLogEntry {
  id: number;
  user_id: string;
  action: string;
  table_name: string;
  record_id: string;
  timestamp: string;
}

export interface LeaveBalance {
  id: string;
  user_id: string | null;
  employee_id?: string | null;
  leave_type: string;
  year: number;
  total_days: number;
  used_days: number;
}

export interface Role {
  id: string;
  label: string;
  description: string;
  permissions: string;
  color?: string;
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
}

export interface SalaryHistory {
  id: string;
  employee_id: string;
  employee_name: string;
  amount_paid: number;
  pf_deduction: number;
  bonus: number;
  payment_date: string;
  month_year: string;
}

export interface AttendanceDeleteRequest {
  id: string;
  attendance_id: string;
  requested_by: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  timestamp: string;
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
}

export interface LeaveRequest {
  id: string;
  user_id: string | null;
  employee_id?: string | null;
  username: string;
  start_date: string;
  end_date: string;
  leave_type: 'VACATION' | 'SICK' | 'CASUAL' | 'OTHER';
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  logged_by?: string;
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
  working_days: string;     // CSV of ISO day numbers e.g. "1,2,3,4,5"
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
  is_db_connected?: boolean;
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
}

// Allowed Tailwind theme accent colors. Listed explicitly so the JIT compiler
// keeps the matching utility classes (see index.html safelist).
export const THEME_COLORS = [
  'indigo', 'rose', 'emerald', 'amber', 'blue', 'violet', 'cyan', 'teal', 'slate'
] as const;
export type ThemeColor = typeof THEME_COLORS[number];

export const PERMISSION_GROUPS = {
  'Human Resources': [
    { key: 'hr.view', label: 'View Staff', desc: 'Access to staff directory' },
    { key: 'hr.attendance', label: 'Attendance', desc: 'Manage check-ins/outs' },
    { key: 'hr.leaves', label: 'Leaves', desc: 'Approve or reject leave requests' },
    { key: 'hr.salaries', label: 'Payroll', desc: 'Manage salary increments' },
  ],
  'Inventory Control': [
    { key: 'inv.view', label: 'View Stock', desc: 'Access to inventory ledger' },
    { key: 'inv.move', label: 'Movements', desc: 'Track assignments & transfers' },
    { key: 'inv.maintenance', label: 'Maintenance', desc: 'Manage faulty assets' },
    { key: 'inv.procure', label: 'Procurement', desc: 'Register new purchases' },
    { key: 'inv.budget', label: 'Budgets', desc: 'Manage departmental budgets' },
  ],
  'Infrastructure': [
    { key: 'sys.suppliers', label: 'Vendors', desc: 'Manage supplier contacts' },
    { key: 'sys.licenses', label: 'Software', desc: 'Manage product licenses' },
  ],
  'Access Control': [
    { key: 'hr.users', label: 'Manage Accounts', desc: 'Create/edit users and roles' },
    { key: 'hr.departments', label: 'Manage Departments', desc: 'Configure organizational units' },
  ],
  'System': [
    { key: 'system.settings', label: 'System Config', desc: 'Branding and License settings' },
    { key: 'system.users', label: 'User Control', desc: 'Manage staff accounts' },
  ]
};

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

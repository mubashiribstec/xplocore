
export interface User {
  id: string;
  username: string;
  password?: string;
  role?: string;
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
  /** May check in from anywhere, whatever the network rule says. */
  remote_checkin?: boolean;
  /** Access this person has on top of, or in spite of, the role. */
  permission_overrides?: { add: string[]; remove: string[] };
  /** Further departments whose records the person sees. */
  scope_departments?: string[];
  locked?: boolean;
  /** What this account may do and the reader may not: an administrator looks after its sign-in. */
  beyond?: string;
  totp_enabled?: boolean;
  last_login_at?: string | null;
  online_at?: string | null;
}

export interface AuditLogEntry {
  id: number;
  user_id: string;
  action: string;
  table_name: string;
  record_id: string;
  timestamp: string;
  /** Text, or { changes: { field: [old, new] } }, { created }, { deleted }. */
  details?: any;
  user_name?: string | null;
  ip?: string | null;
}

export interface LeaveBalance {
  id: string;
  user_id: string | null;
  employee_id?: string | null;
  leave_type: string;
  year: number;
  /** Days of the year itself, without what was carried over. */
  total_days: number;
  carried_days?: number;
  used_days: number;
  /** Days in requests that are still waiting for a decision. */
  pending_days?: number;
  remaining_days?: number;
  /** Typed in for this person instead of following the rules. */
  set_by_hand?: boolean;
  carried_by_hand?: boolean;
  /** What the rules would give. */
  rule_days?: number;
  rule_carried?: number;
}
export interface PersonBalances { employee_id: string; user_id: string | null; name: string; department?: string | null; balances: LeaveBalance[] }

export interface Role {
  id: string;
  label: string;
  description: string;
  permissions: string;
  color?: string;
  /** Whose HR data the role can see: everyone, own department, own team or only itself. */
  scope?: DataScope;
  /** Which assets the role sees. */
  asset_scope?: 'ALL' | 'DEPARTMENT' | 'SELF';
  /** Active accounts with this role. */
  people?: number;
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
  date_of_birth?: string | null;
  /** Values of own fields: { fieldId: value }. */
  custom?: Record<string, any>;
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
  /** YYYY-MM */
  month?: string | null;
  allowances?: number | null;
  other_deductions?: number | null;
  overtime_hours?: number | null;
  overtime_pay?: number | null;
  loan_deduction?: number | null;
  rounding?: number | null;
  payment_method?: string | null;
  payment_ref?: string | null;
  /** How the amounts came about; missing on payslips from before 3.0. */
  breakdown?: {
    allowances?: PayLine[]; deductions?: PayLine[]; pf_label?: string; carry?: PayCarry | null; job_title?: string; department?: string;
    loans?: { id: string; kind: string; amount: number; balance: number }[]; attendance?: Record<string, number>;
  } | null;
}
export interface PayLine { id?: string; label: string; amount: number }
/** Unpaid days of the month before that were only known after it was paid (negative: paid after all). */
export interface PayCarry { month: string; label: string; days: number; amount: number }

/** A change of an own attendance entry that staff ask for and a manager decides. */
export interface AttendanceCorrection {
  id: string;
  kind?: 'REMOVE' | 'CHANGE' | 'ADD' | null;
  attendance_id: string | null;
  employee_id?: string | null;
  date?: string | null;
  check_in?: string | null;
  check_out?: string | null;
  decision_note?: string | null;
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
  /** Set when two approvals are needed and the first is given. */
  first_approved_by?: string | null;
}
export interface LeaveCalendar {
  month: string; from: string; to: string; holidays: string[];
  /** `leave_type` is empty when the viewer may only know who is away. */
  rows: { id: string; person: string; username: string; department?: string | null; start_date: string; end_date: string; half_day: boolean; status: 'PENDING' | 'APPROVED'; leave_type: string | null; self: boolean }[];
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
  title?: string | null;
  /** Passports, visas, contracts … that end on a day. */
  expires_on?: string | null;
  original_filename: string;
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
  /** Leave types only: unused days that move to the next year. */
  carry_forward_max?: number | null;
  /** Leave types only: must be asked for this many days ahead. */
  notice_days?: number | null;
  /** Asset categories only: remind when this many or fewer are in stock (empty = never). */
  min_stock?: number | null;
  /** Asset categories only: loss of value in percent a year (empty = the one from Settings). */
  depreciation?: number | null;
}
export type LookupCategory = 'LEAVE_TYPE' | 'ASSET_CATEGORY' | 'BUDGET_CATEGORY' | 'ISSUE_TYPE' | 'DOC_TYPE' | 'HOLIDAY_TYPE' | 'PAYMENT_METHOD' | 'JOB_TITLE' | 'LOCATION' | 'LEAVING_REASON';
/** A field an administrator added to staff records or assets. */
export interface CustomField { id: string; entity: 'employees' | 'items'; label: string; type: 'TEXT' | 'NUMBER' | 'DATE' | 'CHOICE' | 'YESNO'; options?: string | null; required: boolean; private: boolean; active: boolean; sort_order: number }
export interface LetterTemplate { id: string; name: string; body: string; active: boolean; sort_order: number }
export interface SalaryComponent { id: string; label: string; kind: 'EARNING' | 'DEDUCTION'; method: 'FIXED' | 'PERCENT'; amount: number; applies_to: 'ALL' | 'SELECTED'; active: boolean; sort_order: number }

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
  /** Readers must confirm that they have read it. */
  needs_ack?: boolean;
  /** The signed-in person has confirmed. */
  acked?: boolean;
}

export interface Notification {
  id: number;
  recipient_id: string;
  sender_name: string;
  message: string;
  type: string;
  is_read: boolean;
  timestamp: string;
  /** The page it is about, for example "leaves" or "items/AST-000001". */
  link?: string | null;
}

export enum ItemStatus {
  IN_USE = 'IN-USE',
  ASSIGNED = 'ASSIGNED',
  AVAILABLE = 'AVAILABLE',
  BACKUP = 'BACKUP',
  FAULTY = 'FAULTY',
  PURCHASED = 'PURCHASED',
  SCRAPPED = 'SCRAPPED',
  SOLD = 'SOLD',
  LOST = 'LOST'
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
  /** Yearly straight-line depreciation rate (percent). */
  depreciation_rate_yearly?: number | null;
  /** Serviced every so many months, and when it is due next. */
  service_months?: number | null;
  next_maintenance?: string | null;
  /** When the holder confirmed that they received it. */
  confirmed_at?: string | null;
  /** Values of the own fields, by field id. */
  custom?: Record<string, any>;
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
}
export interface ItemDocument { id: string; title?: string | null; original_filename: string; size: number; mime_type?: string; uploaded_at: string }
/** Everything about one asset. */
export interface AssetAbout { item: InventoryItem; contents: InventoryItem[]; tickets: MaintenanceLog[]; passes: GatePassRecord[]; files: ItemDocument[] }
/** What a person has themselves. */
export type OwnAsset = Pick<InventoryItem, 'id' | 'name' | 'model' | 'serial' | 'category' | 'location' | 'assignmentDate' | 'confirmed_at' | 'image' | 'is_kit' | 'kit_parent_id'>;

/** Something staff ask the asset team. */
export interface AssetRequest {
  id: string; kind: 'ITEM' | 'PROBLEM' | 'RETURN' | 'LOST'; status: 'PENDING' | 'ACCEPTED' | 'DONE' | 'REJECTED' | 'CANCELLED';
  user_id?: string; employee_id?: string | null; person_name?: string; department?: string | null;
  category?: string | null; item_id?: string | null; item_name?: string | null; details?: string | null; urgency: 'NORMAL' | 'HIGH';
  created_at: string; decided_at?: string | null; decision_note?: string | null;
  /** The asset handed out, or the maintenance ticket. */
  result_id?: string | null;
}
export interface StockCheck {
  id: string; title: string; department?: string | null; location?: string | null; category?: string | null; status: 'OPEN' | 'CLOSED';
  started_by?: string; started_at: string; closed_at?: string | null; note?: string | null; expected: number; found: number; missing: number; extra: number;
}
export interface StockCheckLine {
  id: string; item_id: string; item_name: string; serial?: string | null; /** Where it should be. */ expected?: string | null; result: 'FOUND' | 'MISSING' | 'EXTRA' | null;
  note?: string | null; checked_at?: string | null; checked_by?: string | null; status?: string; category?: string; location?: string;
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
  /** Seats given to people by name, and how many of them have left the company. */
  seats_named?: number;
  seats_left?: number;
}
export interface LicenseSeat { id: string; employee_id?: string | null; person_name: string; department?: string | null; is_active?: boolean | number | null; note?: string | null; assigned_at: string }

export interface MaintenanceLog {
  id: string | number;
  itemId: string;
  issueType: string;
  description: string;
  cost: number;
  status: 'OPEN' | 'PENDING' | 'FIXED' | 'CLOSED' | 'SCRAPPED';
  isRepairable: boolean;
  startDate: string;
  vendor?: string | null;
  /** The repair should be finished by this day. */
  due_on?: string | null;
  /** The person can go on using it while the ticket is open. */
  still_used?: boolean;
  resolution?: string | null;
  resolved_at?: string | null;
  /** Who had it before the repair. */
  holder_name?: string | null;
  request_id?: string | null;
}

interface PerMonth { month: string; n: number; /** Only with the permission to see prices. */ cost?: number }
export interface AssetOverviewData {
  total: number;
  states: { stock: number; people: number; broken: number; order: number };
  value: { cost: number; today: number } | null;
  categories: { id: string; stock: number; people: number; broken: number; order: number; n: number }[];
  departments: { name: string | null; n: number }[];
  ages: { years: number | null; n: number }[];
  bought: PerMonth[];
  repairs: PerMonth[] | null;
  alerts: NonNullable<HomeData['inventory']>;
}
/** A part is null without the permission for it, or when it is switched off. */
export interface StaffOverviewData {
  total: number;
  months: { month: string; n: number; joined: number; left: number }[];
  departments: { name: string | null; n: number }[];
  service: { years: number | null; n: number }[];
  days: { date: string; n: number; late: number }[] | null;
  leave: { type: string; n: number }[] | null;
  pay: PerMonth[] | null;
}

/** Every setting the server sends to this person; see server/settings-fields.js for the full list. */
export interface SystemSettings {
  id: string;
  software_name: string;
  software_description?: string | null;
  software_logo?: string;
  primary_color: string;
  default_theme?: 'LIGHT' | 'DARK' | 'SYSTEM';
  login_message?: string | null;
  company_name?: string | null;
  company_logo?: string | null;
  company_tax_id?: string | null;
  company_phone?: string | null;
  company_email?: string | null;
  company_website?: string | null;
  company_address?: string | null;
  document_footer?: string | null;
  currency_symbol?: string;
  timezone?: string;
  /** True once an admin has saved the organisation time zone. */
  timezone_confirmed?: boolean;
  /** Computed by the server; the client never decodes the key itself. */
  license_valid?: boolean;
  license_reason?: string | null;
  license_name?: string | null;
  license_trial?: boolean;
  license_expiry?: string | null;
  system_id?: string;
  [key: string]: any;
}

export type FieldType = 'text' | 'area' | 'number' | 'bool' | 'choice' | 'time' | 'days' | 'date' | 'zone' | 'colour' | 'icon' | 'email' | 'url' | 'secret';
/** Describes one control; used by the Settings screen, the list editors and own fields. */
export interface FieldDef {
  key: string; label: string; type: FieldType; hint?: string; options?: [string, string][];
  min?: number; max?: number; step?: number | 'any'; rows?: number; unit?: string; required?: boolean; money?: boolean; placeholder?: string;
  /** Use the full width of the form. */
  wide?: boolean;
  /** Only useful while this other setting is on. */
  needs?: string;
}
export interface SettingsForm {
  groups: { id: string; title: string; icon: string; hint: string; feature?: string }[];
  fields: (FieldDef & { group: string; default: any })[];
}
export interface PermissionCatalog {
  groups: { group: string; items: { key: string; label: string; hint: string; off: boolean; mine: boolean }[] }[];
  implies: Record<string, string[]>;
  /** The roles the reader may give to others. */
  may_give: string[];
  features: { key: string; label: string }[];
}
export interface DeviceSession { id: string; created_at: string; last_seen_at: string; ip: string; user_agent: string; remember: boolean; current: boolean }

/** `made_at` is local time of the company, as in the name of the file. */
export interface Backup { name: string; size: number; kind: 'daily' | 'manual' | 'update' | 'restore' | 'reset' | 'other'; label: string; made_at: string }
export interface HealthCheck { id: string; /** `advice` is worth improving, a `problem` should be solved now. */ state: 'ok' | 'advice' | 'problem'; title: string; text: string; /** Page and section where it can be changed. */ to?: [string, string] }
export interface SystemInfo {
  checks: HealthCheck[];
  stored: { label: string; n: number; size?: string }[];
  details: [string, string][];
  server_time: string;
  uptime_seconds: number;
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
  { value: 'DEPARTMENT', label: 'Own department', desc: 'People in the same department, plus departments added to the account' },
  { value: 'TEAM', label: 'Own team', desc: 'Limited to people who report to them' },
  { value: 'SELF', label: 'Self only', desc: 'Only their own attendance, leave and profile' }
];
export const ASSET_SCOPES: { value: 'ALL' | 'DEPARTMENT' | 'SELF'; label: string; desc: string }[] = [
  { value: 'ALL', label: 'All assets', desc: 'The whole register' },
  { value: 'DEPARTMENT', label: 'Own department', desc: 'Assets of the same department, plus departments added to the account' },
  { value: 'SELF', label: 'Own assets', desc: 'Only what is assigned to the person' }
];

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
  attendance: { present: number; late: number; half_day: number; on_leave: number; unpaid_leave: number; absent: number; working_days: number; days_off_worked: number; hours: number };
  unpaid_days: number;
  suggested_deduction: number;
  total_pf: number;
  paid: SalaryHistory | null;
  self: boolean;
  /** Only for people who may see private details. */
  bank_account?: string | null;
  day_value: number;
  late_days: number;
  allowances: PayLine[];
  other_deductions: PayLine[];
  carry: PayCarry | null;
  overtime_info: { hours: number; hours_off: number; amount: number } | null;
  bonus: number; overtime: number; deduction: number; loan: number;
  /** What the amounts would be without changes by hand. */
  suggested: { bonus: number; overtime: number; deduction: number; loan: number };
  changed: string[];
  notes: string | null;
  loans: { id: string; kind: string; balance: number; instalment: number }[];
  rounding: number;
  net: number;
  method: string | null;
}
export interface Loan {
  id: string; employee_id: string; employee_name: string; kind: 'ADVANCE' | 'LOAN'; amount: number; instalment: number; start_month: string; reason?: string | null;
  status: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'PAID' | 'WRITTEN_OFF'; balance: number; created_at: string; decision_note?: string | null; payments?: LoanPayment[];
}
export interface LoanPayment { id?: string; loan_id: string; month?: string | null; amount: number; method: 'PAYROLL' | 'DIRECT' | string; note?: string | null; paid_at: string; recorded_by_name?: string | null }
export interface SalaryOverview {
  employee_id: string; name: string; base_salary: number; last_increment_date?: string | null;
  /** Newest first; `from_month` is empty for the first salary. */
  rates: { from_month: string | null; base_salary: number; reason?: string | null; created_at?: string | null }[];
  parts: { id: string; label: string; kind: 'EARNING' | 'DEDUCTION'; method: 'FIXED' | 'PERCENT'; default_amount: number; applies_to: 'ALL' | 'SELECTED'; applies: boolean; own_amount: number | null; amount: number }[];
}
export interface Letter { title: string; body: string; missing: string[]; today: string }
export interface PayrollPreview { month: string; month_year: string; /** The month is over. */ finished?: boolean; rows: PayrollRow[] }

export interface AttendanceSummaryRow {
  employee_id: string;
  user_id: string | null;
  name: string;
  department?: string;
  is_active: boolean;
  /** Entries of the month. */
  records: number;
  working_days: number;
  month_working_days: number;
  present: number;
  late: number;
  half_day: number;
  on_leave: number;
  unpaid_leave: number;
  absent: number;
  /** Came although it was a day off or a holiday. */
  days_off_worked: number;
  unpaid_days: number;
  hours: number;
  overtime: number;
  overtime_off: number;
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
  /** Spent in the present period (month, budget year, or altogether). */
  spent_amount: number;
  spent_total?: number;
  period_from?: string | null;
  period_to?: string | null;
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
  /** False until an administrator confirmed the time zone. */
  server_stamped: boolean;
  me: {
    attendance: { open: AttendanceRecord | null; today: AttendanceRecord | null; /** An entry that was never closed. */ forgotten: AttendanceRecord | null } | null;
    balances: LeaveBalance[] | null;
    requests: LeaveRequest[] | null;
    assets: Pick<InventoryItem, 'id' | 'name' | 'serial' | 'category' | 'assignmentDate' | 'confirmed_at' | 'kit_parent_id'>[];
    /** Own requests to the asset team that are still open. */
    asked: Pick<AssetRequest, 'id' | 'kind' | 'category' | 'item_name' | 'details' | 'status' | 'created_at'>[];
    loans: Pick<Loan, 'id' | 'kind' | 'amount' | 'instalment' | 'balance' | 'status'>[];
    to_acknowledge: Pick<Announcement, 'id' | 'title' | 'type' | 'posted_at'>[];
  };
  announcements: Announcement[];
  holidays: { date: string; label: string }[];
  approvals: { leave: LeaveRequest[] | null; corrections: AttendanceCorrection[] | null; loans: Loan[] | null; requests: AssetRequest[] | null } | null;
  /** How the people the viewer looks after are doing right now. */
  team: { total: number; in: number; done: number; late: number; on_leave: number; absent: number; off: number; waiting: string[] } | null;
  away: { username: string; leave_type: string; end_date: string; half_day?: boolean }[] | null;
  people: {
    probation?: { id: string; name: string; date: string }[]; leaving?: { id: string; name: string; date: string }[];
    documents?: { id: string; name: string; what: string; date: string }[]; birthdays?: { name: string; date: string }[];
  } | null;
  /** First steps of a new installation. */
  setup: { id: 'company' | 'region' | 'departments' | 'staff' | 'holidays' | 'email'; done: boolean }[] | null;
  inventory: {
    low_stock: { category: string; label: string; available: number; threshold: number }[] | null;
    overdue_passes: { id: string; itemName: string; personName: string; expectedReturn: string }[] | null;
    warranties: { id: string; name: string; warranty: string }[] | null;
    services: { id: string; name: string; date: string }[] | null;
    /** Repairs that should be finished by now. */
    repairs: { id: string; itemId: string; name: string; vendor?: string | null; date: string }[] | null;
    licences: { id: string; name: string; date: string }[] | null;
  } | null;
}

export interface ReportInfo { id: string; title: string; hint: string; group: string; /** Looks at the time to come, for example papers that expire. */ ahead?: boolean; /** How things are now; there is no period. */ now?: boolean }
export interface ReportColumn { key: string; label: string; type?: 'number' | 'money' | 'date' | 'datetime'; total?: boolean }
export interface ReportResult { id: string; title: string; from: string; to: string; columns: ReportColumn[]; rows: Record<string, unknown>[]; totals: Record<string, number> }

export interface DaySheetData {
  date: string; today: string; holiday: boolean;
  rows: {
    employee_id: string; name: string; department: string | null; has_login: boolean; self: boolean; working: boolean;
    /** The day is part of a payslip and cannot be changed. */
    locked: boolean;
    shift_start: string; shift_end: string; leave: { type: string; half_day: boolean } | null;
    record: { id: string; status: string; check_in: string | null; check_out: string | null; note: string | null } | null;
  }[];
}
export interface ImportResult {
  dry_run: boolean;
  created: number; updated: number; skipped: number; failed: number; errors: string[]; notes: string[];
  used_columns: { head: string; column: string }[]; ignored_columns: string[];
}
export type ContactDetails = Pick<Employee, 'phone' | 'address' | 'emergency_contact'>;

/** One result of the search: what it opens, and what is shown about it. */
export interface SearchHit { to: [string, string]; title: string; sub?: string; status?: string; note?: string | null; exact?: boolean }
export interface SearchGroup { id: string; label: string; icon: string; more: boolean; rows: SearchHit[] }

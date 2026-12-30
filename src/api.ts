import { Announcement, AttendanceRecord, AttendanceSummary, AuditLogEntry, ContactDetails, CustomField, DaySheetData, Department, DeviceSession, EmployeeDocument, Holiday, HomeData, ImportResult, InventoryItem, LeaveBalance, LeaveRequest, LookupOption, Notification, PayrollPreview, PermissionCatalog, PersonalBudget, ReportInfo, ReportResult, Role, SalaryHistory, SettingsForm, Shift, SystemInfo, SystemSettings, User } from './types.ts';
import type { Session } from './lib/permissions.ts';
import { datetimeLocal } from './lib/dates.ts';

const API_BASE = '/api';
// Tables whose id is a meaningful key typed by an admin (see server NATURAL_KEY_TABLES).
const NATURAL_KEY = new Set(['roles', 'holidays', 'shifts', 'lookup_options']);

// Versions before 3 kept the sign-in here; the browser now holds it in a cookie scripts cannot read.
localStorage.removeItem('xplocore_token');

export class ApiError extends Error {
  /** `field` names the setting or form field that is wrong, when the server knows. */
  constructor(message: string, public status: number, public code?: string, public field?: string) { super(message); }
}

let signedIn = false;
const sessionEnded = () => {
  if (!signedIn) return;
  signedIn = false;
  window.dispatchEvent(new CustomEvent('xplocore:session-expired'));
};
/** All tabs of a browser share one sign-in, so they are told when it changes. */
const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('xplocore');
const tellOtherTabs = () => tabs?.postMessage('session');
export const onOtherTabSignIn = (fn: () => void) => { if (tabs) tabs.onmessage = fn; };

export interface StartData { settings: SystemSettings; session: Session | null; lookups?: LookupOption[]; custom_fields?: CustomField[] }
interface RequestOptions { body?: unknown; form?: FormData; blob?: boolean; /** Automatic refreshing, which must not keep an unattended session alive. */ background?: boolean }

/** Single entry point for every call: parses errors and handles the end of the session. */
async function request<T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  // The server only accepts changes that carry this header, which other websites cannot send.
  const headers: Record<string, string> = { 'X-Requested-With': 'XploCore' };
  if (opts.background) headers['X-Background'] = '1';
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/${path}`, { method, headers, body });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({} as any));
    if (res.status === 401) sessionEnded();
    // Something about the account changed meanwhile: look again what it may and must do.
    if (['PASSWORD_CHANGE_REQUIRED', 'TWO_FACTOR_SETUP_REQUIRED', 'LICENSE_REQUIRED'].includes(err.code)) window.dispatchEvent(new CustomEvent('xplocore:session-changed'));
    throw new ApiError(err.error || `Request failed (${res.status})`, res.status, err.code, err.field);
  }
  if (opts.blob) return (await res.blob()) as unknown as T;
  return res.json();
}

const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

const enc = encodeURIComponent;
const qs = (params: Record<string, unknown>) => {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') p.set(k, String(v)); });
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const apiService = {
  // ------------------------------------------------------------------ session
  /** Null when the account also needs a code from the phone; call again with it. */
  async login(username: string, password: string, more: { code?: string; remember?: boolean } = {}): Promise<Session | null> {
    const r = await request('POST', 'login', { body: { username, password, ...more } });
    if (r.two_factor_required) return null;
    signedIn = true;
    tellOtherTabs();
    return r;
  },
  async logout() {
    signedIn = false;                                   // the answer "not signed in" is fine here
    await request('POST', 'logout').catch(() => { /* offline: the session ends by itself */ });
    tellOtherTabs();
  },
  /** Settings, session and the small lists, in one call. Without a sign-in only the public part. */
  async start(): Promise<StartData> { const r = await request<StartData>('GET', 'start'); signedIn = !!r.session; return r; },
  getSession(): Promise<Session> { return request('GET', 'me'); },
  updateMe(patch: Partial<Pick<User, 'full_name' | 'email'> & ContactDetails> & { current_password?: string }): Promise<Session> { return request('POST', 'me', { body: patch }); },
  getMyContact(): Promise<ContactDetails> { return request('GET', 'my/contact'); },
  changePassword(currentPassword: string, newPassword: string) { return request('POST', 'users/change-password', { body: { currentPassword, newPassword } }); },
  forgotPassword(username: string, email: string) { return request('POST', 'forgot-password', { body: { username, email } }); },
  resetPassword(token: string, newPassword: string) { return request('POST', 'reset-password', { body: { token, newPassword } }); },
  getMySessions(): Promise<DeviceSession[]> { return request('GET', 'me/sessions'); },
  endSession(id: string) { return request('DELETE', `me/sessions/${enc(id)}`); },
  endOtherSessions() { return request('POST', 'me/sessions/end-others', { body: {} }); },
  twoFactorSetup(password: string): Promise<{ secret: string; uri: string }> { return request('POST', 'two-factor/setup', { body: { password } }); },
  twoFactorEnable(code: string): Promise<{ recovery_codes: string[] }> { return request('POST', 'two-factor/enable', { body: { code } }); },
  twoFactorDisable(password: string) { return request('POST', 'two-factor/disable', { body: { password } }); },
  newRecoveryCodes(password: string): Promise<{ recovery_codes: string[] }> { return request('POST', 'two-factor/recovery-codes', { body: { password } }); },

  // ------------------------------------------------------------------ settings
  getSettings(): Promise<SystemSettings> { return request('GET', 'settings'); },
  async updateSettings(s: Partial<SystemSettings>): Promise<SystemSettings> {
    return (await request('POST', 'settings', { body: s })).settings;
  },
  async activateLicense(license_key: string): Promise<SystemSettings> {
    return (await request('POST', 'license/activate', { body: { license_key } })).settings;
  },
  getSettingsForm(): Promise<SettingsForm> { return request('GET', 'settings/form'); },
  async uploadLogo(file: File): Promise<SystemSettings> {
    const form = new FormData();
    form.append('file', file);
    return (await request('POST', 'settings/logo', { form })).settings;
  },
  async removeLogo(): Promise<SystemSettings> { return (await request('DELETE', 'settings/logo')).settings; },
  logoUrl(name: string) { return `${API_BASE}/settings/logo?v=${enc(name)}`; },
  getPermissions(): Promise<PermissionCatalog> { return request('GET', 'permissions'); },
  getSystemInfo(): Promise<SystemInfo> { return request('GET', 'system-info'); },
  testSmtp(to: string) { return request('POST', 'smtp/test', { body: { to } }); },
  factoryReset(password: string) { return request('POST', 'admin/factory-reset', { body: { password, confirm: 'RESET' } }); },

  // ------------------------------------------------------------------ generic data
  async get<T>(path: string, params: Record<string, unknown> = {}): Promise<T[]> {
    const result = await request('GET', `${path}${qs(params)}`);
    return Array.isArray(result) ? result : (result.data || []);
  },
  getPaginated<T>(path: string, page = 1, limit = 50, params: Record<string, unknown> = {}): Promise<{ data: T[]; total: number; page: number; limit: number }> {
    return request('GET', `${path}${qs({ page, limit, ...params })}`);
  },
  /** Create a record. The server assigns the id (except for admin-keyed tables). */
  create(path: string, data: any): Promise<{ id: string; warning?: string }> { return request('POST', path, { body: data }); },
  /** Change only the fields given; everything else on the record is kept. */
  update(path: string, id: string | number, data: any): Promise<{ id: string; warning?: string }> {
    return request('PUT', `${path}/${enc(String(id))}`, { body: data });
  },
  del(path: string, id: string | number) { return request('DELETE', `${path}/${enc(String(id))}`); },
  /** Save a form: update when it has an id (and is not flagged new), otherwise create. */
  genericSave(endpoint: string, data: any, opts: { isNew?: boolean } = {}) {
    const isNew = opts.isNew ?? !data?.id;
    if (isNew) {
      if (NATURAL_KEY.has(endpoint)) return this.create(endpoint, data);
      const { id: _ignored, ...rest } = data || {};
      return this.create(endpoint, rest);
    }
    return this.update(endpoint, data.id, data);
  },
  genericDelete(endpoint: string, id: any) { return this.del(endpoint, id); },
  post(path: string, data: any) { return request('POST', path, { body: data }); },

  async exportCsv(module: string) { saveBlob(await request<Blob>('GET', `${module}/export`, { blob: true }), `${module}_export.csv`); },
  /** With `dry`, the server only says what would happen. */
  importSpreadsheet(module: string, file: File, dry = false): Promise<ImportResult> {
    const form = new FormData();
    form.append('file', file);
    return request('POST', `${enc(module)}/import${dry ? '?dry=1' : ''}`, { form });
  },
  async downloadTemplate(module: string) { saveBlob(await request<Blob>('GET', `${enc(module)}/template`, { blob: true }), `${module}_template.xlsx`); },
  async downloadBackup() {
    saveBlob(await request<Blob>('GET', 'backup', { blob: true }), `xplocore-backup-${new Date().toISOString().slice(0, 10)}.json`);
  },
  restoreBackup(backup: any) { return request('POST', 'restore', { body: { backup } }); },

  // ------------------------------------------------------------------ people
  getUsers(): Promise<User[]> { return this.get('users'); },
  /** Names and reporting lines of all accounts (no e-mail, no credentials). */
  getDirectory(): Promise<User[]> { return this.get('directory'); },
  createUser(user: Partial<User> & { password: string; base_salary?: number; employee_id?: string }): Promise<{ id: string; employee_id: string }> {
    return request('POST', 'users', { body: user });
  },
  updateUser(id: string, patch: Partial<User> & { password?: string }) { return request('PUT', `users/${enc(id)}`, { body: patch }); },
  deleteUser(id: string) { return this.del('users', id); },
  /** sign-out, unlock or reset-two-factor */
  accountAction(userId: string, action: 'sign-out' | 'unlock' | 'reset-two-factor') { return request('POST', `users/${enc(userId)}/${action}`, { body: {} }); },
  adminResetUserPassword(userId: string): Promise<{ link: string; emailed: boolean; email: string | null; username: string }> {
    return request('POST', `users/${enc(userId)}/reset-link`, { body: {} });
  },
  getRoles(): Promise<Role[]> { return this.get('roles'); },
  getDepartments(): Promise<Department[]> { return this.get('departments'); },
  getHolidays(): Promise<Holiday[]> { return this.get('holidays'); },
  getShifts(): Promise<Shift[]> { return this.get('shifts'); },
  getAnnouncements(): Promise<Announcement[]> { return this.get('announcements'); },
  acknowledge(id: string) { return request('POST', `announcements/${enc(id)}/ack`, { body: {} }); },
  getAcknowledgements(id: string): Promise<{ id: string; full_name: string; department?: string; acked_at: string | null }[]> { return this.get(`announcements/${enc(id)}/acks`); },

  // ------------------------------------------------------------------ home, payslips, reports
  getHome(): Promise<HomeData> { return request('GET', 'home'); },
  getMyPayslips(): Promise<SalaryHistory[]> { return this.get('my/payslips'); },
  getReports(): Promise<ReportInfo[]> { return this.get('reports'); },
  runReport(id: string, params: { from: string; to: string; department?: string }): Promise<ReportResult> { return request('GET', `reports/${enc(id)}${qs(params)}`); },
  async exportReport(id: string, params: { from: string; to: string; department?: string }) {
    saveBlob(await request<Blob>('GET', `reports/${enc(id)}${qs({ ...params, format: 'csv' })}`, { blob: true }), `${id}_${params.from}_${params.to}.csv`);
  },
  getStaffAssets(employeeId: string): Promise<InventoryItem[]> { return this.get(`employees/${enc(employeeId)}/assets`); },

  // ------------------------------------------------------------------ attendance
  getAttendance(params: { from?: string; to?: string } = {}): Promise<AttendanceRecord[]> { return this.get('attendance', params); },
  checkIn(): Promise<{ id: string; date: string; check_in: string; status: string }> {
    return request('POST', 'attendance/check-in', { body: { client_time: datetimeLocal() } });
  },
  checkOut(): Promise<{ id: string; check_out: string; minutes: number }> {
    return request('POST', 'attendance/check-out', { body: { client_time: datetimeLocal() } });
  },
  getAttendanceSummary(month: string): Promise<AttendanceSummary> { return request('GET', `attendance/summary${qs({ month })}`); },
  getDaySheet(date: string): Promise<DaySheetData> { return request('GET', `attendance/day${qs({ date })}`); },
  saveDaySheet(date: string, entries: { employee_id: string; status: string; check_in: string; check_out: string }[]): Promise<{ saved: number; errors: { employee_id: string; error: string }[] }> {
    return request('POST', 'attendance/day', { body: { date, entries } });
  },
  requestAttendanceDelete(attendance_id: string, reason: string) { return request('POST', 'attendance_delete_requests', { body: { attendance_id, reason } }); },
  decideAttendanceDelete(id: string, status: 'APPROVED' | 'REJECTED') {
    return request('POST', `attendance_delete_requests/${enc(id)}/decision`, { body: { status } });
  },

  // ------------------------------------------------------------------ leave
  getLeaveRequests(): Promise<LeaveRequest[]> { return this.get('leave_requests'); },
  createLeave(l: Partial<LeaveRequest>): Promise<{ id: string; days: number }> { return request('POST', 'leave_requests', { body: l }); },
  updateLeave(id: string, l: Partial<LeaveRequest>): Promise<{ id: string; days: number }> { return request('PUT', `leave_requests/${enc(id)}`, { body: l }); },
  decideLeave(id: string, status: 'APPROVED' | 'REJECTED' | 'CANCELLED', note?: string) {
    return request('POST', `leave_requests/${enc(id)}/decision`, { body: { status, note } });
  },
  deleteLeaveRequest(id: string) { return this.del('leave_requests', id); },
  getLeaveBalances(identityId: string, year?: number, kind: 'user' | 'employee' = 'user'): Promise<LeaveBalance[]> {
    return request('GET', `leave-balances/${enc(identityId)}${qs({ year, kind: kind === 'employee' ? 'employee' : undefined })}`);
  },
  allocateLeave(b: { user_id?: string | null; employee_id?: string | null; leave_type: string; year: number; total_days: number }) {
    return request('POST', 'leave-balances', { body: b });
  },

  // ------------------------------------------------------------------ payroll
  getPayrollPreview(month: string): Promise<PayrollPreview> { return request('GET', `payroll/preview${qs({ month })}`); },
  paySalary(p: { employee_id: string; month: string; bonus?: number; deduction?: number; unpaid_days?: number; notes?: string }): Promise<{ id: string; amount_paid: number; pf_deduction: number; month_year: string }> {
    return request('POST', 'salary_history', { body: p });
  },
  applyIncrement(employeeId: string, percent?: number): Promise<{ base_salary: number; previous: number; percent: number }> {
    return request('POST', `employees/${enc(employeeId)}/increment`, { body: { percent } });
  },

  // ------------------------------------------------------------------ inventory
  getBudgets(): Promise<PersonalBudget[]> { return this.get('budgets'); },
  receiveItem(id: string, body: { location?: string; serial?: string } = {}) { return request('POST', `items/${enc(id)}/receive`, { body }); },
  createItems(item: Partial<InventoryItem>, quantity: number, serials: string[]): Promise<{ ids: string[]; warning?: string }> {
    return request('POST', 'items/batch', { body: { item, quantity, serials } });
  },
  assignItem(id: string, body: { employee_id?: string; assignedTo?: string; department?: string; location?: string; note?: string }) {
    return request('POST', `items/${enc(id)}/assign`, { body });
  },
  returnItem(id: string, body: { status?: 'AVAILABLE' | 'BACKUP' | 'FAULTY'; note?: string } = {}) { return request('POST', `items/${enc(id)}/return`, { body }); },
  disposeItem(id: string, body: { mode?: 'SOLD' | 'SCRAPPED'; salePrice?: number; buyerName?: string; buyerContact?: string; saleDate?: string; note?: string }) {
    return request('POST', `items/${enc(id)}/dispose`, { body });
  },
  closeGatePass(id: string) { return request('POST', `gate_passes/${enc(id)}/close`, { body: {} }); },
  itemImageUrl(itemId: string, bust?: string | number) {
    return `${API_BASE}/items/${enc(itemId)}/image${bust ? `?v=${enc(String(bust))}` : ''}`;
  },
  fetchItemImage(itemId: string, bust?: string | number): Promise<Blob> {
    return request<Blob>('GET', `items/${enc(itemId)}/image${bust ? `?v=${enc(String(bust))}` : ''}`, { blob: true });
  },
  uploadItemImage(itemId: string, file: File): Promise<{ image: string }> {
    const form = new FormData();
    form.append('file', file);
    return request('POST', `items/${enc(itemId)}/image`, { form });
  },
  deleteItemImage(itemId: string) { return request('DELETE', `items/${enc(itemId)}/image`); },

  // ------------------------------------------------------------------ documents
  getEmployeeDocuments(empId: string): Promise<EmployeeDocument[]> { return this.get(`employees/${enc(empId)}/documents`); },
  uploadEmployeeDocument(empId: string, file: File, about: { type: string; title?: string; expires_on?: string }) {
    const form = new FormData();
    for (const [k, v] of Object.entries(about)) if (v) form.append(k, v);
    form.append('file', file);
    return request('POST', `employees/${enc(empId)}/documents`, { form });
  },
  async downloadEmployeeDocument(docId: string, filename: string) {
    saveBlob(await request<Blob>('GET', `employee-documents/${enc(docId)}`, { blob: true }), filename);
  },
  updateEmployeeDocument(docId: string, about: { type?: string; title?: string; expires_on?: string }) { return request('PUT', `employee-documents/${enc(docId)}`, { body: about }); },
  deleteEmployeeDocument(docId: string) { return this.del('employee-documents', docId); },

  // ------------------------------------------------------------------ notifications / audit
  getNotifications(): Promise<Notification[]> { return this.get('notifications'); },
  async getUnreadCount(): Promise<number> { return (await request('GET', 'notifications/unread-count', { background: true })).count; },
  createNotification(n: { recipient_id: string; message: string; type?: string }) { return request('POST', 'notifications', { body: n }); },
  markNotificationsAsRead(ids: number[]) { return request('POST', 'notifications/read', { body: { ids } }); },
  clearReadNotifications() { return request('POST', 'notifications/clear-read', { body: {} }); },
  getAuditLogs(filters: Record<string, unknown>): Promise<{ data: AuditLogEntry[]; total: number }> { return request('GET', `audit-logs${qs(filters)}`); }
};

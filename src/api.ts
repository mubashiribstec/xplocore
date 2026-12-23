import { Announcement, AttendanceRecord, AttendanceSummary, AuditLogEntry, ContactDetails, DaySheetData, Department, EmployeeDocument, Holiday, HomeData, ImportResult, InventoryItem, LeaveBalance, LeaveRequest, LookupOption, Notification, PayrollPreview, PersonalBudget, ReportInfo, ReportResult, Role, SalaryHistory, Shift, SystemInfo, SystemSettings, User } from './types.ts';
import type { Session } from './lib/permissions.ts';
import { datetimeLocal } from './lib/dates.ts';

const API_BASE = '/api';
const TOKEN_KEY = 'xplocore_token';
// Tables whose id is a meaningful key typed by an admin (see server NATURAL_KEY_TABLES).
const NATURAL_KEY = new Set(['roles', 'holidays', 'shifts', 'lookup_options']);

const getToken = () => localStorage.getItem(TOKEN_KEY);
export const hasToken = () => !!getToken();

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

let unauthorizedHandled = false;
const handleUnauthorized = () => {
  if (unauthorizedHandled) return;
  unauthorizedHandled = true;
  localStorage.removeItem(TOKEN_KEY);
  window.dispatchEvent(new CustomEvent('xplocore:session-expired'));
};

interface RequestOptions { body?: unknown; form?: FormData; auth?: boolean; blob?: boolean }

/** Single entry point for every call: adds the token, parses errors, handles expiry. */
async function request<T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token && opts.auth !== false) headers.Authorization = `Bearer ${token}`;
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
    if (res.status === 401 && token && opts.auth !== false) {
      handleUnauthorized();
      throw new ApiError(err.error || 'Session expired. Please log in again.', 401);
    }
    if (err.code === 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new CustomEvent('xplocore:password-change-required'));
    throw new ApiError(err.error || `Request failed (${res.status})`, res.status, err.code);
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

// Lookups change rarely; cache them so every form does not refetch the table.
let lookupCache: Promise<LookupOption[]> | null = null;

export const apiService = {
  // ------------------------------------------------------------------ session
  async login(username: string, password: string): Promise<Session> {
    const { token } = await request('POST', 'login', { body: { username, password }, auth: false });
    localStorage.setItem(TOKEN_KEY, token);
    unauthorizedHandled = false;
    return this.getSession();
  },
  async logout() {
    if (getToken()) { try { await request('POST', 'logout'); } catch { /* offline: clear locally anyway */ } }
    localStorage.removeItem(TOKEN_KEY);
    unauthorizedHandled = false;
    lookupCache = null;
  },
  getSession(): Promise<Session> { return request('GET', 'me'); },
  updateMe(patch: Partial<Pick<User, 'full_name' | 'email'> & ContactDetails>): Promise<Session> { return request('POST', 'me', { body: patch }); },
  getMyContact(): Promise<ContactDetails> { return request('GET', 'my/contact'); },
  async refreshToken() {
    const { token } = await request('POST', 'refresh');
    localStorage.setItem(TOKEN_KEY, token);
  },
  async changePassword(currentPassword: string, newPassword: string) {
    const r = await request('POST', 'users/change-password', { body: { currentPassword, newPassword } });
    if (r?.token) localStorage.setItem(TOKEN_KEY, r.token);
  },
  forgotPassword(username: string, email: string) {
    return request('POST', 'forgot-password', { body: { username, email }, auth: false }).catch(() => ({}));
  },
  resetPassword(token: string, newPassword: string) {
    return request('POST', 'reset-password', { body: { token, newPassword }, auth: false });
  },

  // ------------------------------------------------------------------ settings
  getSettings(): Promise<SystemSettings> { return request('GET', 'settings'); },
  async updateSettings(s: Partial<SystemSettings>): Promise<SystemSettings> {
    return (await request('POST', 'settings', { body: s })).settings;
  },
  async activateLicense(license_key: string): Promise<SystemSettings> {
    return (await request('POST', 'license/activate', { body: { license_key } })).settings;
  },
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
  importSpreadsheet(module: string, source: string | File): Promise<ImportResult> {
    if (typeof source === 'string') return request('POST', `${enc(module)}/import`, { body: { csv: source } });
    const form = new FormData();
    form.append('file', source);
    return request('POST', `${enc(module)}/import`, { form });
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
  adminResetUserPassword(userId: string): Promise<{ link: string; emailed: boolean; email: string | null; username: string }> {
    return request('POST', `users/${enc(userId)}/reset-link`, { body: {} });
  },
  getRoles(): Promise<Role[]> { return this.get('roles'); },
  getDepartments(): Promise<Department[]> { return this.get('departments'); },
  getHolidays(): Promise<Holiday[]> { return this.get('holidays'); },
  getShifts(): Promise<Shift[]> { return this.get('shifts'); },
  getAnnouncements(): Promise<Announcement[]> { return this.get('announcements'); },
  async getLookups(category?: string): Promise<LookupOption[]> {
    if (!lookupCache) lookupCache = apiService.get<LookupOption>('lookup_options').catch(e => { lookupCache = null; throw e; });
    const all = await lookupCache;
    return all.filter(o => o.active !== false && (!category || o.category === category))
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  },
  invalidateLookups() { lookupCache = null; },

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
  uploadEmployeeDocument(empId: string, file: File, type = 'OTHER') {
    const form = new FormData();
    form.append('type', type);
    form.append('file', file);
    return request('POST', `employees/${enc(empId)}/documents`, { form });
  },
  async downloadEmployeeDocument(docId: string, filename: string) {
    saveBlob(await request<Blob>('GET', `employee-documents/${enc(docId)}`, { blob: true }), filename);
  },
  deleteEmployeeDocument(docId: string) { return this.del('employee-documents', docId); },

  // ------------------------------------------------------------------ notifications / audit
  getNotifications(): Promise<Notification[]> { return this.get('notifications'); },
  async getUnreadCount(): Promise<number> { return (await request('GET', 'notifications/unread-count')).count; },
  createNotification(n: { recipient_id: string; message: string; type?: string }) { return request('POST', 'notifications', { body: n }); },
  markNotificationsAsRead(ids: number[]) { return request('POST', 'notifications/read', { body: { ids } }); },
  clearReadNotifications() { return request('POST', 'notifications/clear-read', { body: {} }); },
  getAuditLogs(filters: { table?: string; user?: string; action?: string; from?: string; to?: string; limit?: number; offset?: number } = {}): Promise<AuditLogEntry[]> {
    return this.get('audit-logs', filters);
  }
};

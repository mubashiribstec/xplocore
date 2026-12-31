import { Announcement, AssetAbout, AssetRequest, AttendanceCorrection, AttendanceRecord, AttendanceSummary, AuditLogEntry, Backup, ContactDetails, CustomField, DaySheetData, Department, DeviceSession, EmployeeDocument, Holiday, AssetOverviewData, HomeData, ImportResult, InventoryItem, LeaveBalance, LeaveCalendar, LeaveRequest, Letter, LetterTemplate, LicenseSeat, Loan, LoanPayment, LookupOption, Notification, OwnAsset, PayrollPreview, PermissionCatalog, PersonBalances, ReportInfo, ReportResult, Role, SalaryHistory, SalaryOverview, SettingsForm, Shift, StockCheckLine, StaffOverviewData, SystemInfo, SystemSettings, User, SearchGroup } from './types.ts';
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

export type AssetAction = 'edit' | 'receive' | 'assign' | 'return' | 'dispose' | 'restore' | 'serviced';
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

const follow = (url: string, filename: string) => {
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
};
const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  follow(url, filename);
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

  /** People, assets, requests, papers, settings…: everything the person may see. */
  search(q: string): Promise<SearchGroup[]> { return request('GET', `search${qs({ q })}`); },

  // ------------------------------------------------------------------ generic data
  async get<T>(path: string, params: Record<string, unknown> = {}): Promise<T[]> {
    const result = await request('GET', `${path}${qs(params)}`);
    return Array.isArray(result) ? result : (result.data || []);
  },
  getPaginated<T>(path: string, page = 1, limit = 50, params: Record<string, unknown> = {}): Promise<{ data: T[]; total: number; page: number; limit: number }> {
    return request('GET', `${path}${qs({ page, limit, ...params })}`);
  },
  /** One record of a list. */
  async getById<T>(path: string, id: string | number): Promise<T> {
    const rows: T[] = await request('GET', `${path}${qs({ id })}`), row = rows[0];
    if (!row) throw new Error('This was not found. It may have been deleted, or it is outside of what you may see.');
    return row;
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
  getBackups(): Promise<Backup[]> { return request('GET', 'backups'); },
  createBackup(): Promise<Backup> { return request('POST', 'backups', { body: {} }); },
  deleteBackup(name: string) { return request('DELETE', `backups/${enc(name)}`); },
  /** Handed to the browser, so that a large file does not have to fit into the memory. */
  downloadBackup(name: string) { follow(`${API_BASE}/backups/${enc(name)}`, name); },
  restoreBackup(name: string, password: string) { return request('POST', `backups/${enc(name)}/restore`, { body: { password } }); },
  uploadBackup(file: File, password: string) {
    const form = new FormData();
    form.append('password', password); form.append('file', file);
    return request('POST', 'restore', { form });
  },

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
  getAssetOverview(): Promise<AssetOverviewData> { return request('GET', 'overview/assets'); },
  getStaffOverview(): Promise<StaffOverviewData> { return request('GET', 'overview/staff'); },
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
  /** Own entry of today, an open session, and one whose check-out was forgotten. */
  getOwnDay(): Promise<NonNullable<HomeData['me']['attendance']>> { return request('GET', 'attendance/me'); },
  getCorrections(status?: string): Promise<AttendanceCorrection[]> { return this.get('attendance_delete_requests', { status }); },
  /** Ask for an own entry to be added, changed or removed. */
  requestCorrection(b: { kind: 'ADD' | 'CHANGE' | 'REMOVE'; attendance_id?: string; date?: string; check_in?: string | null; check_out?: string | null; reason: string }) { return request('POST', 'attendance_delete_requests', { body: b }); },
  decideCorrection(id: string, status: 'APPROVED' | 'REJECTED', note?: string) { return request('POST', `attendance_delete_requests/${enc(id)}/decision`, { body: { status, note } }); },
  withdrawCorrection(id: string) { return this.del('attendance_delete_requests', id); },

  // ------------------------------------------------------------------ leave
  getLeaveRequests(): Promise<LeaveRequest[]> { return this.get('leave_requests'); },
  /** With `approve`, an approver records leave for somebody and approves it in one step. */
  createLeave(l: Partial<LeaveRequest> & { approve?: boolean }): Promise<{ id: string; days: number; status: string }> { return request('POST', 'leave_requests', { body: l }); },
  /** Working days a request would take; refused with the reason when it is not possible. */
  getLeaveDays(q: { id?: string; employee_id?: string; leave_type: string; start_date: string; end_date: string; half_day?: boolean }): Promise<{ days: number; days_next_year: number }> { return request('GET', `leave-days${qs(q)}`); },
  getLeaveCalendar(month: string): Promise<LeaveCalendar> { return request('GET', `leave-calendar${qs({ month })}`); },
  updateLeave(id: string, l: Partial<LeaveRequest>): Promise<{ id: string; days: number }> { return request('PUT', `leave_requests/${enc(id)}`, { body: l }); },
  decideLeave(id: string, status: 'APPROVED' | 'REJECTED' | 'CANCELLED', note?: string): Promise<{ status: string; first_approved?: boolean }> {
    return request('POST', `leave_requests/${enc(id)}/decision`, { body: { status, note } });
  },
  deleteLeaveRequest(id: string) { return this.del('leave_requests', id); },
  getLeaveBalances(identityId: string, year?: number, kind: 'user' | 'employee' = 'user'): Promise<LeaveBalance[]> {
    return request('GET', `leave-balances/${enc(identityId)}${qs({ year, kind: kind === 'employee' ? 'employee' : undefined })}`);
  },
  /** Days left of everyone the caller may see. */
  getAllBalances(year: number): Promise<PersonBalances[]> { return this.get('leave-balances', { year }); },
  /** Empty days go back to the general rules. */
  allocateLeave(b: { employee_id: string; leave_type: string; year: number; total_days?: number | null; carried_days?: number | null }) {
    return request('POST', 'leave-balances', { body: b });
  },

  // ------------------------------------------------------------------ payroll
  getPayrollPreview(month: string): Promise<PayrollPreview> { return request('GET', `payroll/preview${qs({ month })}`); },
  /** Keep what was typed until the month is paid. Empty values follow the suggestion again. */
  savePayDraft(month: string, employeeId: string, b: { bonus: number | null; overtime: number | null; deduction: number | null; loan: number | null; notes: string }): Promise<{ net: number }> {
    return request('PUT', `payroll/${enc(month)}/${enc(employeeId)}`, { body: b });
  },
  paySalaries(month: string, b: { employee_ids: string[]; payment_date: string; payment_method?: string; payment_ref?: string }): Promise<{ paid: number; total: number; errors: { employee_id: string; error: string }[] }> {
    return request('POST', `payroll/${enc(month)}/pay`, { body: b });
  },
  async downloadBankList(month: string) { saveBlob(await request<Blob>('GET', `payroll/${enc(month)}/bank-list`, { blob: true }), `bank_list_${month}.csv`); },
  getSalary(employeeId: string): Promise<SalaryOverview> { return request('GET', `employees/${enc(employeeId)}/salary`); },
  saveSalary(employeeId: string, b: { base_salary?: number; from_month?: string; reason?: string; parts?: { id: string; applies: boolean; amount: number | null }[] }): Promise<{ base_salary: number; paid_months: string[] }> {
    return request('PUT', `employees/${enc(employeeId)}/salary`, { body: b });
  },
  applyIncrement(employeeId: string, b: { percent?: number; from_month?: string } = {}): Promise<{ base_salary: number; previous: number; percent: number; paid_months: string[] }> {
    return request('POST', `employees/${enc(employeeId)}/increment`, { body: b });
  },

  // ------------------------------------------------------------------ advances and loans
  getMyLoans(): Promise<Loan[]> { return this.get('my/loans'); },
  getLoans(): Promise<Loan[]> { return this.get('loans'); },
  getLoanPayments(id: string): Promise<LoanPayment[]> { return this.get(`loans/${enc(id)}/payments`); },
  createLoan(b: { employee_id?: string; kind: string; amount: number; instalment?: number | null; start_month?: string; reason?: string }): Promise<{ id: string; status: string }> { return request('POST', 'loans', { body: b }); },
  decideLoan(id: string, status: 'APPROVED' | 'REJECTED', b: { note?: string; amount?: number; instalment?: number; start_month?: string } = {}) { return request('POST', `loans/${enc(id)}/decision`, { body: { status, ...b } }); },
  changeLoan(id: string, b: { instalment?: number; start_month?: string }) { return request('PUT', `loans/${enc(id)}`, { body: b }); },
  repayLoan(id: string, b: { amount: number; note?: string }): Promise<{ balance: number }> { return request('POST', `loans/${enc(id)}/payments`, { body: b }); },
  writeOffLoan(id: string, note: string) { return request('POST', `loans/${enc(id)}/write-off`, { body: { note } }); },
  deleteLoan(id: string) { return this.del('loans', id); },

  // ------------------------------------------------------------------ announcements
  /** "I have read this". */
  confirmAnnouncement(id: string) { return request('POST', `announcements/${enc(id)}/ack`, { body: {} }); },
  /** Who has read it; the others come first. */
  getAnnouncementReaders(id: string): Promise<{ id: string; full_name: string; department?: string | null; acked_at: string | null }[]> { return request('GET', `announcements/${enc(id)}/acks`); },

  // ------------------------------------------------------------------ letters
  getLetterTemplates(): Promise<LetterTemplate[]> { return this.get('letter_templates'); },
  getLetter(employeeId: string, templateId: string): Promise<Letter> { return request('GET', `employees/${enc(employeeId)}/letters/${enc(templateId)}`); },

  // ------------------------------------------------------------------ assets
  getAsset(id: string): Promise<AssetAbout> { return request('GET', `items/${enc(id)}/about`); },
  /** receive, assign, return, dispose, restore or serviced: one asset, or many in one go (then all or none). */
  assetAction(action: AssetAction, ids: string[], body: Record<string, unknown> = {}): Promise<{ count?: number }> {
    if (ids.length === 1 && action !== 'edit') return request('POST', `items/${enc(ids[0])}/${action}`, { body });
    return request('POST', 'items/bulk', { body: { action, ids, data: body } });
  },
  createItems(item: Partial<InventoryItem>, quantity: number, serials: string[]): Promise<{ ids: string[]; warning?: string }> {
    return request('POST', 'items/batch', { body: { item, quantity, serials } });
  },
  closeGatePass(id: string) { return request('POST', `gate_passes/${enc(id)}/close`, { body: {} }); },
  getMyAssets(): Promise<{ assets: OwnAsset[]; requests: AssetRequest[] }> { return request('GET', 'my/assets'); },
  /** "Yes, I have it." */
  confirmAsset(id: string) { return request('POST', `my/assets/${enc(id)}/confirm`, { body: {} }); },
  askAssetTeam(b: { kind: AssetRequest['kind']; category?: string; item_id?: string; item_name?: string; details?: string; urgency?: 'HIGH' }): Promise<{ id: string }> { return request('POST', 'requests', { body: b }); },
  decideRequest(id: string, b: { action: 'reject' | 'accept' | 'done' | 'assign' | 'repair' | 'return' | 'lost'; note?: string; [k: string]: unknown }) { return request('POST', `requests/${enc(id)}/decision`, { body: b }); },
  cancelRequest(id: string) { return request('POST', `requests/${enc(id)}/cancel`, { body: {} }); },
  startStockCheck(b: { title?: string; department?: string; location?: string; category?: string; note?: string }): Promise<{ id: string; lines: number }> { return request('POST', 'stock_checks', { body: b }); },
  getStockCheckLines(id: string): Promise<StockCheckLine[]> { return request('GET', `stock_checks/${enc(id)}/lines`); },
  /** `code` is an asset tag, a serial number or the address in a printed label. */
  scanStock(id: string, code: string): Promise<{ item_id: string; item_name: string; result: 'FOUND' | 'EXTRA'; again: boolean; was: string }> { return request('POST', `stock_checks/${enc(id)}/scan`, { body: { code } }); },
  markStock(id: string, itemId: string, b: { result?: 'FOUND' | 'MISSING' | null; note?: string }) { return request('PUT', `stock_checks/${enc(id)}/lines/${enc(itemId)}`, { body: b }); },
  closeStockCheck(id: string, b: { write_off?: boolean; restore?: boolean; move?: boolean; note?: string }): Promise<{ missing: number; lost: number; found_again: number; moved: number }> { return request('POST', `stock_checks/${enc(id)}/close`, { body: b }); },
  getSeats(licenseId: string | number): Promise<LicenseSeat[]> { return request('GET', `licenses/${enc(String(licenseId))}/seats`); },
  addSeat(licenseId: string | number, b: { employee_id?: string; person_name?: string; note?: string }) { return request('POST', `licenses/${enc(String(licenseId))}/seats`, { body: b }); },
  removeSeat(seatId: string) { return this.del('license-seats', seatId); },
  uploadItemDocument(itemId: string, file: File, title: string) {
    const form = new FormData();
    if (title) form.append('title', title);
    form.append('file', file);
    return request('POST', `items/${enc(itemId)}/documents`, { form });
  },
  async downloadItemDocument(d: { id: string; original_filename: string }) { saveBlob(await request<Blob>('GET', `item-documents/${enc(d.id)}`, { blob: true }), d.original_filename); },
  deleteItemDocument(id: string) { return this.del('item-documents', id); },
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

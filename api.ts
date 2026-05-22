
import {
  User, Role, Department, SystemSettings, PersonalBudget, Employee,
  AttendanceRecord, LeaveRequest, Notification, AuditLogEntry, LeaveBalance,
  SystemInfo
} from './types.ts';
import { dbService } from './db.ts';

const API_BASE = '/api';

const getToken = () => localStorage.getItem('smartstock_token');

const getHeaders = (): Record<string, string> => {
  const token = getToken();
  const userStr = localStorage.getItem('smartstock_user');
  const user = userStr ? JSON.parse(userStr) : null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-user-id': user?.id || 'SYSTEM'
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
};

// Track whether we've already dispatched a forced-logout to avoid loops.
let unauthorizedHandled = false;

const handleUnauthorized = () => {
  if (unauthorizedHandled) return;
  unauthorizedHandled = true;
  localStorage.removeItem('smartstock_token');
  localStorage.removeItem('smartstock_user');
  // Notify the app to drop to the login screen without a hard reload.
  window.dispatchEvent(new CustomEvent('smartstock:session-expired'));
};

const parseResponse = async (res: Response) => {
  if (res.status === 401 && getToken()) {
    handleUnauthorized();
    throw new Error('Session expired. Please log in again.');
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Request failed (${res.status})`);
  }
  return res.json();
};

export const apiService = {
  // --- Auth ---
  async login(username: string, password: string): Promise<User> {
    const response = await fetch(`${API_BASE}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || 'Login failed');
    }
    const { token, user } = await response.json();
    localStorage.setItem('smartstock_token', token);
    localStorage.setItem('smartstock_user', JSON.stringify(user));
    unauthorizedHandled = false;
    await dbService.saveUser(user).catch(() => {});
    return user;
  },

  async logout() {
    // Best-effort: ask the server to bump our token_version so anyone
    // holding a stolen copy of this JWT can't keep using it. We still
    // clear local state even if the call fails (offline, server down).
    const token = getToken();
    if (token) {
      try {
        await fetch(`${API_BASE}/logout`, { method: 'POST', headers: getHeaders() });
      } catch (_) { /* swallow */ }
    }
    localStorage.removeItem('smartstock_token');
    localStorage.removeItem('smartstock_user');
    unauthorizedHandled = false;
  },

  async getMe(): Promise<User> {
    const res = await fetch(`${API_BASE}/me`, { headers: getHeaders() });
    const { user } = await parseResponse(res);
    localStorage.setItem('smartstock_user', JSON.stringify(user));
    return user;
  },
  async updateMe(patch: Partial<Pick<User, 'full_name' | 'email'>>) {
    return this.post('me', patch);
  },

  async refreshToken(): Promise<string> {
    const res = await fetch(`${API_BASE}/refresh`, {
      method: 'POST',
      headers: getHeaders()
    });
    const { token } = await parseResponse(res);
    localStorage.setItem('smartstock_token', token);
    return token;
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    // Server bumps token_version after a successful change and hands back a
    // fresh token so the current tab doesn't immediately get logged out by
    // its own invalidation.
    const r = await this.post('users/change-password', { currentPassword, newPassword });
    if (r?.token) localStorage.setItem('smartstock_token', r.token);
  },

  async initDatabase(force: boolean = false): Promise<{ success: boolean }> {
    await dbService.init();
    if (force) {
      await dbService.clearAllData();
      const res = await fetch(`${API_BASE}/init-db`, { method: 'POST', headers: getHeaders() });
      if (!res.ok) throw new Error('Cloud wipe failed');
    }
    return { success: true };
  },

  async getSettings(): Promise<SystemSettings> {
    try {
      const res = await fetch(`${API_BASE}/settings`);
      if (!res.ok) return dbService.getSettings();
      const settings = await res.json();
      dbService.saveSettings(settings).catch(() => {});
      return settings;
    } catch (e) {
      return dbService.getSettings();
    }
  },

  async updateSettings(s: Partial<SystemSettings>) {
    const res = await fetch(`${API_BASE}/settings`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(s)
    });
    return parseResponse(res);
  },

  async get<T>(path: string): Promise<T[]> {
    const res = await fetch(`${API_BASE}/${path}`, { headers: getHeaders() });
    if (res.status === 401 && getToken()) { handleUnauthorized(); throw new Error('Session expired'); }
    if (!res.ok) throw new Error(`Communication failure: ${path}`);
    const result = await res.json();
    return Array.isArray(result) ? result : (result.data || []);
  },

  async getPaginated<T>(path: string, page = 1, limit = 50, search = '', status = ''): Promise<{ data: T[]; total: number; page: number; limit: number }> {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    const res = await fetch(`${API_BASE}/${path}?${params}`, { headers: getHeaders() });
    if (res.status === 401 && getToken()) { handleUnauthorized(); throw new Error('Session expired'); }
    if (!res.ok) throw new Error(`Communication failure: ${path}`);
    return res.json();
  },

  async post(path: string, data: any): Promise<any> {
    const res = await fetch(`${API_BASE}/${path}`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(data)
    });
    return parseResponse(res);
  },

  async del(path: string, id: string | number): Promise<any> {
    const res = await fetch(`${API_BASE}/${path}/${id}`, {
      method: 'DELETE',
      headers: getHeaders()
    });
    return parseResponse(res);
  },

  async exportCsv(module: string): Promise<void> {
    const res = await fetch(`${API_BASE}/${module}/export`, { headers: getHeaders() });
    if (!res.ok) throw new Error(`Export failed for ${module}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${module}_export.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // --- HR & Accounts ---
  async getRoles(): Promise<Role[]> { return this.get('roles'); },
  async getNotifications(_uid: string): Promise<Notification[]> { return this.get('notifications'); },
  async createNotification(n: any) { return this.post('notifications', n); },
  async markNotificationsAsRead(ids: number[]) { return this.post('notifications/read', { ids }); },
  async getAttendance(): Promise<AttendanceRecord[]> { return this.get('attendance'); },
  async saveAttendance(r: AttendanceRecord) { return this.post('attendance', r); },
  async getLeaveRequests(): Promise<LeaveRequest[]> { return this.get('leave_requests'); },
  async saveLeaveRequest(l: LeaveRequest) { return this.post('leave_requests', l); },
  async deleteLeaveRequest(id: string) { return this.del('leave_requests', id); },
  async getUsers(): Promise<User[]> { return this.get('users'); },
  async saveUser(user: User) { return this.post('users', user); },
  async deleteUser(id: string) { return this.del('users', id); },
  async saveEmployee(emp: Employee) { return this.post('employees', emp); },

  // --- Audit + leave balances ---
  async getAuditLogs(filters: { table?: string; user?: string; action?: string; from?: string; to?: string; limit?: number } = {}): Promise<AuditLogEntry[]> {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    });
    const qs = params.toString();
    return this.get(`audit-logs${qs ? `?${qs}` : ''}`);
  },
  async getLeaveBalances(identityId: string, year?: number, kind: 'user' | 'employee' = 'user'): Promise<LeaveBalance[]> {
    const y = year || new Date().getFullYear();
    const qs = new URLSearchParams({ year: String(y) });
    if (kind === 'employee') qs.set('kind', 'employee');
    return this.get(`leave-balances/${encodeURIComponent(identityId)}?${qs}`);
  },
  async saveLeaveBalance(b: Omit<LeaveBalance, 'id'>) { return this.post('leave-balances', b); },
  async getHolidays(): Promise<import('./types.ts').Holiday[]> { return this.get('holidays'); },
  async getShifts(): Promise<import('./types.ts').Shift[]> { return this.get('shifts'); },
  async getAnnouncements(): Promise<import('./types.ts').Announcement[]> { return this.get('announcements'); },
  async getLookups(category?: string): Promise<import('./types.ts').LookupOption[]> {
    const all = await this.get<import('./types.ts').LookupOption>('lookup_options');
    const list = (all || []).filter(o => !!o.active || o.active === undefined as any);
    const filtered = category ? list.filter(o => o.category === category) : list;
    return filtered.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  },

  // --- Employee documents ---
  async getEmployeeDocuments(empId: string): Promise<import('./types.ts').EmployeeDocument[]> {
    return this.get(`employees/${encodeURIComponent(empId)}/documents`);
  },
  async uploadEmployeeDocument(empId: string, file: File, type = 'OTHER') {
    const form = new FormData();
    form.append('file', file);
    form.append('type', type);
    const token = getToken();
    const res = await fetch(`${API_BASE}/employees/${encodeURIComponent(empId)}/documents`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Upload failed (${res.status})`);
    }
    return res.json();
  },
  async downloadEmployeeDocument(docId: string, filename: string) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/employee-documents/${encodeURIComponent(docId)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined
    });
    if (!res.ok) throw new Error('Download failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
  async deleteEmployeeDocument(docId: string) {
    return this.del('employee-documents', docId);
  },

  // --- Item images ---
  itemImageUrl(itemId: string, bust?: string | number) {
    const v = bust ? `?v=${encodeURIComponent(bust)}` : '';
    return `${API_BASE}/items/${encodeURIComponent(itemId)}/image${v}`;
  },
  async uploadItemImage(itemId: string, file: File): Promise<{ image: string }> {
    const form = new FormData();
    form.append('file', file);
    const token = getToken();
    const res = await fetch(`${API_BASE}/items/${encodeURIComponent(itemId)}/image`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Upload failed (${res.status})`);
    }
    return res.json();
  },
  async deleteItemImage(itemId: string) {
    const res = await fetch(`${API_BASE}/items/${encodeURIComponent(itemId)}/image`, {
      method: 'DELETE',
      headers: getHeaders()
    });
    return parseResponse(res);
  },

  // --- Inventory & Infrastructure ---
  async deleteItem(id: string) { return this.del('items', id); },
  async deleteLicense(id: string | number) { return this.del('licenses', id); },
  async getDepartments(): Promise<Department[]> { return this.get('departments'); },
  async getBudgets(): Promise<PersonalBudget[]> { return this.get('budgets'); },
  async saveBudget(budget: PersonalBudget) { return this.post('budgets', budget); },
  async getGatePasses(): Promise<any[]> { return this.get('gate_passes'); },

  async genericSave(endpoint: string, data: any) { return this.post(endpoint, data); },
  async genericDelete(endpoint: string, id: any) { return this.del(endpoint, id); },

  // --- Password reset (public) ---
  async forgotPassword(username: string, email: string) {
    const res = await fetch(`${API_BASE}/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email })
    });
    return res.json().catch(() => ({}));
  },
  async resetPassword(token: string, newPassword: string) {
    const res = await fetch(`${API_BASE}/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, newPassword })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Reset failed');
    }
    return res.json();
  },

  // --- Bulk import (admin) ---
  // Accepts either raw CSV text (small JSON payload) or a File (CSV / Excel).
  async importSpreadsheet(module: string, source: string | File): Promise<{ inserted: number; failed: number; errors: string[] }> {
    if (typeof source === 'string') {
      return this.post(`${module}/import`, { csv: source });
    }
    const form = new FormData();
    form.append('file', source);
    const token = getToken();
    const res = await fetch(`${API_BASE}/${encodeURIComponent(module)}/import`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      body: form
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Import failed (${res.status})`);
    }
    return res.json();
  },
  // Back-compat alias.
  async importCsv(module: string, csv: string) { return this.importSpreadsheet(module, csv); },

  // --- JSON backup / restore ---
  async downloadBackup(): Promise<void> {
    const res = await fetch(`${API_BASE}/backup`, { headers: getHeaders() });
    if (!res.ok) throw new Error('Backup failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smartstock-backup-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
  async restoreBackup(backup: any, wipe = true) {
    return this.post('restore', { backup, wipe });
  },

  // --- System info + SMTP test (admin) ---
  async getSystemInfo(): Promise<SystemInfo> {
    const res = await fetch(`${API_BASE}/system-info`, { headers: getHeaders() });
    return parseResponse(res);
  },
  async testSmtp(to: string) { return this.post('smtp/test', { to }); },

  async clearReadNotifications() { return this.post('notifications/clear-read', {}); },

  // --- Admin-initiated password reset (no SMTP required) ---
  async adminResetUserPassword(userId: string): Promise<{ link: string; emailed: boolean; email: string | null; username: string }> {
    return this.post(`users/${encodeURIComponent(userId)}/reset-link`, {});
  }
};


import { User, Role, Department, SystemSettings, PersonalBudget, Employee, AttendanceRecord, LeaveRequest, Notification } from './types.ts';
import { dbService } from './db.ts';

const API_BASE = '/api';

const getHeaders = () => {
  const token = localStorage.getItem('smartstock_token');
  const userStr = localStorage.getItem('smartstock_user');
  const user = userStr ? JSON.parse(userStr) : null;
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    'x-user-id': user?.id || 'SYSTEM'
  };
};

// Handle 401 globally — clear session and reload to login screen
const handleUnauthorized = () => {
  localStorage.removeItem('smartstock_token');
  localStorage.removeItem('smartstock_user');
  window.location.reload();
};

const parseResponse = async (res: Response) => {
  if (res.status === 401) {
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
  // Authentication
  async login(username: string, password: string): Promise<User> {
    const response = await fetch(`${API_BASE}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.error || 'Login failed');
    }
    const { token, user } = await response.json();
    localStorage.setItem('smartstock_token', token);
    localStorage.setItem('smartstock_user', JSON.stringify(user));
    await dbService.saveUser(user).catch(() => {});
    return user;
  },

  logout() {
    localStorage.removeItem('smartstock_token');
    localStorage.removeItem('smartstock_user');
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.post('users/change-password', { currentPassword, newPassword });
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

  async updateSettings(s: SystemSettings) {
    const res = await fetch(`${API_BASE}/settings`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(s)
    });
    return parseResponse(res);
  },

  async get<T>(path: string): Promise<T[]> {
    const res = await fetch(`${API_BASE}/${path}`, { headers: getHeaders() });
    if (res.status === 401) { handleUnauthorized(); throw new Error('Session expired'); }
    if (!res.ok) throw new Error(`Communication failure: ${path}`);
    const result = await res.json();
    // Support both flat array (legacy) and paginated { data: [] } format
    return Array.isArray(result) ? result : (result.data || []);
  },

  async getPaginated<T>(path: string, page = 1, limit = 50, search = '', status = ''): Promise<{ data: T[]; total: number; page: number; limit: number }> {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    const res = await fetch(`${API_BASE}/${path}?${params}`, { headers: getHeaders() });
    if (res.status === 401) { handleUnauthorized(); throw new Error('Session expired'); }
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
    a.click();
    URL.revokeObjectURL(url);
  },

  // Specialized HR & Account Methods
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

  // Inventory & Infrastructure Methods
  async deleteItem(id: string) { return this.del('items', id); },
  async deleteLicense(id: string | number) { return this.del('licenses', id); },
  async getDepartments(): Promise<Department[]> { return this.get('departments'); },
  async getBudgets(): Promise<PersonalBudget[]> { return this.get('budgets'); },
  async saveBudget(budget: PersonalBudget) { return this.post('budgets', budget); },
  async getGatePasses(): Promise<any[]> { return this.get('gate_passes'); },

  async genericSave(endpoint: string, data: any) { return this.post(endpoint, data); },
  async genericDelete(endpoint: string, id: any) { return this.del(endpoint, id); }
};

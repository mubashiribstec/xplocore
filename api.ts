
import { User, Role, Department, SystemSettings, PersonalBudget, Employee, AttendanceRecord, LeaveRequest, Notification } from './types.ts';
import { dbService } from './db.ts';

const API_BASE = '/api';

const getHeaders = () => {
  const userStr = localStorage.getItem('smartstock_user');
  const user = userStr ? JSON.parse(userStr) : null;
  return {
    'Content-Type': 'application/json',
    'x-user-id': user?.id || 'SYSTEM'
  };
};

export const apiService = {
  // Authentication
  async login(username, password): Promise<User> {
    const response = await fetch(`${API_BASE}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.error || 'Login failed');
    }
    const user = await response.json();
    localStorage.setItem('smartstock_user', JSON.stringify(user));
    await dbService.saveUser(user).catch(() => { });
    return user;
  },

  async initDatabase(force: boolean = false): Promise<{ success: boolean }> {
    await dbService.init();
    if (force) {
      await dbService.clearAllData();
      const res = await fetch(`${API_BASE}/init-db`, { method: 'POST', headers: getHeaders() });
      if (!res.ok) throw new Error("Cloud wipe failed");
    }
    return { success: true };
  },

  async getSettings(): Promise<SystemSettings> {
    try {
      const res = await fetch(`${API_BASE}/settings`);
      if (!res.ok) return dbService.getSettings();
      const settings = await res.json();
      dbService.saveSettings(settings).catch(() => { });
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
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Settings update failed");
    }
    return res.json();
  },

  async get<T>(path: string): Promise<T[]> {
    const res = await fetch(`${API_BASE}/${path}`);
    if (!res.ok) throw new Error(`Communication failure: ${path}`);
    return res.json();
  },

  async post(path: string, data: any): Promise<any> {
    const res = await fetch(`${API_BASE}/${path}`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({}));
      throw new Error(errorData.error || `Persistence failure: ${path}`);
    }
    return res.json();
  },

  async del(path: string, id: string | number): Promise<any> {
    const res = await fetch(`${API_BASE}/${path}/${id}`, {
      method: 'DELETE',
      headers: getHeaders()
    });
    if (!res.ok) throw new Error(`Deletion failure: ${path}`);
    return res.json();
  },

  // Specialized HR & Account Methods
  async getRoles(): Promise<Role[]> { return this.get('roles'); },
  async getNotifications(uid: string): Promise<Notification[]> { return this.get(`notifications`); },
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

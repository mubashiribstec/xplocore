
import { Employee, Department, User, UserRole, AttendanceRecord, LeaveRequest, Role, Notification } from './types.ts';

const DB_NAME = 'SmartStockHRDB';
const DB_VERSION = 1; 

export class DatabaseService {
  private db: IDBDatabase | null = null;

  async init(): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        const stores = [
          'employees', 'departments', 'users', 'settings',
          'attendance', 'leave_requests', 'roles', 'notifications'
        ];
        
        stores.forEach(store => {
          if (!db.objectStoreNames.contains(store)) {
            db.createObjectStore(store, { keyPath: 'id', autoIncrement: false });
          }
        });
      };

      request.onsuccess = async () => {
        this.db = request.result;
        await this.seedMinimalData();
        resolve();
      };

      request.onerror = () => reject(request.error);
    });
  }

  private async seedMinimalData(): Promise<void> {
    const users = await this.getUsers();
    if (users.length === 0) {
      await this.put('users', {
        id: 'U-001',
        username: 'admin',
        password: 'admin',
        role: UserRole.ADMIN,
        full_name: 'System Administrator',
        department: 'IT',
        is_active: true
      });

      await this.put('settings', { 
        id: 'GLOBAL', 
        software_name: 'SmartStock HR', 
        primary_color: 'indigo',
        software_logo: 'fa-user-shield',
        software_description: 'Staff & Access Management'
      });
    }
  }

  async clearAllData(): Promise<void> {
    if (!this.db) return;
    const stores = Array.from(this.db.objectStoreNames);
    const transaction = this.db.transaction(stores, 'readwrite');
    
    return new Promise((resolve, reject) => {
      stores.forEach(storeName => {
        transaction.objectStore(storeName).clear();
      });
      transaction.oncomplete = async () => {
        localStorage.removeItem('smartstock_user');
        await this.seedMinimalData();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async getAllEmployees(): Promise<Employee[]> { return this.getAll<Employee>('employees'); }
  async getAllDepartments(): Promise<Department[]> { return this.getAll<Department>('departments'); }
  async saveDepartment(dept: Department): Promise<void> { return this.put('departments', dept); }
  async getAttendance(): Promise<AttendanceRecord[]> { return this.getAll<AttendanceRecord>('attendance'); }
  async saveAttendance(record: AttendanceRecord): Promise<void> { return this.put('attendance', record); }
  async deleteAttendance(id: string): Promise<void> { return this.delete('attendance', id); }
  async getLeaveRequests(): Promise<LeaveRequest[]> { return this.getAll<LeaveRequest>('leave_requests'); }
  async saveLeaveRequest(req: LeaveRequest): Promise<void> { return this.put('leave_requests', req); }
  async deleteLeaveRequest(id: string): Promise<void> { return this.delete('leave_requests', id); }
  async getRoles(): Promise<Role[]> { return this.getAll<Role>('roles'); }
  async getNotifications(userId: string): Promise<Notification[]> { 
    const all = await this.getAll<Notification>('notifications');
    return all.filter(n => n.recipient_id === userId);
  }
  async saveNotification(notif: any): Promise<void> { 
    if (!notif.id) notif.id = Date.now();
    return this.put('notifications', notif); 
  }
  async getUsers(): Promise<User[]> { return this.getAll<User>('users'); }
  async saveUser(user: User): Promise<void> { return this.put('users', user); }
  async deleteUser(id: string): Promise<void> { return this.delete('users', id); }
  async saveEmployee(employee: Employee): Promise<void> { return this.put('employees', employee); }
  async deleteEmployee(id: string): Promise<void> { return this.delete('employees', id); }
  async getSettings(): Promise<any> { 
    const all = await this.getAll<any>('settings');
    return all[0] || { id: 'GLOBAL', software_name: 'SmartStock HR', primary_color: 'indigo' };
  }
  async saveSettings(settings: any): Promise<void> { return this.put('settings', settings); }

  public async getAll<T>(storeName: string): Promise<T[]> {
    return new Promise((resolve, reject) => {
      if (!this.db) return resolve([]);
      if (!this.db.objectStoreNames.contains(storeName)) return resolve([]);
      const transaction = this.db.transaction(storeName, 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  public async put(storeName: string, data: any): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject('DB not initialized');
      const transaction = this.db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.put(data);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  public async delete(storeName: string, id: any): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject('DB not initialized');
      const transaction = this.db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
}

export const dbService = new DatabaseService();

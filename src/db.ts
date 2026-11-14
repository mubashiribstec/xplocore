
import { User, UserRole } from './types.ts';

/**
 * Slim IndexedDB-backed cache. Originally a full offline mirror; trimmed to
 * the four operations the app actually uses:
 *
 *  1. settings cache (`getSettings` fallback when the API is unreachable on
 *     first boot, plus a `saveSettings` write-through after each successful fetch)
 *  2. last-known user (so a refresh during a flaky network still recognises
 *     who was logged in)
 *  3. clearAllData for the Settings → "Purge" admin button
 *
 * Everything else is now persisted through /api directly.
 */

const DB_NAME = 'SmartStockHRDB';
const DB_VERSION = 1;
const STORES = ['users', 'settings'];

export class DatabaseService {
  private db: IDBDatabase | null = null;

  async init(): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        STORES.forEach(s => {
          if (!db.objectStoreNames.contains(s)) {
            db.createObjectStore(s, { keyPath: 'id', autoIncrement: false });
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
    // Only seed the settings row when nothing exists yet; the real settings
    // come from the server on first /settings GET.
    const all = await this.getAll<any>('settings');
    if (all.length === 0) {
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
      stores.forEach(name => transaction.objectStore(name).clear());
      transaction.oncomplete = async () => {
        localStorage.removeItem('smartstock_user');
        await this.seedMinimalData();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async saveUser(user: User): Promise<void> { return this.put('users', user); }

  async getSettings(): Promise<any> {
    const all = await this.getAll<any>('settings');
    return all[0] || { id: 'GLOBAL', software_name: 'SmartStock HR', primary_color: 'indigo' };
  }
  async saveSettings(settings: any): Promise<void> { return this.put('settings', settings); }

  private async getAll<T>(storeName: string): Promise<T[]> {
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

  private async put(storeName: string, data: any): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.db) return reject('DB not initialized');
      const transaction = this.db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.put(data);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
}

export const dbService = new DatabaseService();

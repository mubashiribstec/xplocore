import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Department, Employee, GatePassRecord, InventoryItem, License, MaintenanceLog, PersonRef, PersonalBudget, Supplier, User } from '../types.ts';
import { apiService } from '../api.ts';
import { confirmDialog } from '../components/Confirm.tsx';
import { onlyChanges } from './changes.ts';
import { can } from './permissions.ts';
import { useAsyncAction } from './useAsyncAction.ts';

/**
 * The lists several screens share (staff, assets, suppliers…). A list is loaded
 * when the first screen or dialog asks for it and reloaded after a change, so
 * everything on the screen always shows the same state.
 */
export interface Data {
  directory: User[]; employees: Employee[]; departments: Department[]; items: InventoryItem[]; suppliers: Supplier[]; licenses: License[];
  maintenance_logs: MaintenanceLog[]; budgets: PersonalBudget[]; gate_passes: GatePassRecord[]; people: PersonRef[];
}
export type ListName = keyof Data;
const EMPTY: Data = { directory: [], employees: [], departments: [], items: [], suppliers: [], licenses: [], maintenance_logs: [], budgets: [], gate_passes: [], people: [] };
/** Who may read a list (see MODULES on the server). Lists a person may not read stay empty. */
const READ: Record<ListName, string | string[] | null> = {
  directory: null, departments: null,
  employees: ['hr.view', 'hr.salaries.view'],
  items: ['inv.view', 'inv.procure', 'inv.maintenance', 'inv.move', 'inv.requests'],
  suppliers: ['sys.suppliers', 'inv.procure', 'inv.view', 'sys.licenses'],
  licenses: 'sys.licenses', maintenance_logs: ['inv.maintenance', 'inv.view'],
  budgets: ['inv.budget', 'inv.procure'], gate_passes: ['inv.view', 'inv.move'], people: ['inv.move', 'inv.requests', 'sys.licenses', 'hr.loans']
};
/** Changing one list can change others: budget totals, the state of an asset, names. */
const ALSO: Partial<Record<ListName, ListName[]>> = {
  items: ['budgets', 'gate_passes', 'maintenance_logs'], maintenance_logs: ['items'], departments: ['employees', 'directory', 'items', 'people'], employees: ['directory', 'people'], suppliers: ['items', 'licenses']
};

interface Store {
  data: Data;
  loaded: Set<ListName>;
  /** Load lists that nobody asked for yet. */
  need: (names: ListName[]) => void;
  /** Reload lists after a change; ones nobody uses are left alone. */
  refresh: (names: ListName[]) => Promise<void>;
  /** This list was changed: reload it and what depends on it. */
  changed: (name: ListName) => Promise<void>;
}
const Context = createContext<Store>({ data: EMPTY, loaded: new Set(), need: () => {}, refresh: async () => {}, changed: async () => {} });
export const useStore = () => useContext(Context);

/** Give it a `key` made of the person's permissions, so what was loaded with other permissions is forgotten. */
export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [data, setData] = useState<Data>(EMPTY), [loaded, setLoaded] = useState<Set<ListName>>(new Set());
  const requested = useRef(new Set<ListName>());
  const load = useCallback(async (names: ListName[]) => {
    const wanted = Array.from(new Set(names)).filter(n => can(READ[n]));
    names.forEach(n => requested.current.add(n));
    const results = await Promise.allSettled(wanted.map(n => apiService.get<any>(n)));
    const got: Partial<Data> = {};
    // One failure never blanks the rest.
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') { got[wanted[i]] = r.value || []; return; }
      requested.current.delete(wanted[i]);                     // try again when a screen asks for it the next time
      toast.error(`Could not load ${wanted[i].replace(/_/g, ' ')}: ${r.reason?.message || 'unknown error'}`, { id: `load-${wanted[i]}` });
    });
    setData(d => ({ ...d, ...got }));
    setLoaded(prev => new Set([...prev, ...names]));
  }, []);
  const need = useCallback((names: ListName[]) => { const missing = names.filter(n => !requested.current.has(n)); if (missing.length) load(missing); }, [load]);
  const refresh = useCallback((names: ListName[]) => load(names.filter(n => requested.current.has(n))), [load]);
  const changed = useCallback((name: ListName) => refresh([name, ...(ALSO[name] || [])]), [refresh]);
  const store = useMemo(() => ({ data, loaded, need, refresh, changed }), [data, loaded, need, refresh, changed]);
  return <Context.Provider value={store}>{children}</Context.Provider>;
};

/** The shared lists, loading the named ones when they are not there yet. */
export const useLists = (...names: ListName[]): Data & { ready: boolean } => {
  const { data, loaded, need } = useStore(), key = names.join();
  useEffect(() => { if (key) need(key.split(',') as ListName[]); }, [key, need]);
  return { ...data, ready: names.every(n => loaded.has(n)) };
};

export const failed = (e: any, otherwise = 'That did not work') => toast.error(e?.message || otherwise, { duration: 7000 });
const warn = (text?: string | null) => { if (text) toast(text, { icon: '⚠️', duration: 7000 }); };

/** Save a form: creates the record, or sends only what was changed so two people can work on the same one. False when it failed. */
export const useSave = (table: ListName, done = 'Saved') => {
  const { changed } = useStore();
  return useAsyncAction(async (before: { id?: string | number } | null | undefined, values: Record<string, any>): Promise<{ id?: string; warning?: string } | false> => {
    try {
      let res: { id?: string; warning?: string } = {};
      if (before?.id === undefined) res = await apiService.create(table, values);
      else { const patch = onlyChanges(before, values); if (Object.keys(patch).length) res = await apiService.update(table, before.id, patch); }
      toast.success(done);
      warn(res.warning);
      await changed(table);
      return res;
    } catch (e) { failed(e, 'Could not save'); return false; }
  });
};
/** Ask, then delete. */
export const useRemove = (table: ListName) => {
  const { changed } = useStore();
  return useCallback(async (id: string | number, title: string, body = 'This cannot be undone.'): Promise<boolean> => {
    if (!await confirmDialog({ title: `Delete ${title}?`, body, tone: 'danger', confirmLabel: 'Delete' })) return false;
    try { await apiService.del(table, id); toast.success('Deleted'); await changed(table); return true; }
    catch (e) { failed(e, 'Could not delete'); return false; }
  }, [table, changed]);
};
export { warn };

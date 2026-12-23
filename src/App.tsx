import React, { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { ConfirmHost, confirmDialog } from './components/Confirm.tsx';
import { Button } from './components/ui.tsx';
import { Toaster, toast, useToasterStore } from 'react-hot-toast';
import Sidebar from './components/Sidebar.tsx';
import Login from './components/Login.tsx';
import Modal from './components/Modal.tsx';
import ChangePasswordModal from './components/ChangePasswordModal.tsx';
import ResetPasswordView from './components/ResetPasswordView.tsx';
import LicenseBanner from './components/LicenseBanner.tsx';
import PageSkeleton from './components/Skeleton.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import SelfProfileModal from './components/SelfProfileModal.tsx';
import {
  User, Department, Employee, InventoryItem, Supplier, License,
  MaintenanceLog, ItemStatus, PersonalBudget, GatePassRecord, SystemSettings, PersonRef
} from './types.ts';
import { apiService, hasToken } from './api.ts';
import { Session, setSession as storeSession, can } from './lib/permissions.ts';
import { isActiveAsset, lowStock } from './lib/stock.ts';
import { TAB_BY_ID } from './nav.ts';
import { printHandover } from './lib/papers.ts';

// Screens are loaded on demand so the first paint only ships the shell.
const SettingsModule = lazy(() => import('./components/SettingsModule.tsx'));
const AttendanceModule = lazy(() => import('./components/AttendanceModule.tsx'));
const LeaveModule = lazy(() => import('./components/LeaveModule.tsx'));
const UserManagement = lazy(() => import('./components/UserManagement.tsx'));
const SalaryModule = lazy(() => import('./components/SalaryModule.tsx'));
const NotificationCenter = lazy(() => import('./components/NotificationCenter.tsx'));
const RoleManagement = lazy(() => import('./components/RoleManagement.tsx'));
const GenericListView = lazy(() => import('./components/GenericListView.tsx'));
const ManagementForm = lazy(() => import('./components/ManagementForm.tsx'));
const EmployeeDetails = lazy(() => import('./components/EmployeeDetails.tsx'));
const AuditLogViewer = lazy(() => import('./components/AuditLogViewer.tsx'));
const SystemHealthDashboard = lazy(() => import('./components/SystemHealthDashboard.tsx'));
const OrgChart = lazy(() => import('./components/OrgChart.tsx'));
const ReorderSuggestions = lazy(() => import('./components/ReorderSuggestions.tsx'));
const KitsModule = lazy(() => import('./components/KitsModule.tsx'));
const AnnouncementsBoard = lazy(() => import('./components/AnnouncementsBoard.tsx'));
const Dashboard = lazy(() => import('./components/Dashboard.tsx'));
const InventoryTable = lazy(() => import('./components/InventoryTable.tsx'));
const MaintenanceList = lazy(() => import('./components/MaintenanceList.tsx'));
const SupplierList = lazy(() => import('./components/SupplierList.tsx'));
const LicenseList = lazy(() => import('./components/LicenseList.tsx'));
const ItemDetails = lazy(() => import('./components/ItemDetails.tsx'));
const PurchaseForm = lazy(() => import('./components/PurchaseForm.tsx'));
const AssignmentForm = lazy(() => import('./components/AssignmentForm.tsx'));
const MaintenanceForm = lazy(() => import('./components/MaintenanceForm.tsx'));
const LicenseForm = lazy(() => import('./components/LicenseForm.tsx'));
const SupplierForm = lazy(() => import('./components/SupplierForm.tsx'));
const PurchaseModule = lazy(() => import('./components/PurchaseModule.tsx'));
const BudgetModule = lazy(() => import('./components/BudgetModule.tsx'));
const AssetEntrySelection = lazy(() => import('./components/AssetEntrySelection.tsx'));
const DirectAssetForm = lazy(() => import('./components/DirectAssetForm.tsx'));
const SaleForm = lazy(() => import('./components/SaleForm.tsx'));
const GatePassForm = lazy(() => import('./components/GatePassForm.tsx'));
const SalesList = lazy(() => import('./components/SalesList.tsx'));
const GatePassList = lazy(() => import('./components/GatePassList.tsx'));
const Home = lazy(() => import('./components/Home.tsx'));
const MyPayslips = lazy(() => import('./components/MyPayslips.tsx'));
const Reports = lazy(() => import('./components/Reports.tsx'));
const LedgerList = lazy(() => import('./components/LedgerList.tsx'));

// Modal type -> API collection
const STORE_NAME: Record<string, string> = {
  Employee: 'employees', Department: 'departments', Maintenance: 'maintenance_logs',
  GatePass: 'gate_passes', Supplier: 'suppliers', License: 'licenses',
  Purchase: 'items', DirectAdd: 'items'
};
const MODAL_TITLE: Record<string, string> = {
  Employee: 'Staff Member', Department: 'Department', Maintenance: 'Maintenance Ticket', GatePass: 'Gate Pass',
  Supplier: 'Supplier', License: 'Software Licence', Purchase: 'Purchase', DirectAdd: 'Asset',
  Assignment: 'Assign Asset', Dispose: 'Sell or Scrap Asset', AssetEntry: 'Add Asset'
};
// Saving one collection can change others (budget totals, asset status, ledger).
const ALSO_REFRESH: Record<string, string[]> = {
  items: ['budgets'], maintenance_logs: ['items'],
  departments: ['employees', 'directory', 'items'], employees: ['directory', 'people'], suppliers: ['items', 'licenses']
};
// What each collection needs before the client even asks for it.
const COLLECTION_READ: Record<string, string | string[] | null> = {
  directory: null, departments: null,
  employees: ['hr.view', 'hr.salaries', 'inv.manage'],
  items: ['inv.view', 'inv.procure', 'inv.maintenance', 'inv.move'],
  suppliers: ['sys.suppliers', 'inv.procure', 'inv.view', 'sys.licenses'],
  licenses: 'sys.licenses',
  maintenance_logs: ['inv.maintenance', 'inv.view'],
  budgets: ['inv.budget', 'inv.procure'],
  gate_passes: ['inv.view', 'inv.move'],
  people: ['inv.manage', 'inv.move']
};

// Collections each screen (and the forms opened from it) works with. They are
// loaded when the screen is first opened; screens not listed load their own data.
const TAB_DATA: Record<string, string[]> = {
  employees: ['employees', 'directory', 'departments'], 'org-chart': ['employees', 'directory'],
  attendance: ['employees', 'directory'], leaves: ['employees', 'directory'],
  dashboard: ['items'], items: ['items', 'departments', 'suppliers', 'budgets', 'people'],
  purchases: ['items', 'budgets', 'departments', 'suppliers'], reorder: ['items', 'suppliers', 'budgets', 'departments'],
  kits: ['items'], maintenance: ['maintenance_logs', 'items'], suppliers: ['suppliers'], licenses: ['licenses', 'suppliers'],
  budgets: ['budgets', 'items', 'departments'], sales: ['items'], gate_pass: ['gate_passes', 'items'],
  departments: ['departments', 'directory'], reports: ['departments']
};

const DEFAULT_SETTINGS: SystemSettings = {
  id: 'GLOBAL', software_name: 'XploCore', primary_color: 'indigo', is_db_connected: false,
  currency_symbol: 'Rs.', working_hours_start: '09:00', working_hours_end: '17:00', timezone: 'UTC', default_leave_days: 20
};

const tabFromHash = () => decodeURIComponent(window.location.hash.replace(/^#\/?/, ''));

const AccessDenied: React.FC<{ tab: string }> = ({ tab }) => {
  const need = TAB_BY_ID[tab]?.permission;
  return (
    <div className="p-16 bg-white rounded-2xl border border-rose-100 text-center flex flex-col items-center gap-4 animate-fadeIn">
      <div className="w-14 h-14 bg-rose-50 text-rose-700 rounded-full flex items-center justify-center text-3xl"><i className="fas fa-lock"></i></div>
      <p className="text-sm font-bold text-slate-700">Access restricted</p>
      <p className="text-xs text-slate-500 max-w-md">
        Your role does not include the <span className="font-mono text-slate-700">{Array.isArray(need) ? need.join(' / ') : need}</span> permission
        required for this screen. Ask an administrator if you should have it.
      </p>
    </div>
  );
};

const Spinner = () => (
  <div className="h-screen flex items-center justify-center bg-slate-50">
    <div className="w-10 h-10 border-4 border-primary-600 border-t-transparent rounded-full animate-spin"></div>
  </div>
);

type ModalState = { open: boolean; type: string; data?: any; isNew?: boolean };

/** At most three messages at a time, so they never cover the page. */
const MAX_TOASTS = 3;
const ToastLimit: React.FC = () => {
  const { toasts } = useToasterStore();
  useEffect(() => { toasts.filter(t => t.visible).slice(MAX_TOASTS).forEach(t => toast.dismiss(t.id)); }, [toasts]);
  return null;
};

const App: React.FC = () => {
  const [session, setSessionState] = useState<Session | null>(null);
  const [settings, setSettings] = useState<SystemSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTabState] = useState<string>('home');
  const [isInitialized, setIsInitialized] = useState(false);
  const [loaded, setLoaded] = useState<Set<string>>(new Set());
  const requested = useRef(new Set<string>());
  const [homeLowStock, setHomeLowStock] = useState(0);
  const [isActivating, setIsActivating] = useState(false);
  const [activationKey, setActivationKey] = useState('');
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mgmtModal, setMgmtModal] = useState<ModalState>({ open: false, type: '' });
  const [viewModal, setViewModal] = useState<ModalState>({ open: false, type: '' });

  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [licenses, setLicenses] = useState<License[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceLog[]>([]);
  const [budgets, setBudgets] = useState<PersonalBudget[]>([]);
  const [gatePasses, setGatePasses] = useState<GatePassRecord[]>([]);
  const [people, setPeople] = useState<PersonRef[]>([]);

  const currentUser = session?.user || null;
  const licensed = !!settings.license_valid;
  const mustChangePassword = !!currentUser?.force_password_change;
  const ready = !!currentUser && licensed && !mustChangePassword;
  const userId = currentUser?.id;
  const permissionKey = session?.permissions.join(',');

  const applySession = useCallback((s: Session | null) => { storeSession(s); setSessionState(s); }, []);
  const setActiveTab = useCallback((tab: string) => {
    setActiveTabState(tab);
    if (tabFromHash() !== tab) window.location.hash = `/${tab}`;
  }, []);

  const loadSettings = useCallback(async () => {
    try { const s = await apiService.getSettings(); setSettings(prev => ({ ...prev, ...s })); return s; }
    catch { return null; }
  }, []);

  // ---------------------------------------------------------------- data
  const setters: Record<string, (rows: any[]) => void> = useMemo(() => ({
    directory: setAllUsers, employees: setEmployees, departments: setDepartments, items: setItems,
    suppliers: setSuppliers, licenses: setLicenses, maintenance_logs: setMaintenance, budgets: setBudgets, gate_passes: setGatePasses, people: setPeople
  }), []);

  /** Load collections (only those the role may read). One failure never blanks the rest. */
  const load = useCallback(async (names: string[]) => {
    const wanted = Array.from(new Set(names)).filter(n => n in COLLECTION_READ && can(COLLECTION_READ[n]));
    wanted.forEach(n => requested.current.add(n));
    const results = await Promise.allSettled(wanted.map(n => apiService.get<any>(n)));
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') { setters[wanted[i]](r.value || []); return; }
      requested.current.delete(wanted[i]);                     // try again when the screen is reopened
      toast.error(`Could not load ${wanted[i].replace(/_/g, ' ')}: ${r.reason?.message || 'unknown error'}`, { id: `load-${wanted[i]}` });
    });
    setLoaded(prev => new Set([...prev, ...names]));
  }, [setters]);
  /** Reload collections after a change; ones no screen has opened yet are left alone. */
  const refresh = useCallback((names: string[]) => load(names.filter(n => requested.current.has(n))), [load]);

  // ---------------------------------------------------------------- startup
  useEffect(() => {
    (async () => {
      await loadSettings();
      if (hasToken()) {
        try {
          applySession(await apiService.getSession());
          await loadSettings();                    // now with the signed-in view
        } catch { applySession(null); }
      }
      setIsInitialized(true);
    })();
  }, [loadSettings, applySession]);

  useEffect(() => { document.documentElement.dataset.theme = settings.primary_color || 'indigo'; }, [settings.primary_color]);
  useEffect(() => { document.title = settings.software_name || 'XploCore'; }, [settings.software_name]);
  useEffect(() => { if (mustChangePassword) setShowChangePassword(true); }, [mustChangePassword]);

  // Land on the tab in the URL if allowed, otherwise on Home.
  useEffect(() => {
    if (!ready) return;
    const wanted = tabFromHash();
    setActiveTab(wanted && TAB_BY_ID[wanted] && can(TAB_BY_ID[wanted].permission) ? wanted : 'home');
    requested.current.clear();                                 // another account or changed permissions: start clean
    setLoaded(new Set());
  }, [ready, userId, permissionKey, setActiveTab]);
  useEffect(() => {
    if (!ready) return;
    const missing = (TAB_DATA[activeTab] || []).filter(n => !requested.current.has(n));
    if (missing.length) load(missing);
  }, [ready, userId, permissionKey, activeTab, load]);

  useEffect(() => {
    const onHash = () => { const t = tabFromHash(); if (t && TAB_BY_ID[t]) setActiveTabState(t); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const clearData = useCallback(() => {
    Object.values(setters).forEach(set => set([]));
    requested.current.clear();
    setLoaded(new Set());
    setHomeLowStock(0);
    setMgmtModal({ open: false, type: '' });
    setViewModal({ open: false, type: '' });
  }, [setters]);

  useEffect(() => {
    const onExpire = () => { applySession(null); clearData(); toast.error('Your session has ended. Please log in again.'); };
    const onMustChange = () => setShowChangePassword(true);
    // An admin edited roles: pick up our own (possibly changed) permissions.
    const onRolesChanged = async () => { try { applySession(await apiService.getSession()); } catch { /* handled by expiry */ } };
    window.addEventListener('xplocore:session-expired', onExpire);
    window.addEventListener('xplocore:password-change-required', onMustChange);
    window.addEventListener('xplocore:roles-changed', onRolesChanged);
    return () => {
      window.removeEventListener('xplocore:session-expired', onExpire);
      window.removeEventListener('xplocore:password-change-required', onMustChange);
      window.removeEventListener('xplocore:roles-changed', onRolesChanged);
    };
  }, [applySession, clearData]);

  // Keep the 12-hour token fresh while the app is open.
  useEffect(() => {
    if (!userId) return;
    const id = setInterval(() => { apiService.refreshToken().catch(() => {}); }, 30 * 60 * 1000);
    return () => clearInterval(id);
  }, [userId]);

  const handleLogin = useCallback(async (s: Session) => { applySession(s); await loadSettings(); }, [applySession, loadSettings]);
  const handleLogout = useCallback(async () => {
    await apiService.logout();
    applySession(null);
    clearData();
    window.history.replaceState({}, '', window.location.pathname);
  }, [applySession, clearData]);

  // ---------------------------------------------------------------- derived
  const activeAssets = useMemo(() => items.filter(isActiveAsset), [items]);
  const registerItems = useMemo(() => items.filter(i => i.status !== ItemStatus.SOLD && i.status !== ItemStatus.SCRAPPED), [items]);
  const lowStockCount = useMemo(() => (loaded.has('items') ? lowStock(items).length : homeLowStock), [items, loaded, homeLowStock]);
  // ---------------------------------------------------------------- generic save / delete
  const closeMgmt = () => setMgmtModal(m => ({ ...m, open: false }));
  const afterChange = async (store: string) => refresh([store, ...(ALSO_REFRESH[store] || [])]);

  const handleSaveGeneric = async (data: any, batch?: { quantity: number; serials: string[] }) => {
    if (saving) return;                              // ignore double clicks
    const store = STORE_NAME[mgmtModal.type];
    if (!mgmtModal.open || !store) { toast.error('Nothing to save — reopen the form.'); return; }
    setSaving(true);
    try {
      const isNew = mgmtModal.isNew ?? !mgmtModal.data?.id;
      const res = batch && store === 'items' ? await apiService.createItems(data, batch.quantity, batch.serials) : await apiService.genericSave(store, isNew ? data : { ...data, id: mgmtModal.data.id }, { isNew });
      closeMgmt();
      toast.success(batch ? `${batch.quantity} assets saved` : 'Saved');
      if (res?.warning) toast(res.warning, { icon: '⚠️', duration: 7000 });
      await afterChange(store);
    } catch (err: any) {
      toast.error(err.message || 'Could not save');
    } finally { setSaving(false); }
  };

  const handleDeleteGeneric = async (type: string, id: string) => {
    if (!await confirmDialog({ title: `Delete this ${(MODAL_TITLE[type] || type).toLowerCase()}?`, body: 'This cannot be undone.', tone: 'danger', confirmLabel: 'Delete' })) return;
    try {
      const store = STORE_NAME[type];
      await apiService.genericDelete(store, id);
      toast.success('Deleted');
      await afterChange(store);
    } catch (err: any) { toast.error(err.message || 'Could not delete'); }
  };

  /** Run an asset action (receive / return / …) and refresh what it touches. */
  const itemAction = async (fn: () => Promise<any>, done: string) => {
    try { await fn(); toast.success(done); closeMgmt(); await refresh(['items', 'gate_passes']); return true; }
    catch (err: any) { toast.error(err.message || 'Action failed'); return false; }
  };

  const handleActivate = async () => {
    if (!activationKey.trim()) return;
    setIsActivating(true);
    try {
      setSettings(await apiService.activateLicense(activationKey.trim()));
      setActivationKey('');
      toast.success('System activated successfully!');
    } catch (err: any) { toast.error(err.message || 'Activation failed'); }
    finally { setIsActivating(false); }
  };

  const confirmTimezone = async () => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try { setSettings(await apiService.updateSettings({ timezone: tz, timezone_confirmed: true })); toast.success(`Time zone set to ${tz}`); }
    catch (err: any) { toast.error(err.message || 'Could not save the time zone'); }
  };

  // ---------------------------------------------------------------- screens
  const renderModule = () => {
    const tab = TAB_BY_ID[activeTab];
    if (!tab) return <div className="p-20 text-center text-slate-500 poppins">Select a screen from the menu.</div>;
    if (!can(tab.permission)) return <AccessDenied tab={activeTab} />;
    const manageStaff = can('hr.employees.manage');
    const manageAssets = can('inv.manage');
    const cur = settings.currency_symbol;

    switch (activeTab) {
      case 'employees': return (
        <GenericListView
          title="Staff Directory" icon="fa-users-cog" items={employees} module="employees"
          columns={['id', 'name', 'department', 'role', 'joining_date', 'is_active']}
          canImport={can(['system.settings', 'hr.employees.manage'])} canExport={manageStaff} onUpdate={() => refresh(['employees', 'directory'])}
          onAdd={manageStaff ? (() => setMgmtModal({ open: true, type: 'Employee' })) : undefined}
          onEdit={manageStaff ? ((item) => setMgmtModal({ open: true, type: 'Employee', data: item })) : undefined}
          onDelete={manageStaff ? ((item) => handleDeleteGeneric('Employee', item.id)) : undefined}
          onView={(item) => setViewModal({ open: true, type: 'Employee', data: item })}
        />
      );
      case 'attendance': return <AttendanceModule currentUser={currentUser!} allUsers={allUsers} employees={employees} settings={settings} />;
      case 'leaves': return <LeaveModule currentUser={currentUser!} allUsers={allUsers} employees={employees} settings={settings} />;
      case 'user-mgmt': return <UserManagement currentUser={currentUser!} onChanged={() => refresh(['directory', 'employees'])} />;
      case 'salaries': return <SalaryModule currentUser={currentUser!} settings={settings} onRefresh={() => refresh(['employees'])} />;
      case 'notifications': return <NotificationCenter />;
      case 'roles': return <RoleManagement />;
      case 'audit-logs': return <AuditLogViewer onJump={setActiveTab} />;
      case 'announcements': return <AnnouncementsBoard currentUser={currentUser!} />;
      case 'org-chart': return <OrgChart employees={employees} allUsers={allUsers} />;
      case 'system-health': return <SystemHealthDashboard />;

      case 'home': return <Home currentUser={currentUser!} settings={settings} onNavigate={setActiveTab} onLowStock={setHomeLowStock} />;
      case 'my-payslips': return <MyPayslips currentUser={currentUser!} settings={settings} />;
      case 'reports': return <Reports departments={departments} settings={settings} />;
      case 'dashboard': return <Dashboard items={activeAssets} onNavigate={setActiveTab} />;
      case 'items': return (
        <InventoryTable
          items={registerItems} currencySymbol={cur} canManage={manageAssets} canMove={can(['inv.manage', 'inv.move'])}
          onUpdate={() => refresh(['items', 'budgets'])}
          onEdit={(i) => setMgmtModal({ open: true, type: 'Purchase', data: i })}
          onView={(i) => setViewModal({ open: true, type: 'Details', data: i })}
          onAddAsset={() => setMgmtModal({ open: true, type: 'AssetEntry' })}
          onAssign={(i) => setMgmtModal({ open: true, type: 'Assignment', data: i })}
          onReturn={async (i) => { if (await confirmDialog({ title: `Return ${i.name} to stock?`, body: i.assignedTo ? `It is with ${i.assignedTo} now.` : undefined, confirmLabel: 'Return' })) itemAction(() => apiService.returnItem(i.id), 'Returned to stock'); }}
          onReceive={(i) => itemAction(() => apiService.receiveItem(i.id), 'Received into stock')}
          onDispose={(i) => setMgmtModal({ open: true, type: 'Dispose', data: i })}
        />
      );
      case 'purchases': return <PurchaseModule items={items} onUpdate={() => refresh(['items', 'budgets'])} budgets={budgets} departments={departments} suppliers={suppliers} currencySymbol={cur} />;
      case 'reorder': return <ReorderSuggestions items={items} suppliers={suppliers} settings={settings} onCreatePurchase={(seed) => setMgmtModal({ open: true, type: 'Purchase', data: seed, isNew: true })} />;
      case 'kits': return <KitsModule items={items} settings={settings} canManage={manageAssets} onUpdate={() => refresh(['items'])} />;
      case 'movements': return <LedgerList />;
      case 'maintenance': return <MaintenanceList logs={maintenance} items={items} onUpdate={() => refresh(['maintenance_logs', 'items'])} onAdd={() => setMgmtModal({ open: true, type: 'Maintenance' })} onEdit={(l) => setMgmtModal({ open: true, type: 'Maintenance', data: l })} onDelete={(item) => handleDeleteGeneric('Maintenance', String(item.id))} currencySymbol={cur} />;
      case 'suppliers': return <SupplierList suppliers={suppliers} onAdd={() => setMgmtModal({ open: true, type: 'Supplier' })} onEdit={(s) => setMgmtModal({ open: true, type: 'Supplier', data: s })} onUpdate={() => refresh(['suppliers', 'items'])} />;
      case 'licenses': return <LicenseList licenses={licenses} suppliers={suppliers} onAdd={() => setMgmtModal({ open: true, type: 'License' })} onEdit={(l) => setMgmtModal({ open: true, type: 'License', data: l })} onUpdate={() => refresh(['licenses'])} />;
      case 'budgets': return <BudgetModule budgets={budgets} items={items} departments={departments} onUpdate={() => refresh(['budgets', 'items'])} currencySymbol={cur} />;
      case 'sales': return <SalesList items={items} currencySymbol={cur} />;
      case 'gate_pass': return (
        <GatePassList
          company={settings.software_name} records={gatePasses} canManage={can('inv.move')}
          onAdd={() => setMgmtModal({ open: true, type: 'GatePass' })}
          onEdit={(r) => setMgmtModal({ open: true, type: 'GatePass', data: r })}
          onClose={(r) => itemAction(() => apiService.closeGatePass(r.id), 'Gate pass closed')}
          onDelete={(item) => handleDeleteGeneric('GatePass', item.id)}
        />
      );
      case 'settings': return <SettingsModule settings={settings} onUpdate={(s) => setSettings(prev => ({ ...prev, ...s }))} />;
      case 'departments': return (
        <GenericListView
          title="Departments & Teams" icon="fa-sitemap" items={departments} columns={['id', 'name', 'manager', 'head', 'budget_allocated']}
          module="departments" canImport canExport onUpdate={() => afterChange('departments')}
          onAdd={() => setMgmtModal({ open: true, type: 'Department' })}
          onEdit={(item) => setMgmtModal({ open: true, type: 'Department', data: item })}
          onDelete={(item) => handleDeleteGeneric('Department', item.id)}
        />
      );
      default: return null;
    }
  };

  if (!isInitialized) return <Spinner />;

  const toaster = <><Toaster position="bottom-right" toastOptions={{ duration: 3500, removeDelay: 200 }} /><ToastLimit /><ConfirmHost /></>;
  const params = new URLSearchParams(window.location.search);
  const resetToken = window.location.pathname === '/reset' ? params.get('token') : null;

  if (!currentUser && resetToken) return (
    <>
      {toaster}
      <ResetPasswordView token={resetToken} softwareName={settings.software_name} onDone={() => { window.history.replaceState({}, '', '/'); window.location.reload(); }} />
    </>
  );

  if (!currentUser) return <>{toaster}<Login onLogin={handleLogin} softwareName={settings.software_name} logoIcon={settings.software_logo} description={settings.software_description} /></>;

  if (mustChangePassword) return (
    <>
      {toaster}
      <div className="min-h-screen bg-slate-900" />
      <ChangePasswordModal forced onClose={handleLogout} onChanged={async () => { applySession(await apiService.getSession()); setShowChangePassword(false); await loadSettings(); }} />
    </>
  );

  if (!licensed) return (
    <>
      {toaster}
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6 poppins">
        <div className="max-w-xl w-full bg-white rounded-2xl p-10 text-center shadow-2xl">
          <div className="w-14 h-14 bg-rose-50 text-rose-700 rounded-2xl flex items-center justify-center mx-auto mb-6 text-3xl"><i className="fas fa-lock"></i></div>
          <h2 className="text-2xl font-bold mb-2">Software Activation</h2>
          <p className="text-slate-500 mb-6 text-sm">
            {settings.license_reason && settings.license_reason !== 'Unlicensed' ? `Licence problem: ${settings.license_reason}. ` : 'This installation is not activated yet. '}
            Send the System ID below to your vendor to receive an activation key.
          </p>
          <div className="bg-slate-50 p-4 rounded-xl mb-6 font-mono text-sm border border-slate-100 select-all">{settings.system_id || '—'}</div>
          {can('system.settings') ? (
            <>
              <textarea rows={3} placeholder="Activation key" aria-label="Activation key" className="w-full p-4 border rounded-xl mb-4 font-mono text-xs focus:ring-2 focus:ring-primary-500 outline-none" value={activationKey} onChange={e => setActivationKey(e.target.value)} />
              <button type="button" onClick={handleActivate} disabled={isActivating || !activationKey.trim()} className="w-full py-4 bg-primary-600 text-white rounded-xl font-bold shadow-lg disabled:opacity-60">
                {isActivating ? 'Activating…' : 'Activate'}
              </button>
            </>
          ) : <p className="text-sm text-slate-500">Please ask your administrator to activate the system.</p>}
          <button type="button" onClick={handleLogout} className="mt-4 text-xs font-bold text-slate-500 hover:text-slate-600">Sign out</button>
        </div>
      </div>
    </>
  );

  const title = TAB_BY_ID[activeTab]?.label || 'Home';
  const showTzBanner = can('system.settings') && settings.timezone_confirmed === false;

  return (
    <div className="flex min-h-screen bg-slate-50">
      {toaster}
      <Sidebar
        userName={currentUser.full_name} roleLabel={session!.role.label}
        activeTab={activeTab} setActiveTab={setActiveTab} onLogout={handleLogout}
        onChangePassword={() => setShowChangePassword(true)} onEditProfile={() => setShowProfile(true)}
        appName={settings.software_name} logoIcon={settings.software_logo} licenseExpiry={settings.license_expiry}
        badges={{ items: lowStockCount, reorder: lowStockCount }}
        mobileOpen={mobileSidebarOpen} onMobileClose={() => setMobileSidebarOpen(false)}
      />
      <main className="flex-1 min-w-0 lg:ml-64 p-4 sm:p-6 lg:p-8">
        <div className="max-w-[1440px] mx-auto">
          <header className="mb-5 flex flex-wrap items-center justify-between gap-3 min-h-11">
            <div className="flex items-center gap-3 min-w-0">
              <button type="button" onClick={() => setMobileSidebarOpen(true)} aria-label="Open menu" className="lg:hidden w-10 h-10 shrink-0 rounded-xl bg-white border border-slate-300 text-slate-700 flex items-center justify-center">
                <i className="fas fa-bars" aria-hidden="true"></i>
              </button>
              <h1 className="text-2xl font-bold text-slate-800 poppins truncate">{title}</h1>
            </div>
            <div id="page-actions" className="flex flex-wrap items-center gap-2"></div>
          </header>
          {can('system.settings') && <LicenseBanner expiry={settings.license_expiry} onAction={() => setActiveTab('settings')} />}
          {showTzBanner && (
            <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center gap-3 text-sm text-amber-800">
              <i className="fas fa-clock"></i>
              <p className="flex-1">
                Confirm your organisation's time zone so check-in times are stamped by the server instead of each device.
                Detected: <b>{Intl.DateTimeFormat().resolvedOptions().timeZone}</b>.
              </p>
              <div className="flex gap-2">
                <Button size="sm" onClick={confirmTimezone}>Use this zone</Button>
                <Button size="sm" tone="secondary" onClick={() => setActiveTab('settings')}>Choose another</Button>
              </div>
            </div>
          )}
          <ErrorBoundary key={activeTab} compact>
            <Suspense fallback={<PageSkeleton />}>
              {(TAB_DATA[activeTab] || []).every(n => loaded.has(n)) ? renderModule() : <PageSkeleton />}
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>

      {mgmtModal.open && (
        <Modal title={`${mgmtModal.data && !mgmtModal.isNew && STORE_NAME[mgmtModal.type] ? 'Edit' : ''} ${MODAL_TITLE[mgmtModal.type] || mgmtModal.type}`.trim()} onClose={closeMgmt}>
          <Suspense fallback={<PageSkeleton />}>
            {mgmtModal.type === 'Employee' && <ManagementForm type="Employee" initialData={mgmtModal.data} onSubmit={handleSaveGeneric} departments={departments} allUsers={allUsers} busy={saving} />}
            {mgmtModal.type === 'Department' && <ManagementForm type="Department" initialData={mgmtModal.data} onSubmit={handleSaveGeneric} departments={departments} allUsers={allUsers} busy={saving} />}
            {mgmtModal.type === 'Purchase' && <PurchaseForm onSubmit={handleSaveGeneric} suppliers={suppliers} departments={departments} budgets={budgets} initialData={mgmtModal.data} isNew={!!mgmtModal.isNew} currencySymbol={settings.currency_symbol} busy={saving} />}
            {mgmtModal.type === 'Assignment' && (
              <AssignmentForm
                items={items} departments={departments} people={people} initialItem={mgmtModal.data} onCancel={closeMgmt}
                onSubmit={async (itemId, body) => {
                  if (!await itemAction(() => apiService.assignItem(itemId, body), 'Asset assigned')) return;
                  const item = items.find(i => i.id === itemId), person = people.find(x => x.id === body.employee_id);
                  if (!item || !await confirmDialog({ title: 'Print the handover form?', body: `${person?.name || body.assignedTo} can sign for ${item.name}.`, confirmLabel: 'Print' })) return;
                  if (!await printHandover({ ...item, assignmentDate: undefined as any }, { name: person?.name || body.assignedTo || '', department: body.department || person?.department }, settings.software_name)) toast.error('Allow pop-ups to print');
                }}
              />
            )}
            {mgmtModal.type === 'Maintenance' && <MaintenanceForm items={registerItems.filter(i => !i.is_kit)} onSubmit={handleSaveGeneric} initialData={mgmtModal.data} currencySymbol={settings.currency_symbol} busy={saving} />}
            {mgmtModal.type === 'Supplier' && <SupplierForm onSubmit={handleSaveGeneric} initialData={mgmtModal.data} busy={saving} />}
            {mgmtModal.type === 'License' && <LicenseForm suppliers={suppliers} onSubmit={handleSaveGeneric} initialData={mgmtModal.data} busy={saving} />}
            {mgmtModal.type === 'Dispose' && <SaleForm item={mgmtModal.data} currencySymbol={settings.currency_symbol} onSubmit={(body) => itemAction(() => apiService.disposeItem(mgmtModal.data.id, body), body.mode === 'SCRAPPED' ? 'Asset scrapped' : 'Sale recorded')} />}
            {mgmtModal.type === 'GatePass' && <GatePassForm items={registerItems.filter(i => !i.is_kit && i.status !== ItemStatus.PURCHASED)} onSubmit={handleSaveGeneric} initialData={mgmtModal.data} busy={saving} />}
            {mgmtModal.type === 'AssetEntry' && (
              <AssetEntrySelection
                onReceivePurchase={() => { closeMgmt(); setActiveTab('purchases'); }}
                onDirectEntry={() => setMgmtModal({ open: true, type: 'DirectAdd' })}
                onCancel={closeMgmt}
              />
            )}
            {mgmtModal.type === 'DirectAdd' && <DirectAssetForm onSubmit={handleSaveGeneric} departments={departments} busy={saving} />}
          </Suspense>
        </Modal>
      )}

      {viewModal.open && (
        <Modal title="Details" onClose={() => setViewModal(v => ({ ...v, open: false }))}>
          <Suspense fallback={<PageSkeleton />}>
            {viewModal.type === 'Employee' && (
              <EmployeeDetails
                employee={viewModal.data} allUsers={allUsers}
                linkedUser={allUsers.find(u => u.id === viewModal.data.user_id)}
              />
            )}
            {viewModal.type === 'Details' && <ItemDetails company={settings.software_name} item={items.find(i => i.id === viewModal.data.id) || viewModal.data} currencySymbol={settings.currency_symbol} onChanged={() => refresh(['items'])} />}
          </Suspense>
        </Modal>
      )}

      {showChangePassword && (
        <ChangePasswordModal forced={false} onClose={() => setShowChangePassword(false)} onChanged={() => setShowChangePassword(false)} />
      )}
      {showProfile && (
        <SelfProfileModal user={currentUser} roleLabel={session!.role.label} onClose={() => setShowProfile(false)} onSaved={(s) => { applySession(s); setShowProfile(false); refresh(['directory', 'employees']); }} />
      )}
    </div>
  );
};

export default App;


import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import Sidebar from './components/Sidebar.tsx';
import Login from './components/Login.tsx';
import SettingsModule from './components/SettingsModule.tsx';
import AttendanceModule from './components/AttendanceModule.tsx';
import LeaveModule from './components/LeaveModule.tsx';
import UserManagement from './components/UserManagement.tsx';
import SalaryModule from './components/SalaryModule.tsx';
import NotificationCenter from './components/NotificationCenter.tsx';
import RoleManagement from './components/RoleManagement.tsx';
import GenericListView from './components/GenericListView.tsx';
import Modal from './components/Modal.tsx';
import ManagementForm from './components/ManagementForm.tsx';
import EmployeeDetails from './components/EmployeeDetails.tsx';
import AuditLogViewer from './components/AuditLogViewer.tsx';
import ChangePasswordModal from './components/ChangePasswordModal.tsx';
import SystemHealthDashboard from './components/SystemHealthDashboard.tsx';
import ResetPasswordView from './components/ResetPasswordView.tsx';
import LicenseBanner from './components/LicenseBanner.tsx';
import PageSkeleton from './components/Skeleton.tsx';
import OrgChart from './components/OrgChart.tsx';
import ReorderSuggestions from './components/ReorderSuggestions.tsx';
import KitsModule from './components/KitsModule.tsx';
import SelfProfileModal from './components/SelfProfileModal.tsx';
import AnnouncementsBoard from './components/AnnouncementsBoard.tsx';

// Inventory Components
import Dashboard from './components/Dashboard.tsx';
import InventoryTable from './components/InventoryTable.tsx';
import MaintenanceList from './components/MaintenanceList.tsx';
import SupplierList from './components/SupplierList.tsx';
import LicenseList from './components/LicenseList.tsx';
import ItemDetails from './components/ItemDetails.tsx';
import PurchaseForm from './components/PurchaseForm.tsx';
import AssignmentForm from './components/AssignmentForm.tsx';
import MaintenanceForm from './components/MaintenanceForm.tsx';
import LicenseForm from './components/LicenseForm.tsx';
import SupplierForm from './components/SupplierForm.tsx';
import PurchaseModule from './components/PurchaseModule.tsx';
import BudgetModule from './components/BudgetModule.tsx';
import AssetEntrySelection from './components/AssetEntrySelection.tsx';
import DirectAssetForm from './components/DirectAssetForm.tsx';
import SaleForm from './components/SaleForm.tsx';
import GatePassForm from './components/GatePassForm.tsx';
import SalesList from './components/SalesList.tsx';
import GatePassList from './components/GatePassList.tsx';

import {
  User, Role, Department, Employee, UserRole,
  InventoryItem, Movement, Supplier, License,
  MaintenanceLog, ItemStatus, DashboardStats,
  PersonalBudget, GatePassRecord, SystemSettings
} from './types.ts';
import { apiService } from './api.ts';
import { dbService } from './db.ts';

// Map modal type → API collection name
const STORE_NAME: Record<string, string> = {
  Employee: 'employees',
  Department: 'departments',
  Maintenance: 'maintenance_logs',
  GatePass: 'gate_passes',
  Gate_Pass: 'gate_passes',
  Supplier: 'suppliers',
  License: 'licenses',
  Purchase: 'items',
  DirectAdd: 'items',
  Dispose: 'items'
};

const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [currentRole, setCurrentRole] = useState<Role | null>(null);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [settings, setSettings] = useState<SystemSettings>({
    id: 'GLOBAL',
    software_name: 'SmartStock Enterprise',
    primary_color: 'indigo',
    system_id: undefined,
    is_db_connected: false,
    currency_symbol: 'Rs.',
    working_hours_start: '09:00',
    working_hours_end: '17:00',
    timezone: 'UTC',
    default_leave_days: 20
  });
  const [activeTab, setActiveTab] = useState<string>('employees');
  const [isInitialized, setIsInitialized] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [isActivating, setIsActivating] = useState(false);
  const [activationKey, setActivationKey] = useState('');
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Modal States
  const [mgmtModal, setMgmtModal] = useState<{ open: boolean; type: string; data?: any }>({ open: false, type: 'Employee' });
  const [viewModal, setViewModal] = useState<{ open: boolean; type: string; data?: any }>({ open: false, type: 'Employee' });

  // Enterprise Data State
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [licenses, setLicenses] = useState<License[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceLog[]>([]);
  const [budgets, setBudgets] = useState<PersonalBudget[]>([]);
  const [gatePasses, setGatePasses] = useState<GatePassRecord[]>([]);

  const fetchSettings = useCallback(async () => {
    try {
      const cloudSettings = await apiService.getSettings();
      if (cloudSettings) {
        setSettings(cloudSettings);
        return cloudSettings.system_id;
      }
    } catch (e) { console.warn('Sync pending...'); }
    return null;
  }, []);

  const licenseState = useMemo(() => {
    const key = settings.license_key;
    if (!key || !key.includes('.')) return { valid: false, reason: 'Unlicensed' };
    try {
      const [payloadBase64] = key.split('.');
      const normalizedBase64 = payloadBase64.replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(normalizedBase64));
      const expiry = new Date(payload.expiry);
      return {
        valid: expiry > new Date(),
        reason: expiry > new Date() ? 'Active' : 'Expired',
        expiry: payload.expiry
      };
    } catch (e) { return { valid: false, reason: 'Invalid Key' }; }
  }, [settings.license_key]);

  const inventoryItems = useMemo(
    () => items.filter(i => i.status !== ItemStatus.SOLD),
    [items]
  );

  // Categories whose available stock is at or below the configured threshold.
  const lowStockCount = useMemo(() => {
    const byCat = new Map<string, { available: number; threshold: number }>();
    inventoryItems.forEach(i => {
      const cat = i.category || 'Uncategorised';
      const slot = byCat.get(cat) || { available: 0, threshold: 0 };
      if (i.status === ItemStatus.AVAILABLE || i.status === ItemStatus.BACKUP) slot.available++;
      slot.threshold = Math.max(slot.threshold, Number(i.low_stock_threshold) || 0);
      byCat.set(cat, slot);
    });
    return Array.from(byCat.values()).filter(v => v.threshold > 0 && v.available <= v.threshold).length;
  }, [inventoryItems]);

  const dashboardStats: DashboardStats = useMemo(() => ({
    purchased: items.length,
    assigned: items.filter(i => i.status === ItemStatus.IN_USE || i.status === ItemStatus.ASSIGNED).length,
    backup: items.filter(i => i.status === ItemStatus.AVAILABLE || i.status === ItemStatus.BACKUP).length,
    faulty: items.filter(i => i.status === ItemStatus.FAULTY).length
  }), [items]);

  // Fetch a single collection (targeted refresh)
  const fetchCollection = useCallback(async (collection: string) => {
    if (!currentUser || !licenseState.valid) return;
    try {
      switch (collection) {
        case 'employees': setEmployees(await apiService.get<Employee>('employees')); break;
        case 'departments': setDepartments(await apiService.getDepartments()); break;
        case 'items': setItems(await apiService.get<InventoryItem>('items')); break;
        case 'movements': setMovements(await apiService.get<Movement>('movements')); break;
        case 'suppliers': setSuppliers(await apiService.get<Supplier>('suppliers')); break;
        case 'licenses': setLicenses(await apiService.get<License>('licenses')); break;
        case 'maintenance_logs': setMaintenance(await apiService.get<MaintenanceLog>('maintenance_logs')); break;
        case 'budgets': setBudgets(await apiService.getBudgets()); break;
        case 'gate_passes': setGatePasses(await apiService.get<GatePassRecord>('gate_passes')); break;
        case 'users': setAllUsers(await apiService.getUsers()); break;
        default: await fetchCoreData();
      }
    } catch (err) { console.warn(`Refresh failed: ${collection}`, err); }
  }, [currentUser, licenseState.valid]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchCoreData = useCallback(async () => {
    if (!currentUser || !licenseState.valid) return;
    try {
      setDataLoading(true);
      const [fUsers, fEmp, fDepts, fItems, fMove, fSup, fLic, fMain, fBudgets, fGatePasses] = await Promise.all([
        apiService.getUsers(),
        apiService.get<Employee>('employees'),
        apiService.getDepartments(),
        apiService.get<InventoryItem>('items'),
        apiService.get<Movement>('movements'),
        apiService.get<Supplier>('suppliers'),
        apiService.get<License>('licenses'),
        apiService.get<MaintenanceLog>('maintenance_logs'),
        apiService.getBudgets(),
        apiService.get<GatePassRecord>('gate_passes')
      ]);
      setAllUsers(fUsers || []);
      setEmployees(fEmp || []);
      setDepartments(fDepts || []);
      setItems(fItems || []);
      setMovements(fMove || []);
      setSuppliers(fSup || []);
      setLicenses(fLic || []);
      setMaintenance(fMain || []);
      setBudgets(fBudgets || []);
      setGatePasses(fGatePasses || []);
    } catch (err) { console.warn('Refresh failed', err); }
    finally { setDataLoading(false); }
  }, [currentUser, licenseState.valid]);

  // App startup — restore session from localStorage
  useEffect(() => {
    const startup = async () => {
      try {
        await dbService.init();
        await fetchSettings();
        const sessionUser = localStorage.getItem('smartstock_user');
        const sessionToken = localStorage.getItem('smartstock_token');
        if (sessionUser && sessionToken) {
          const user = JSON.parse(sessionUser);
          setCurrentUser(user);
          setActiveTab(user.role === UserRole.STAFF ? 'attendance' : 'employees');
          if (user.force_password_change) setShowChangePassword(true);
          const allRoles = await apiService.getRoles();
          const role = allRoles.find(r => r.id === user.role);
          if (role) setCurrentRole(role);
        }
      } catch (e) { console.error('Startup error', e); }
      finally { setIsInitialized(true); }
    };
    startup();
  }, [fetchSettings]);

  useEffect(() => { if (currentUser) fetchCoreData(); }, [currentUser, fetchCoreData]);

  // Drop to login when the api layer signals the session expired.
  useEffect(() => {
    const onExpire = () => {
      setCurrentUser(null);
      setCurrentRole(null);
      setActiveTab('employees');
      toast.error('Your session has expired. Please log in again.');
    };
    window.addEventListener('smartstock:session-expired', onExpire);
    return () => window.removeEventListener('smartstock:session-expired', onExpire);
  }, []);

  // Re-fetch the active user's role when an admin edits/deletes roles so the
  // sidebar permissions reflect the new config without forcing a logout.
  useEffect(() => {
    if (!currentUser) return;
    const onRolesChanged = async () => {
      try {
        const allRoles = await apiService.getRoles();
        const fresh = allRoles.find(r => r.id === currentUser.role);
        if (fresh) {
          setCurrentRole(fresh);
          toast.success('Permissions updated');
        } else if (currentRole) {
          // The active user's role was deleted; bounce to login.
          handleLogout();
          toast.error('Your role was removed. Please log in again.');
        }
      } catch (_) { /* non-fatal */ }
    };
    window.addEventListener('smartstock:roles-changed', onRolesChanged);
    return () => window.removeEventListener('smartstock:roles-changed', onRolesChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, currentUser?.role]);

  // Refresh the JWT every 10 minutes while the user is active.
  useEffect(() => {
    if (!currentUser) return;
    const id = setInterval(() => {
      apiService.refreshToken().catch(() => {});
    }, 10 * 60 * 1000);
    return () => clearInterval(id);
  }, [currentUser]);

  // Login handler — no page reload needed
  const handleLogin = useCallback(async (u: User) => {
    setCurrentUser(u);
    setActiveTab(u.role === UserRole.STAFF ? 'attendance' : 'employees');
    if (u.force_password_change) setShowChangePassword(true);
    try {
      const allRoles = await apiService.getRoles();
      const role = allRoles.find(r => r.id === u.role);
      if (role) setCurrentRole(role);
    } catch (_) {}
  }, []);

  // Logout handler — clear all state, no page reload
  const handleLogout = useCallback(() => {
    apiService.logout();
    setCurrentUser(null);
    setCurrentRole(null);
    setAllUsers([]);
    setEmployees([]);
    setDepartments([]);
    setItems([]);
    setMovements([]);
    setSuppliers([]);
    setLicenses([]);
    setMaintenance([]);
    setBudgets([]);
    setGatePasses([]);
    setActiveTab('employees');
  }, []);

  const filteredEmployees = useMemo(() => {
    if (!currentUser) return [];
    if (currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.HR) return employees;
    if (currentUser.role === UserRole.MANAGER) return employees.filter(e => e.department === currentUser.department);
    if (currentUser.role === UserRole.TEAM_LEAD) return employees.filter(e => e.team_lead_id === currentUser.id);
    return employees.filter(e => e.id === `EMP-U-${currentUser.id}`);
  }, [employees, currentUser]);

  const handleSaveGeneric = async (data: any) => {
    try {
      // Guard: this handler is meant to be called from inside the global
      // mgmtModal flow. If a child component calls it without first opening
      // the modal, mgmtModal.type would still hold the initial 'Employee'
      // value (or worse, a stale value from a previous interaction) and we'd
      // route the wrong shape at the wrong table. Refuse instead of doing
      // a silent misroute.
      if (!mgmtModal.open || !mgmtModal.type) {
        throw new Error('Save context missing — open the form via the modal flow.');
      }
      const store = STORE_NAME[mgmtModal.type] ?? mgmtModal.type.toLowerCase();
      await apiService.genericSave(store, data);
      setMgmtModal({ ...mgmtModal, open: false });
      toast.success('Saved successfully');
      await fetchCollection(store);
    } catch (err: any) {
      toast.error(err.message || 'Operation failed');
    }
  };

  const handleDeleteGeneric = async (type: string, id: string) => {
    if (!window.confirm(`Are you sure you want to delete this ${type}?`)) return;
    try {
      const store = STORE_NAME[type] ?? type.toLowerCase();
      await apiService.genericDelete(store, id);
      toast.success(`${type} deleted`);
      await fetchCollection(store);
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  const handleActivate = async () => {
    if (!activationKey) return;
    setIsActivating(true);
    try {
      await apiService.updateSettings({ ...settings, license_key: activationKey });
      const fresh = await apiService.getSettings();
      if (fresh) setSettings(fresh);
      setActivationKey('');
      toast.success('System activated successfully!');
    } catch (err: any) {
      toast.error('Activation failed: ' + (err.message || 'Invalid key'));
    } finally {
      setIsActivating(false);
    }
  };

  // Single source of truth for which permission key gates which module.
  // ADMIN always passes; tabs not listed here are public (announcements,
  // notifications, settings, my-profile flows). Keep this aligned with the
  // sidebar so a denied tab can never be reached programmatically either.
  const MODULE_PERMISSIONS: Record<string, string> = {
    employees:      'hr.view',
    'org-chart':    'hr.view',
    attendance:     'hr.attendance',
    leaves:         'hr.leaves',
    salaries:       'hr.salaries',
    'user-mgmt':    'hr.users',
    departments:    'hr.departments',
    dashboard:      'inv.view',
    items:          'inv.view',
    kits:           'inv.view',
    gate_pass:      'inv.view',
    sales:          'inv.view',
    purchases:      'inv.procure',
    reorder:        'inv.procure',
    budgets:        'inv.budget',
    movements:      'inv.move',
    maintenance:    'inv.maintenance',
    suppliers:      'sys.suppliers',
    licenses:       'sys.licenses',
    roles:          'system.settings',
    'audit-logs':   'system.settings',
    'system-health':'system.settings'
  };

  const userPermissions = useMemo(
    () => currentRole?.permissions?.split(',').map(s => s.trim()).filter(Boolean) || [],
    [currentRole]
  );
  const isAdmin = currentUser?.role === UserRole.ADMIN;
  const moduleAllowed = (tab: string) => {
    const required = MODULE_PERMISSIONS[tab];
    return !required || isAdmin || userPermissions.includes(required);
  };

  const AccessDenied: React.FC<{ tab: string }> = ({ tab }) => (
    <div className="p-16 bg-white rounded-3xl border border-rose-100 text-center flex flex-col items-center gap-4 animate-fadeIn">
      <div className="w-20 h-20 bg-rose-50 text-rose-500 rounded-full flex items-center justify-center text-3xl">
        <i className="fas fa-lock"></i>
      </div>
      <p className="text-sm font-bold text-slate-700 uppercase tracking-widest">Access restricted</p>
      <p className="text-xs text-slate-500 max-w-md">
        Your role does not include the <span className="font-mono text-slate-700">{MODULE_PERMISSIONS[tab]}</span> permission required for this module. Ask an administrator if you should.
      </p>
    </div>
  );

  const renderModule = () => {
    if (!moduleAllowed(activeTab)) return <AccessDenied tab={activeTab} />;

    switch (activeTab) {
      // HR Modules
      case 'employees': return (
        <GenericListView
          title="Staff Directory"
          icon="fa-users-cog"
          items={filteredEmployees}
          columns={['id', 'name', 'department', 'role', 'joining_date', 'is_active']}
          module="employees"
          canImport={currentUser?.role === UserRole.ADMIN}
          onUpdate={fetchCoreData}
          onAdd={currentUser?.role === UserRole.ADMIN ? (() => setMgmtModal({ open: true, type: 'Employee' })) : undefined}
          onEdit={currentUser?.role === UserRole.ADMIN ? ((item) => setMgmtModal({ open: true, type: 'Employee', data: item })) : undefined}
          onDelete={currentUser?.role === UserRole.ADMIN ? ((item) => handleDeleteGeneric('Employee', item.id)) : undefined}
          onView={(item) => setViewModal({ open: true, type: 'Employee', data: item })}
        />
      );
      case 'attendance': return <AttendanceModule currentUser={currentUser!} allUsers={allUsers} employees={employees} settings={settings} />;
      case 'leaves': return <LeaveModule currentUser={currentUser!} allUsers={allUsers} employees={employees} settings={settings} />;
      case 'user-mgmt': return <UserManagement currentUser={currentUser!} />;
      case 'salaries': return <SalaryModule employees={employees} currentUser={currentUser!} settings={settings} onRefresh={fetchCoreData} />;
      case 'notifications': return <NotificationCenter currentUser={currentUser!} />;
      case 'roles': return <RoleManagement />;
      case 'audit-logs': return <AuditLogViewer currentUser={currentUser!} onJump={(tab) => setActiveTab(tab)} />;
      case 'announcements': return <AnnouncementsBoard currentUser={currentUser!} themeColor={settings.primary_color} />;
      case 'org-chart': return <OrgChart employees={employees} allUsers={allUsers} themeColor={settings.primary_color} />;
      case 'system-health': return <SystemHealthDashboard currentUser={currentUser!} />;

      // Inventory Modules
      case 'dashboard': return <Dashboard stats={dashboardStats} movements={movements} items={items} onFullAudit={() => setActiveTab('movements')} onCheckIn={() => setActiveTab('attendance')} onManageDepartments={() => setActiveTab('departments')} themeColor={settings.primary_color} />;
      case 'items': return <InventoryTable items={inventoryItems} onUpdate={fetchCoreData} onEdit={(i) => setMgmtModal({ open: true, type: 'Purchase', data: i })} onView={(i) => setViewModal({ open: true, type: 'Details', data: i })} onAddAsset={() => setMgmtModal({ open: true, type: 'AssetEntry' })} onAssign={(i) => setMgmtModal({ open: true, type: 'Assignment', data: i })} onDispose={(i) => setMgmtModal({ open: true, type: 'Dispose', data: i })} themeColor={settings.primary_color} currencySymbol={settings.currency_symbol} />;
      case 'purchases': return <PurchaseModule items={items} onUpdate={fetchCoreData} budgets={budgets} departments={departments} suppliers={suppliers} currencySymbol={settings.currency_symbol} />;
      case 'reorder': return <ReorderSuggestions items={items} suppliers={suppliers} settings={settings} themeColor={settings.primary_color} onCreatePurchase={(seed) => setMgmtModal({ open: true, type: 'Purchase', data: seed })} />;
      case 'kits': return <KitsModule items={items} settings={settings} themeColor={settings.primary_color} onUpdate={fetchCoreData} />;
      case 'movements': return <GenericListView title="Transaction Ledger" icon="fa-exchange-alt" items={movements} columns={['date', 'item', 'from', 'to', 'employee', 'status']} />;
      case 'maintenance': return <MaintenanceList logs={maintenance} items={items} onUpdate={fetchCoreData} onAdd={() => setMgmtModal({ open: true, type: 'Maintenance' })} onEdit={(l) => setMgmtModal({ open: true, type: 'Maintenance', data: l })} onDelete={(item) => handleDeleteGeneric('Maintenance', item.id)} currencySymbol={settings.currency_symbol} />;
      case 'suppliers': return <SupplierList suppliers={suppliers} onAdd={() => setMgmtModal({ open: true, type: 'Supplier' })} onEdit={(s) => setMgmtModal({ open: true, type: 'Supplier', data: s })} onUpdate={fetchCoreData} />;
      case 'licenses': return <LicenseList licenses={licenses} suppliers={suppliers} onAdd={() => setMgmtModal({ open: true, type: 'License' })} onEdit={(l) => setMgmtModal({ open: true, type: 'License', data: l })} onUpdate={fetchCoreData} />;
      case 'budgets': return <BudgetModule items={items} departments={departments} onUpdate={fetchCoreData} currencySymbol={settings.currency_symbol} />;
      case 'sales': return <SalesList items={items} currencySymbol={settings.currency_symbol} />;
      case 'gate_pass': return <GatePassList records={gatePasses} onAdd={() => setMgmtModal({ open: true, type: 'GatePass' })} onEdit={(r) => setMgmtModal({ open: true, type: 'GatePass', data: r })} onDelete={(item) => handleDeleteGeneric('Gate_Pass', item.id)} />;

      // System Modules
      case 'settings': return <SettingsModule settings={settings} onUpdate={setSettings} onNavigate={(tab) => setActiveTab(tab)} />;
      case 'departments': return (
        <GenericListView
          title="Departments & Teams"
          icon="fa-sitemap"
          items={departments}
          columns={['id', 'name', 'manager', 'head']}
          module="departments"
          canImport={currentUser?.role === UserRole.ADMIN}
          onUpdate={fetchCoreData}
          onAdd={() => setMgmtModal({ open: true, type: 'Department' })}
          onEdit={(item) => setMgmtModal({ open: true, type: 'Department', data: item })}
          onDelete={(item) => handleDeleteGeneric('Department', item.id)}
        />
      );
      default: return <div className="p-20 text-center text-slate-400 poppins">Select a module to begin.</div>;
    }
  };

  if (!isInitialized) return (
    <div className="h-screen flex items-center justify-center bg-slate-50">
      <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
    </div>
  );

  // Support /reset?token=... — render the reset view before the login screen.
  const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const resetToken = urlParams?.get('token') && (window.location.pathname === '/reset' || urlParams?.has('reset'))
    ? urlParams.get('token')
    : null;

  if (!currentUser && resetToken) return (
    <>
      <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
      <ResetPasswordView
        token={resetToken}
        softwareName={settings.software_name}
        themeColor={settings.primary_color}
        onDone={() => { window.history.replaceState({}, '', '/'); }}
      />
    </>
  );

  if (!currentUser) return (
    <>
      <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
      <Login
        onLogin={handleLogin}
        softwareName={settings.software_name}
        themeColor={settings.primary_color}
      />
    </>
  );

  if (!licenseState.valid) return (
    <>
      <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6 poppins">
        <div className="max-w-xl w-full bg-white rounded-[40px] p-10 text-center shadow-2xl">
          <div className="w-20 h-20 bg-rose-50 text-rose-500 rounded-3xl flex items-center justify-center mx-auto mb-6 text-3xl">
            <i className="fas fa-lock"></i>
          </div>
          <h2 className="text-2xl font-bold mb-4">Software Activation</h2>
          <p className="text-slate-500 mb-6">Your enterprise system is currently locked. Provide your System ID to receive an activation key.</p>
          <div className="bg-slate-50 p-4 rounded-xl mb-6 font-mono text-sm border border-slate-100">{settings.system_id || 'Generating ID...'}</div>
          <textarea required rows={3} placeholder="Activation Key" className="w-full p-4 border rounded-xl mb-4 font-mono text-xs focus:ring-2 focus:ring-indigo-500 outline-none" value={activationKey} onChange={e => setActivationKey(e.target.value)} />
          <button onClick={handleActivate} disabled={isActivating} className="w-full py-4 bg-indigo-600 text-white rounded-xl font-bold shadow-lg shadow-indigo-100 disabled:opacity-60">
            {isActivating ? 'Activating...' : 'Activate Enterprise Access'}
          </button>
        </div>
      </div>
    </>
  );

  return (
    <div className={`flex min-h-screen bg-slate-50 theme-${settings.primary_color}`}>
      <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
      <Sidebar
        userRole={currentUser.role}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onLogout={handleLogout}
        onChangePassword={() => setShowChangePassword(true)}
        onEditProfile={() => setShowProfile(true)}
        permissions={currentRole?.permissions?.split(',') || []}
        appName={settings.software_name}
        themeColor={settings.primary_color}
        logoIcon={settings.software_logo}
        licenseExpiry={licenseState.expiry}
        badges={{ items: lowStockCount }}
        mobileOpen={mobileSidebarOpen}
        onMobileClose={() => setMobileSidebarOpen(false)}
      />
      <main className="flex-1 lg:ml-64 p-6 lg:p-12">
        {dataLoading && <div className="fixed top-0 left-0 w-full h-1 bg-indigo-600 animate-pulse z-50"></div>}
        <div className="max-w-[1440px] mx-auto">
          <header className="mb-10 flex flex-col md:flex-row md:items-end justify-between gap-6 animate-fadeIn">
            <div className="space-y-1">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setMobileSidebarOpen(true)}
                  className="lg:hidden w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-600 flex items-center justify-center hover:bg-slate-50 shadow-sm"
                  title="Open menu"
                >
                  <i className="fas fa-bars"></i>
                </button>
                <div className="w-2 h-8 bg-indigo-600 rounded-full"></div>
                <h1 className="text-2xl md:text-3xl font-black text-slate-800 poppins tracking-tight">
                  {activeTab.charAt(0).toUpperCase() + activeTab.slice(1).replace('-', ' ')}
                </h1>
              </div>
              <div className="flex items-center gap-3 pl-5">
                <span className="px-2.5 py-1 bg-indigo-600 text-white rounded-lg text-[10px] font-black uppercase tracking-widest shadow-lg shadow-indigo-100">
                  {currentUser.department || 'All Domains'}
                </span>
                <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">
                  {currentUser.role} Control Panel
                </p>
              </div>
            </div>
            <div className="flex items-center gap-4 bg-white px-6 py-4 rounded-[2rem] border border-slate-100 shadow-sm">
              <div className="w-12 h-12 bg-slate-50 text-slate-400 rounded-2xl flex items-center justify-center text-xl border border-slate-100">
                <i className="fas fa-user-circle"></i>
              </div>
              <div className="hidden sm:block">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] leading-none mb-1">Active Identity</p>
                <p className="text-sm font-bold text-slate-800">{currentUser.full_name}</p>
              </div>
            </div>
          </header>
          <LicenseBanner expiry={licenseState.expiry} onAction={() => setActiveTab('settings')} />
          <div className="relative">
            {dataLoading && allUsers.length === 0 && employees.length === 0 && items.length === 0
              ? <PageSkeleton />
              : renderModule()}
          </div>
        </div>
      </main>

      {mgmtModal.open && (
        <Modal title={`${mgmtModal.data ? 'Update' : 'New Registration:'} ${mgmtModal.type}`} onClose={() => setMgmtModal({ ...mgmtModal, open: false })}>
          {mgmtModal.type === 'Employee' && <ManagementForm type="Employee" initialData={mgmtModal.data} onSubmit={handleSaveGeneric} />}
          {mgmtModal.type === 'Department' && <ManagementForm type="Department" initialData={mgmtModal.data} onSubmit={handleSaveGeneric} />}
          {mgmtModal.type === 'Purchase' && <PurchaseForm onSubmit={handleSaveGeneric} suppliers={suppliers} locations={[]} departments={departments} budgets={budgets} initialData={mgmtModal.data} currencySymbol={settings.currency_symbol} />}
          {mgmtModal.type === 'Assignment' && (
            <AssignmentForm
              items={items}
              departments={departments}
              initialItem={mgmtModal.data}
              onSubmit={async () => { setMgmtModal({ ...mgmtModal, open: false }); await fetchCoreData(); }}
              onCancel={() => setMgmtModal({ ...mgmtModal, open: false })}
            />
          )}
          {mgmtModal.type === 'Maintenance' && <MaintenanceForm items={items} onSubmit={(l) => handleSaveGeneric(l)} initialData={mgmtModal.data} currencySymbol={settings.currency_symbol} />}
          {mgmtModal.type === 'Supplier' && <SupplierForm onSubmit={(s) => handleSaveGeneric(s)} initialData={mgmtModal.data} />}
          {mgmtModal.type === 'License' && <LicenseForm suppliers={suppliers} onSubmit={(l) => handleSaveGeneric(l)} initialData={mgmtModal.data} />}
          {mgmtModal.type === 'Dispose' && <SaleForm item={mgmtModal.data} onSubmit={(s) => handleSaveGeneric(s)} currencySymbol={settings.currency_symbol} />}
          {mgmtModal.type === 'GatePass' && <GatePassForm items={items.filter(i => i.status !== ItemStatus.SOLD && i.status !== ItemStatus.SCRAPPED)} onSubmit={(g) => handleSaveGeneric(g)} initialData={mgmtModal.data} />}
          {mgmtModal.type === 'AssetEntry' && (
            <AssetEntrySelection
              onReceivePurchase={() => { setMgmtModal({ open: false, type: '' }); setActiveTab('purchases'); }}
              onDirectEntry={() => setMgmtModal({ open: true, type: 'DirectAdd' })}
              onCancel={() => setMgmtModal({ open: false, type: '' })}
            />
          )}
          {mgmtModal.type === 'DirectAdd' && <DirectAssetForm onSubmit={handleSaveGeneric} locations={[]} departments={departments} />}
        </Modal>
      )}

      {viewModal.open && (
        <Modal title="Details View" onClose={() => setViewModal({ ...viewModal, open: false })}>
          {viewModal.type === 'Employee' && (
            <EmployeeDetails
              employee={viewModal.data}
              items={items.filter(i => i.assignedTo === viewModal.data.name)}
              allUsers={allUsers}
              currentUser={currentUser!}
              linkedUser={allUsers.find(u => u.full_name === viewModal.data.name || u.id === viewModal.data.id.replace('EMP-U-', ''))}
            />
          )}
          {viewModal.type === 'Details' && <ItemDetails item={viewModal.data} movements={movements} currencySymbol={settings.currency_symbol} currentUser={currentUser!} onChanged={fetchCoreData} />}
        </Modal>
      )}

      {showChangePassword && (
        <ChangePasswordModal
          forced={!!currentUser.force_password_change}
          onClose={() => setShowChangePassword(false)}
          onChanged={async () => {
            setShowChangePassword(false);
            try {
              const refreshed = await apiService.getMe();
              setCurrentUser(refreshed);
            } catch (_) {}
          }}
        />
      )}

      {showProfile && (
        <SelfProfileModal
          user={currentUser}
          onClose={() => setShowProfile(false)}
          onSaved={(u) => { setCurrentUser(u); setShowProfile(false); }}
        />
      )}
    </div>
  );
};

export default App;

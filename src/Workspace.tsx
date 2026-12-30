import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { Department, Employee, GatePassRecord, InventoryItem, ItemStatus, License, MaintenanceLog, PersonRef, PersonalBudget, Supplier, SystemSettings, User } from './types.ts';
import { apiService } from './api.ts';
import { Session, can } from './lib/permissions.ts';
import { onlyChanges } from './lib/changes.ts';
import { isActiveAsset, lowStock } from './lib/stock.ts';
import { printHandover } from './lib/papers.ts';
import { companyName } from './lib/settings.ts';
import { Route, dropSub, go, readRoute } from './lib/route.ts';
import { TAB_BY_ID, mayOpen } from './nav.ts';
import { confirmDialog } from './components/Confirm.tsx';
import { Button, EmptyState, Notice } from './components/ui.tsx';
import Sidebar from './components/Sidebar.tsx';
import Topbar from './components/Topbar.tsx';
import Modal from './components/Modal.tsx';
import LicenseBanner from './components/LicenseBanner.tsx';
import PageSkeleton from './components/Skeleton.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';

// Screens are loaded on demand so the first paint only ships the frame.
const Account = lazy(() => import('./components/Account.tsx'));
const AnnouncementsBoard = lazy(() => import('./components/AnnouncementsBoard.tsx'));
const AssetEntrySelection = lazy(() => import('./components/AssetEntrySelection.tsx'));
const AssignmentForm = lazy(() => import('./components/AssignmentForm.tsx'));
const AttendanceModule = lazy(() => import('./components/AttendanceModule.tsx'));
const AuditLogViewer = lazy(() => import('./components/AuditLogViewer.tsx'));
const BudgetModule = lazy(() => import('./components/BudgetModule.tsx'));
const Dashboard = lazy(() => import('./components/Dashboard.tsx'));
const DirectAssetForm = lazy(() => import('./components/DirectAssetForm.tsx'));
const EmployeeDetails = lazy(() => import('./components/EmployeeDetails.tsx'));
const GatePassForm = lazy(() => import('./components/GatePassForm.tsx'));
const GatePassList = lazy(() => import('./components/GatePassList.tsx'));
const GenericListView = lazy(() => import('./components/GenericListView.tsx'));
const Home = lazy(() => import('./components/Home.tsx'));
const InventoryTable = lazy(() => import('./components/InventoryTable.tsx'));
const ItemDetails = lazy(() => import('./components/ItemDetails.tsx'));
const KitsModule = lazy(() => import('./components/KitsModule.tsx'));
const LeaveModule = lazy(() => import('./components/LeaveModule.tsx'));
const LedgerList = lazy(() => import('./components/LedgerList.tsx'));
const LicenseForm = lazy(() => import('./components/LicenseForm.tsx'));
const LicenseList = lazy(() => import('./components/LicenseList.tsx'));
const Lists = lazy(() => import('./components/Lists.tsx'));
const MaintenanceForm = lazy(() => import('./components/MaintenanceForm.tsx'));
const MaintenanceList = lazy(() => import('./components/MaintenanceList.tsx'));
const ManagementForm = lazy(() => import('./components/ManagementForm.tsx'));
const MyPayslips = lazy(() => import('./components/MyPayslips.tsx'));
const NotificationCenter = lazy(() => import('./components/NotificationCenter.tsx'));
const OrgChart = lazy(() => import('./components/OrgChart.tsx'));
const PurchaseForm = lazy(() => import('./components/PurchaseForm.tsx'));
const PurchaseModule = lazy(() => import('./components/PurchaseModule.tsx'));
const ReorderSuggestions = lazy(() => import('./components/ReorderSuggestions.tsx'));
const Reports = lazy(() => import('./components/Reports.tsx'));
const RoleManagement = lazy(() => import('./components/RoleManagement.tsx'));
const SalaryModule = lazy(() => import('./components/SalaryModule.tsx'));
const SaleForm = lazy(() => import('./components/SaleForm.tsx'));
const SalesList = lazy(() => import('./components/SalesList.tsx'));
const Settings = lazy(() => import('./components/Settings.tsx'));
const SupplierForm = lazy(() => import('./components/SupplierForm.tsx'));
const SupplierList = lazy(() => import('./components/SupplierList.tsx'));
const SystemHealthDashboard = lazy(() => import('./components/SystemHealthDashboard.tsx'));
const UserManagement = lazy(() => import('./components/UserManagement.tsx'));

/** Lists shared by several screens. */
interface Data {
  directory: User[]; employees: Employee[]; departments: Department[]; items: InventoryItem[]; suppliers: Supplier[]; licenses: License[];
  maintenance_logs: MaintenanceLog[]; budgets: PersonalBudget[]; gate_passes: GatePassRecord[]; people: PersonRef[];
}
type ListName = keyof Data;
const EMPTY: Data = { directory: [], employees: [], departments: [], items: [], suppliers: [], licenses: [], maintenance_logs: [], budgets: [], gate_passes: [], people: [] };
/** What each list needs before the page even asks for it (see MODULES on the server). */
const READ: Record<ListName, string | string[] | null> = {
  directory: null, departments: null,
  employees: ['hr.view', 'hr.salaries.view'],
  items: ['inv.view', 'inv.procure', 'inv.maintenance', 'inv.move', 'inv.requests'],
  suppliers: ['sys.suppliers', 'inv.procure', 'inv.view', 'sys.licenses'],
  licenses: 'sys.licenses', maintenance_logs: ['inv.maintenance', 'inv.view'],
  budgets: ['inv.budget', 'inv.procure'], gate_passes: ['inv.view', 'inv.move'], people: ['inv.move', 'inv.requests']
};
// Lists each screen, and the forms opened from it, work with. They are loaded
// when the screen is first opened; screens not listed load their own data.
const TAB_DATA: Record<string, ListName[]> = {
  employees: ['employees', 'directory', 'departments'], 'org-chart': ['employees', 'directory'],
  attendance: ['employees', 'directory'], leaves: ['employees', 'directory'],
  dashboard: ['items'], items: ['items', 'departments', 'suppliers', 'budgets', 'people'],
  purchases: ['items', 'budgets', 'departments', 'suppliers'], reorder: ['items', 'suppliers', 'budgets', 'departments'],
  kits: ['items'], maintenance: ['maintenance_logs', 'items'], suppliers: ['suppliers'], licenses: ['licenses', 'suppliers'],
  budgets: ['budgets', 'items', 'departments'], sales: ['items'], gate_pass: ['gate_passes', 'items'],
  departments: ['departments', 'directory'], reports: ['departments']
};
// Form -> table it is saved in, and its name.
const STORE: Record<string, ListName> = { Employee: 'employees', Department: 'departments', Maintenance: 'maintenance_logs', GatePass: 'gate_passes', Supplier: 'suppliers', License: 'licenses', Purchase: 'items', DirectAdd: 'items' };
const FORM_TITLE: Record<string, string> = {
  Employee: 'staff member', Department: 'department', Maintenance: 'maintenance ticket', GatePass: 'gate pass', Supplier: 'supplier', License: 'software licence',
  Purchase: 'purchase', DirectAdd: 'asset', Assignment: 'Assign asset', Dispose: 'Sell or scrap', AssetEntry: 'Add asset'
};
// Saving one list can change others (budget totals, asset status, names).
const ALSO: Partial<Record<ListName, ListName[]>> = {
  items: ['budgets'], maintenance_logs: ['items'], departments: ['employees', 'directory', 'items'], employees: ['directory', 'people'], suppliers: ['items', 'licenses']
};

type Dialog = { type: string; data?: any; isNew?: boolean } | null;

const NoAccess: React.FC<{ tab: string }> = ({ tab }) => (
  <EmptyState icon="fa-lock" title="You do not have access to this page" hint={`Ask your administrator if you need "${TAB_BY_ID[tab]?.label || tab}".`} action={<Button onClick={() => go('home')}>Go to Home</Button>} />
);

interface WorkspaceProps { session: Session; settings: SystemSettings; onSettings: (s: SystemSettings) => void; onSession: (s: Session) => void; onSignOut: () => void }

/** The software after signing in: menu, top bar, the open screen and its dialogs. */
const Workspace: React.FC<WorkspaceProps> = ({ session, settings, onSettings, onSession, onSignOut }) => {
  const [route, setRoute] = useState<Route>(readRoute);
  const [data, setData] = useState<Data>(EMPTY);
  const [loaded, setLoaded] = useState<Set<ListName>>(new Set());
  const requested = useRef(new Set<ListName>());
  const [homeLowStock, setHomeLowStock] = useState(0);
  const [unread, setUnread] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const [narrow, setNarrow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Dialog>(null);
  const [view, setView] = useState<Dialog>(null);

  const me = session.user;
  const tab = TAB_BY_ID[route.tab] ? route.tab : 'home';
  const access = `${session.permissions.join()}|${session.features.join()}|${session.scope}|${session.asset_scope}`;

  // ---------------------------------------------------------------- address
  useEffect(() => {
    if (!TAB_BY_ID[readRoute().tab]) go('home');
    const onHash = () => { setRoute(readRoute()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => { document.title = `${TAB_BY_ID[tab].label} · ${settings.software_name || 'XploCore'}`; }, [tab, settings.software_name]);

  // ---------------------------------------------------------------- unread alerts
  useEffect(() => {
    let alive = true;
    const load = () => apiService.getUnreadCount().then(n => { if (alive) setUnread(n); }).catch(() => {});
    load();
    const id = setInterval(load, 60_000);
    const told = (e: Event) => setUnread((e as CustomEvent).detail.unread);
    window.addEventListener('xplocore:notifications-loaded', told);
    return () => { alive = false; clearInterval(id); window.removeEventListener('xplocore:notifications-loaded', told); };
  }, []);

  // ---------------------------------------------------------------- shared lists
  /** Load lists (only those the person may read). One failure never blanks the rest. */
  const load = useCallback(async (names: ListName[]) => {
    const wanted = Array.from(new Set(names)).filter(n => can(READ[n]));
    wanted.forEach(n => requested.current.add(n));
    const results = await Promise.allSettled(wanted.map(n => apiService.get<any>(n)));
    const got: Partial<Data> = {};
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') { got[wanted[i]] = r.value || []; return; }
      requested.current.delete(wanted[i]);                     // try again when the screen is reopened
      toast.error(`Could not load ${wanted[i].replace(/_/g, ' ')}: ${r.reason?.message || 'unknown error'}`, { id: `load-${wanted[i]}` });
    });
    setData(d => ({ ...d, ...got }));
    setLoaded(prev => new Set([...prev, ...names]));
  }, []);
  /** Reload lists after a change; ones no screen has opened yet are left alone. */
  const refresh = useCallback((names: ListName[]) => load(names.filter(n => requested.current.has(n))), [load]);
  // Permissions changed while working: forget what was loaded with the old ones.
  useEffect(() => { requested.current.clear(); setLoaded(new Set()); setData(EMPTY); }, [access]);
  useEffect(() => {
    const missing = (TAB_DATA[tab] || []).filter(n => !requested.current.has(n));
    if (missing.length && mayOpen(TAB_BY_ID[tab])) load(missing);
  }, [tab, access, load]);

  const { directory, employees, departments, items, suppliers, licenses, maintenance_logs, budgets, gate_passes, people } = data;
  const register = useMemo(() => items.filter(i => i.status !== ItemStatus.SOLD && i.status !== ItemStatus.SCRAPPED), [items]);
  const activeAssets = useMemo(() => items.filter(isActiveAsset), [items]);
  const lowCount = useMemo(() => (loaded.has('items') ? lowStock(items).length : homeLowStock), [items, loaded, homeLowStock]);

  // A record in the address opens its window once the list is there.
  useEffect(() => {
    if (!route.sub) return;
    if (tab === 'items' && loaded.has('items')) { const i = items.find(x => x.id === route.sub); if (i) setView({ type: 'Item', data: i }); else toast.error(`${route.sub} was not found`); }
    if (tab === 'employees' && loaded.has('employees')) { const e = employees.find(x => x.id === route.sub); if (e) setView({ type: 'Employee', data: e }); else toast.error(`${route.sub} was not found`); }
  }, [route, tab, loaded]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the address or the loaded lists change
  const closeView = () => { setView(null); dropSub(); };

  // ---------------------------------------------------------------- save and delete
  const closeForm = () => setForm(null);
  const changed = (store: ListName) => refresh([store, ...(ALSO[store] || [])]);

  const save = async (values: any, batch?: { quantity: number; serials: string[] }) => {
    const store = form && STORE[form.type];
    if (saving || !store) return;
    setSaving(true);
    try {
      const isNew = form.isNew ?? !form.data?.id;
      let res: any;
      if (batch && store === 'items') res = await apiService.createItems(values, batch.quantity, batch.serials);
      else if (isNew) res = await apiService.create(store, values);
      else {
        // Send only what was changed, so two people can work on the same record.
        const patch = onlyChanges(form.data, values);
        if (Object.keys(patch).length) res = await apiService.update(store, form.data.id, patch);
      }
      closeForm();
      toast.success(batch ? `${batch.quantity} assets saved` : 'Saved');
      if (res?.warning) toast(res.warning, { icon: '⚠️', duration: 7000 });
      await changed(store);
    } catch (err: any) { toast.error(err.message || 'Could not save', { duration: 6000 }); }
    finally { setSaving(false); }
  };
  const remove = async (type: string, id: string, name?: string) => {
    if (!await confirmDialog({ title: `Delete ${name ? `"${name}"` : `this ${FORM_TITLE[type]}`}?`, body: 'This cannot be undone.', tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.genericDelete(STORE[type], id); toast.success('Deleted'); await changed(STORE[type]); }
    catch (err: any) { toast.error(err.message || 'Could not delete', { duration: 8000 }); }
  };
  /** Run an asset action (receive, return …) and refresh what it touches. */
  const itemAction = async (fn: () => Promise<any>, done: string) => {
    try { await fn(); toast.success(done); closeForm(); await refresh(['items', 'gate_passes']); return true; }
    catch (err: any) { toast.error(err.message || 'That did not work', { duration: 6000 }); return false; }
  };

  // ---------------------------------------------------------------- screens
  const screen = () => {
    const cur = settings.currency_symbol, manageStaff = can('hr.employees.manage'), manageAssets = can('inv.manage');
    switch (tab) {
      case 'home': return <Home currentUser={me} settings={settings} onNavigate={go} onLowStock={setHomeLowStock} />;
      case 'account': return <Account session={session} onSession={(s) => { onSession(s); refresh(['directory', 'employees']); }} />;
      case 'announcements': return <AnnouncementsBoard currentUser={me} />;
      case 'notifications': return <NotificationCenter />;
      case 'my-payslips': return <MyPayslips currentUser={me} settings={settings} />;

      case 'employees': return (
        <GenericListView
          title="Staff" icon="fa-users" items={employees} module="employees" columns={['id', 'name', 'department', 'role', 'joining_date', 'is_active']}
          canImport={manageStaff && can('data.import')} canExport={can('data.export')} onUpdate={() => refresh(['employees', 'directory'])}
          onAdd={manageStaff ? () => setForm({ type: 'Employee' }) : undefined} onEdit={manageStaff ? item => setForm({ type: 'Employee', data: item }) : undefined}
          onDelete={can('hr.employees.delete') ? item => remove('Employee', item.id, item.name) : undefined} onView={item => setView({ type: 'Employee', data: item })}
        />
      );
      case 'org-chart': return <OrgChart employees={employees} allUsers={directory} />;
      case 'attendance': return <AttendanceModule currentUser={me} allUsers={directory} employees={employees} settings={settings} />;
      case 'leaves': return <LeaveModule currentUser={me} allUsers={directory} employees={employees} settings={settings} />;
      case 'salaries': return <SalaryModule currentUser={me} settings={settings} onRefresh={() => refresh(['employees'])} />;

      case 'dashboard': return <Dashboard items={activeAssets} onNavigate={go} />;
      case 'items': return (
        <InventoryTable
          items={register} currencySymbol={cur} canManage={manageAssets} canMove={can('inv.move')} onUpdate={() => refresh(['items', 'budgets'])}
          onEdit={i => setForm({ type: 'Purchase', data: i })} onView={i => setView({ type: 'Item', data: i })} onAddAsset={() => setForm({ type: 'AssetEntry' })} onAssign={i => setForm({ type: 'Assignment', data: i })}
          onReturn={async i => { if (await confirmDialog({ title: `Return ${i.name} to stock?`, body: i.assignedTo ? `It is with ${i.assignedTo} now.` : undefined, confirmLabel: 'Return' })) itemAction(() => apiService.returnItem(i.id), 'Returned to stock'); }}
          onReceive={i => itemAction(() => apiService.receiveItem(i.id), 'Received into stock')} onDispose={i => setForm({ type: 'Dispose', data: i })}
        />
      );
      case 'kits': return <KitsModule items={items} settings={settings} canManage={manageAssets} onUpdate={() => refresh(['items'])} />;
      case 'purchases': return <PurchaseModule items={items} onUpdate={() => refresh(['items', 'budgets'])} budgets={budgets} departments={departments} suppliers={suppliers} currencySymbol={cur} />;
      case 'reorder': return <ReorderSuggestions items={items} suppliers={suppliers} settings={settings} onCreatePurchase={seed => setForm({ type: 'Purchase', data: seed, isNew: true })} />;
      case 'budgets': return <BudgetModule budgets={budgets} items={items} departments={departments} onUpdate={() => refresh(['budgets', 'items'])} currencySymbol={cur} />;
      case 'gate_pass': return (
        <GatePassList company={companyName()} records={gate_passes} canManage={can('inv.move')} onAdd={() => setForm({ type: 'GatePass' })} onEdit={r => setForm({ type: 'GatePass', data: r })}
          onClose={r => itemAction(() => apiService.closeGatePass(r.id), 'Gate pass closed')} onDelete={r => remove('GatePass', r.id)} />
      );
      case 'movements': return <LedgerList />;
      case 'maintenance': return (
        <MaintenanceList logs={maintenance_logs} items={items} onUpdate={() => refresh(['maintenance_logs', 'items'])} onAdd={() => setForm({ type: 'Maintenance' })} onEdit={l => setForm({ type: 'Maintenance', data: l })}
          onDelete={l => remove('Maintenance', String(l.id))} currencySymbol={cur} />
      );
      case 'sales': return <SalesList items={items} currencySymbol={cur} />;

      case 'departments': return (
        <GenericListView title="Departments" icon="fa-building" items={departments} columns={['id', 'name', 'manager', 'head', 'budget_allocated']} module="departments" canImport={can('data.import')} canExport={can('data.export')} onUpdate={() => changed('departments')}
          onAdd={() => setForm({ type: 'Department' })} onEdit={item => setForm({ type: 'Department', data: item })} onDelete={item => remove('Department', item.id, item.name)} />
      );
      case 'suppliers': return <SupplierList suppliers={suppliers} onAdd={() => setForm({ type: 'Supplier' })} onEdit={s => setForm({ type: 'Supplier', data: s })} onUpdate={() => refresh(['suppliers', 'items'])} />;
      case 'licenses': return <LicenseList licenses={licenses} suppliers={suppliers} onAdd={() => setForm({ type: 'License' })} onEdit={l => setForm({ type: 'License', data: l })} onUpdate={() => refresh(['licenses'])} />;
      case 'reports': return <Reports departments={departments} settings={settings} />;

      case 'user-mgmt': return <UserManagement currentUser={me} onChanged={() => refresh(['directory', 'employees'])} />;
      case 'roles': return <RoleManagement />;
      case 'lists': return <Lists section={route.sub} />;
      case 'audit-logs': return <AuditLogViewer />;
      case 'system-health': return <SystemHealthDashboard />;
      case 'settings': return <Settings settings={settings} section={route.sub} onSaved={onSettings} />;
      default: return null;
    }
  };

  const allowed = mayOpen(TAB_BY_ID[tab]);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const confirmZone = async () => {
    try { onSettings(await apiService.updateSettings({ timezone: zone, timezone_confirmed: true })); toast.success(`Time zone set to ${zone}`); }
    catch (err: any) { toast.error(err.message || 'Could not save the time zone'); }
  };

  return (
    <div className="min-h-dvh bg-slate-50">
      <a href="#main" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:top-3 focus:left-3 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-primary-600 focus:text-white">Skip to the page</a>
      <Sidebar settings={settings} tab={tab} onOpen={go} badges={{ notifications: unread, items: lowCount, reorder: lowCount }} open={menuOpen} onClose={closeMenu} onWidth={setNarrow} />
      <div className={`transition-[padding] duration-200 ${narrow ? 'lg:pl-[4.5rem]' : 'lg:pl-64'}`}>
        <Topbar session={session} unread={unread} onMenu={() => setMenuOpen(true)} onOpen={go} onSignOut={onSignOut} />
        <main id="main" tabIndex={-1} className="outline-none p-4 sm:p-6 lg:p-8 max-w-[1500px] mx-auto">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 min-h-11">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-800 poppins">{TAB_BY_ID[tab].label}</h1>
            <div id="page-actions" className="flex flex-wrap items-center gap-2"></div>
          </div>
          {can('system.settings') && <LicenseBanner expiry={settings.license_expiry} onAction={() => go('settings', 'licence')} />}
          {can('system.settings') && settings.timezone_confirmed === false && (
            <Notice tone="warning" className="mb-5" action={<><Button size="sm" onClick={confirmZone}>Use this zone</Button><Button size="sm" tone="secondary" onClick={() => go('settings', 'region')}>Choose another</Button></>}>
              Which time zone is your company in? This computer uses <b>{zone.replace(/_/g, ' ')}</b>. Check-in times depend on it.
            </Notice>
          )}
          <ErrorBoundary key={`${tab}|${access}`} compact>
            <Suspense fallback={<PageSkeleton />}>
              {!allowed ? <NoAccess tab={tab} /> : (TAB_DATA[tab] || []).every(n => loaded.has(n)) ? screen() : <PageSkeleton />}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>

      {form && (
        <Modal title={STORE[form.type] ? `${form.data && !form.isNew ? 'Edit' : 'New'} ${FORM_TITLE[form.type]}` : FORM_TITLE[form.type]} onClose={closeForm}>
          <Suspense fallback={<PageSkeleton />}>
            {(form.type === 'Employee' || form.type === 'Department') && <ManagementForm type={form.type} initialData={form.data} onSubmit={save} departments={departments} allUsers={directory} busy={saving} />}
            {form.type === 'Purchase' && <PurchaseForm onSubmit={save} suppliers={suppliers} departments={departments} budgets={budgets} initialData={form.data} isNew={!!form.isNew} currencySymbol={settings.currency_symbol} busy={saving} />}
            {form.type === 'DirectAdd' && <DirectAssetForm onSubmit={save} departments={departments} busy={saving} />}
            {form.type === 'Maintenance' && <MaintenanceForm items={register.filter(i => !i.is_kit)} onSubmit={save} initialData={form.data} currencySymbol={settings.currency_symbol} busy={saving} />}
            {form.type === 'Supplier' && <SupplierForm onSubmit={save} initialData={form.data} busy={saving} />}
            {form.type === 'License' && <LicenseForm suppliers={suppliers} onSubmit={save} initialData={form.data} busy={saving} />}
            {form.type === 'GatePass' && <GatePassForm items={register.filter(i => !i.is_kit && i.status !== ItemStatus.PURCHASED)} onSubmit={save} initialData={form.data} busy={saving} />}
            {form.type === 'Dispose' && <SaleForm item={form.data} currencySymbol={settings.currency_symbol} onSubmit={body => itemAction(() => apiService.disposeItem(form.data.id, body), body.mode === 'SCRAPPED' ? 'Asset scrapped' : 'Sale recorded')} />}
            {form.type === 'AssetEntry' && <AssetEntrySelection onReceivePurchase={() => { closeForm(); go('purchases'); }} onDirectEntry={() => setForm({ type: 'DirectAdd' })} onCancel={closeForm} />}
            {form.type === 'Assignment' && (
              <AssignmentForm
                items={items} departments={departments} people={people} initialItem={form.data} onCancel={closeForm}
                onSubmit={async (itemId, body) => {
                  if (!await itemAction(() => apiService.assignItem(itemId, body), 'Asset assigned')) return;
                  const item = items.find(i => i.id === itemId), person = people.find(x => x.id === body.employee_id);
                  if (!item || !await confirmDialog({ title: 'Print the handover form?', body: `${person?.name || body.assignedTo} can sign for ${item.name}.`, confirmLabel: 'Print' })) return;
                  if (!await printHandover({ ...item, assignmentDate: undefined as any }, { name: person?.name || body.assignedTo || '', department: body.department || person?.department }, companyName())) toast.error('Allow pop-ups to print');
                }}
              />
            )}
          </Suspense>
        </Modal>
      )}
      {view && (
        <Modal title={view.type === 'Item' ? view.data.name : view.data.name || 'Details'} onClose={closeView}>
          <Suspense fallback={<PageSkeleton />}>
            {view.type === 'Employee' && <EmployeeDetails employee={employees.find(e => e.id === view.data.id) || view.data} allUsers={directory} linkedUser={directory.find(u => u.id === view.data.user_id)} />}
            {view.type === 'Item' && <ItemDetails company={companyName()} item={items.find(i => i.id === view.data.id) || view.data} currencySymbol={settings.currency_symbol} onChanged={() => refresh(['items'])} />}
          </Suspense>
        </Modal>
      )}
    </div>
  );
};

export default Workspace;

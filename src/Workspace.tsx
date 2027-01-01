import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-hot-toast';
import { SystemSettings } from './types.ts';
import { apiService } from './api.ts';
import { Session, can } from './lib/permissions.ts';
import { lowStock } from './lib/stock.ts';
import { StoreProvider, useStore } from './lib/store.tsx';
import { onDemand } from './lib/onDemand.ts';
import { Route, go, readRoute } from './lib/route.ts';
import { mayLeave, unsaved } from './lib/unsaved.ts';
import { MOVED, TAB_BY_ID, mayOpen } from './nav.ts';
import { Button, EmptyState, Notice } from './components/ui.tsx';
import Sidebar from './components/Sidebar.tsx';
import Topbar from './components/Topbar.tsx';
import Search from './components/Search.tsx';
import LicenseBanner from './components/LicenseBanner.tsx';
import PageSkeleton from './components/Skeleton.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';

// Screens are loaded on demand so the first paint only ships the frame. Each one
// loads what it needs and has its own dialogs; `sub` is the part of the address
// after the screen: a record, or a section of the page.
const LOAD = {
  home: () => import('./components/Home.tsx'),
  account: () => import('./components/Account.tsx'),
  attendance: () => import('./components/AttendanceModule.tsx'),
  leaves: () => import('./components/LeaveModule.tsx'),
  settings: () => import('./components/Settings.tsx'),
  'user-mgmt': () => import('./components/UserManagement.tsx'),
  announcements: () => import('./components/AnnouncementsBoard.tsx'),
  notifications: () => import('./components/NotificationCenter.tsx'),
  'my-assets': () => import('./components/MyAssets.tsx'),
  'my-payslips': () => import('./components/MyPayslips.tsx'),
  employees: () => import('./components/Staff.tsx'),
  'org-chart': () => import('./components/OrgChart.tsx'),
  salaries: () => import('./components/SalaryModule.tsx'),
  dashboard: () => import('./components/AssetOverview.tsx'),
  'staff-overview': () => import('./components/StaffOverview.tsx'),
  items: () => import('./components/Assets.tsx'),
  requests: () => import('./components/Requests.tsx'),
  maintenance: () => import('./components/Maintenance.tsx'),
  purchases: () => import('./components/Purchases.tsx'),
  budgets: () => import('./components/Budgets.tsx'),
  kits: () => import('./components/Kits.tsx'),
  gate_pass: () => import('./components/GatePasses.tsx'),
  'stock-checks': () => import('./components/StockChecks.tsx'),
  movements: () => import('./components/LedgerList.tsx'),
  sales: () => import('./components/GoneAssets.tsx'),
  departments: () => import('./components/Departments.tsx'),
  suppliers: () => import('./components/Suppliers.tsx'),
  licenses: () => import('./components/Licences.tsx'),
  reports: () => import('./components/Reports.tsx'),
  roles: () => import('./components/RoleManagement.tsx'),
  lists: () => import('./components/Lists.tsx'),
  'audit-logs': () => import('./components/AuditLogViewer.tsx'),
  'system-health': () => import('./components/SystemHealth.tsx')
};
const Home = lazy(onDemand(LOAD.home)), Account = lazy(onDemand(LOAD.account)), AttendanceModule = lazy(onDemand(LOAD.attendance)), LeaveModule = lazy(onDemand(LOAD.leaves)), Settings = lazy(onDemand(LOAD.settings)), UserManagement = lazy(onDemand(LOAD['user-mgmt']));
type Plain = React.ComponentType<{ sub?: string }>;
/** The screens that need nothing but the address. */
const SCREENS = Object.fromEntries(Object.entries(LOAD).map(([id, load]) => [id, lazy(onDemand(load as () => Promise<{ default: Plain }>))])) as Record<string, Plain>;
/** Fetch the code of a screen as soon as the pointer rests on its menu entry. */
const prepare = (tab: string) => { LOAD[tab as keyof typeof LOAD]?.().catch(() => {}); };

const NoAccess: React.FC<{ tab: string }> = ({ tab }) => (
  <EmptyState icon="fa-lock" title="You do not have access to this page" hint={`Ask your administrator if you need "${TAB_BY_ID[tab]?.label || tab}".`} action={<Button onClick={() => go('home')}>Go to Home</Button>} />
);
/** A number other screens report through a browser event, for example unread alerts. */
const useReported = (event: string, key: string, start = 0): [number, (n: number) => void] => {
  const [n, setN] = useState(start);
  useEffect(() => {
    const told = (e: Event) => setN((e as CustomEvent).detail[key]);
    window.addEventListener(event, told);
    return () => window.removeEventListener(event, told);
  }, [event, key]);
  return [n, setN];
};

interface WorkspaceProps { session: Session; settings: SystemSettings; onSettings: (s: SystemSettings) => void; onSession: (s: Session) => void; onSignOut: () => void }

/** What is typed in belongs to a page, in Attendance to one of its views. (Settings keeps changes from section to section.) */
const place = (r: Route) => (r.tab === 'attendance' ? `${r.tab}/${r.sub}` : r.tab);

const Frame: React.FC<WorkspaceProps> = ({ session, settings, onSettings, onSession, onSignOut }) => {
  const [route, setRoute] = useState<Route>(readRoute);
  const { data, loaded, refresh } = useStore();
  // What Home counted. The asset list is more exact once a screen has loaded it.
  const [waiting, setWaiting] = useState({ low: 0 }), [asked, setAsked] = useReported('xplocore:requests-loaded', 'open');
  const [unread, setUnread] = useReported('xplocore:notifications-loaded', 'unread');
  const [menuOpen, setMenuOpen] = useState(false), closeMenu = useCallback(() => setMenuOpen(false), []);
  const [narrow, setNarrow] = useState(false);
  const me = session.user, tab = TAB_BY_ID[route.tab] ? route.tab : 'home', sub = route.sub;

  useEffect(() => {
    const read = () => {
      const r = readRoute(), moved = MOVED[r.tab];
      if (moved) go(...moved); else if (!TAB_BY_ID[r.tab]) go('home'); else setRoute(r);
    };
    let last = window.location.href, from = place(readRoute()), asking = false;
    const onHash = async () => {
      const wanted = window.location.href;
      if (unsaved.any() && place(readRoute()) !== from) {
        window.history.replaceState(window.history.state, '', last);          // stay here while asking
        if (asking) return;
        asking = true;
        const yes = await mayLeave();
        asking = false;
        if (yes) window.location.href = wanted;
        return;
      }
      last = wanted; from = place(readRoute()); read(); window.scrollTo(0, 0);
    };
    const renamed = () => { last = window.location.href; from = place(readRoute()); read(); };
    read();
    window.addEventListener('hashchange', onHash);
    window.addEventListener('xplocore:address', renamed);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('xplocore:address', renamed); };
  }, []);
  useEffect(() => { document.title = `${TAB_BY_ID[tab].label} · ${settings.software_name || 'XploCore'}`; }, [tab, settings.software_name]);
  useEffect(() => {
    let alive = true;
    const load = () => apiService.getUnreadCount().then(n => { if (alive) setUnread(n); }).catch(() => {});
    load();
    const id = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(id); };
  }, [setUnread]);

  const low = useMemo(() => (loaded.has('items') ? lowStock(data.items).length : waiting.low), [data.items, loaded, waiting.low]);
  const counted = useCallback((n: { low: number; requests: number }) => { setWaiting({ low: n.low }); setAsked(n.requests); }, [setAsked]);

  const screen = () => {
    switch (tab) {
      case 'home': return <Home currentUser={me} settings={settings} onCounted={counted} />;
      case 'account': return <Account session={session} onSession={s => { onSession(s); refresh(['directory', 'employees']); }} />;
      case 'attendance': return <AttendanceModule currentUser={me} settings={settings} sub={sub} />;
      case 'leaves': return <LeaveModule currentUser={me} sub={sub} />;
      case 'user-mgmt': return <UserManagement currentUser={me} sub={sub} />;
      case 'settings': return <Settings settings={settings} section={sub} onSaved={onSettings} />;
      default: { const Screen = SCREENS[tab]; return <Screen sub={sub} />; }
    }
  };
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const confirmZone = async () => {
    try { onSettings(await apiService.updateSettings({ timezone: zone, timezone_confirmed: true })); toast.success(`Time zone set to ${zone}`); }
    catch (err: any) { toast.error(err.message || 'Could not save the time zone'); }
  };

  return (
    <div className="min-h-dvh bg-page">
      <a href="#main" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:top-3 focus:left-3 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-primary-600 focus:text-white">Skip to the page</a>
      <Sidebar settings={settings} tab={tab} onPoint={prepare} badges={{ notifications: unread, purchases: low, requests: asked }} open={menuOpen} onClose={closeMenu} onWidth={setNarrow} />
      <div className={`transition-[padding] duration-200 ${narrow ? 'lg:pl-[4.5rem]' : 'lg:pl-64'}`}>
        <Topbar session={session} unread={unread} onMenu={() => setMenuOpen(true)} onOpen={go} onSignOut={onSignOut}><Search /></Topbar>
        <main id="main" tabIndex={-1} className="outline-none p-4 sm:p-6 lg:p-8 max-w-[1500px] mx-auto">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 min-h-11">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-800 poppins">{TAB_BY_ID[tab].label}</h1>
            <div id="page-actions" className="flex flex-wrap items-center gap-2"></div>
          </div>
          {can('system.settings') && <LicenseBanner expiry={settings.license_expiry} trial={settings.license_trial} onAction={() => go('settings', 'licence')} />}
          {can('system.settings') && settings.timezone_confirmed === false && (
            <Notice tone="warning" className="mb-5" action={<><Button size="sm" onClick={confirmZone}>Use this zone</Button><Button size="sm" tone="secondary" onClick={() => go('settings', 'region')}>Choose another</Button></>}>
              Which time zone is your company in? This computer uses <b>{zone.replace(/_/g, ' ')}</b>. Check-in times depend on it.
            </Notice>
          )}
          <ErrorBoundary key={tab} compact>
            <Suspense fallback={<PageSkeleton />}>{mayOpen(TAB_BY_ID[tab]) ? screen() : <NoAccess tab={tab} />}</Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
};

/** The software after signing in: menu, top bar and the open screen. When the person's access changes, everything is loaded again. */
const Workspace: React.FC<WorkspaceProps> = props => {
  const { permissions, features, scope, asset_scope } = props.session;
  return <StoreProvider key={`${permissions.join()}|${features.join()}|${scope}|${asset_scope}`}><Frame {...props} /></StoreProvider>;
};
export default Workspace;

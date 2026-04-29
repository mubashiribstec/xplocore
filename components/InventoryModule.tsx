import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Sidebar from './Sidebar.tsx';
import Dashboard from './Dashboard.tsx';
import InventoryTable from './InventoryTable.tsx';
import MaintenanceList from './MaintenanceList.tsx';
import SupplierList from './SupplierList.tsx';
import LicenseList from './LicenseList.tsx';
import GenericListView from './GenericListView.tsx';
import Modal from './Modal.tsx';
import ItemDetails from './ItemDetails.tsx';
import PurchaseForm from './PurchaseForm.tsx';
import AssignmentForm from './AssignmentForm.tsx';
import MaintenanceForm from './MaintenanceForm.tsx';
import LicenseForm from './LicenseForm.tsx';
import DepartmentForm from './DepartmentForm.tsx';
import SupplierForm from './SupplierForm.tsx';
import DepartmentModule from './DepartmentModule.tsx';
import PurchaseModule from './PurchaseModule.tsx';
import BudgetModule from './BudgetModule.tsx';
import AssetEntrySelection from './AssetEntrySelection.tsx';
import DirectAssetForm from './DirectAssetForm.tsx';
import SaleForm from './SaleForm.tsx'; // New
import GatePassForm from './GatePassForm.tsx'; // New
import SalesList from './SalesList.tsx'; // New
import GatePassList from './GatePassList.tsx'; // New

import { InventoryItem, Movement, Supplier, License, MaintenanceLog, ItemStatus, DashboardStats, Department, PersonalBudget, UserRole, GatePassRecord } from '../types.ts';
import { apiService } from '../api.ts';

interface InventoryModuleProps {
    user?: { full_name: string; role: string; };
    appName?: string;
    themeColor?: string;
    apiBaseUrl?: string; // Optional if you want to override API base in the future
}

const InventoryModule: React.FC<InventoryModuleProps> = ({
    user = { full_name: 'Inventory Admin', role: 'ADMIN' },
    appName = 'SmartStock Inventory',
    themeColor = 'indigo'
}) => {
    const [activeTab, setActiveTab] = useState<string>('dashboard');
    const [dataLoading, setDataLoading] = useState(false);

    const [items, setItems] = useState<InventoryItem[]>([]);
    const [movements, setMovements] = useState<Movement[]>([]);
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [licenses, setLicenses] = useState<License[]>([]);
    const [maintenance, setMaintenance] = useState<MaintenanceLog[]>([]);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [budgets, setBudgets] = useState<PersonalBudget[]>([]);
    const [gatePasses, setGatePasses] = useState<GatePassRecord[]>([]); // New State

    const [modal, setModal] = useState<{ open: boolean; type: string; data?: any }>({ open: false, type: '' });

    const fetchCoreData = useCallback(async () => {
        try {
            setDataLoading(true);
            const [fItems, fMove, fSup, fLic, fMain, fDepts, fBudgets, fGatePasses] = await Promise.all([
                apiService.get<InventoryItem>("items"),
                apiService.get<Movement>("movements"),
                apiService.get<Supplier>("suppliers"),
                apiService.get<License>("licenses"),
                apiService.get<MaintenanceLog>("maintenance_logs"),
                apiService.getDepartments(),
                apiService.getBudgets(),
                apiService.get<GatePassRecord>("gate_passes") // Fetch gate passes
            ]);
            setItems(fItems || []);
            setMovements(fMove || []);
            setSuppliers(fSup || []);
            setLicenses(fLic || []);
            setMaintenance(fMain || []);
            setDepartments(fDepts || []);
            setBudgets(fBudgets || []);
            setGatePasses(fGatePasses || []); // Set GP data
        } catch (err) { console.warn("Refresh failed", err); }
        finally { setDataLoading(false); }
    }, []);

    useEffect(() => {
        fetchCoreData();
    }, [fetchCoreData]);

    const dashboardStats: DashboardStats = useMemo(() => {
        return {
            purchased: items.length,
            assigned: items.filter(i => i.status === ItemStatus.IN_USE || i.status === ItemStatus.ASSIGNED).length,
            backup: items.filter(i => i.status === ItemStatus.AVAILABLE || i.status === ItemStatus.BACKUP).length,
            faulty: items.filter(i => i.status === ItemStatus.FAULTY).length
        };
    }, [items]);

    const handleItemSave = async (newItem: InventoryItem) => {
        try {
            // Find old item to compare location/assignment
            const oldItem = items.find(i => i.id === newItem.id);

            await apiService.genericSave('items', newItem);

            // Record movement if location or assignment changed
            if (oldItem && (oldItem.location !== newItem.location || oldItem.assignedTo !== newItem.assignedTo || oldItem.department !== newItem.department)) {
                const movement: Movement = {
                    id: `MOV - ${Date.now()} `,
                    date: new Date().toISOString(),
                    item: newItem.name,
                    from: oldItem.location === newItem.location ? (oldItem.department === newItem.department ? oldItem.assignedTo : oldItem.department) : oldItem.location,
                    to: oldItem.location === newItem.location ? (oldItem.department === newItem.department ? newItem.assignedTo : newItem.department) : newItem.location,
                    employee: newItem.assignedTo,
                    department: newItem.department,
                    status: oldItem.department !== newItem.department ? 'DEPT_TRANSFER' : 'TRANSFER'
                };
                await apiService.genericSave('movements', movement);
            }

            setModal({ open: false, type: '' });
            fetchCoreData();
        } catch (e: any) { alert(e.message); }
    };

    const handleMaintenanceLog = async (log: MaintenanceLog) => {
        try {
            await apiService.genericSave('maintenance_logs', log);

            // Auto-update item status based on maintenance outcome
            const item = items.find(i => i.id === log.itemId);
            if (item) {
                let newStatus = item.status;
                if (log.status === 'OPEN' || log.status === 'PENDING') newStatus = ItemStatus.FAULTY;
                if (log.status === 'FIXED') newStatus = ItemStatus.AVAILABLE; // Or back to previous? Usually available.
                if (log.status === 'SCRAPPED') newStatus = ItemStatus.SCRAPPED;

                if (newStatus !== item.status) {
                    await apiService.genericSave('items', { ...item, status: newStatus });
                }
            }

            setModal({ open: false, type: '' });
            fetchCoreData();
        } catch (e: any) { alert(e.message); }
    };

    const handleGenericSubmit = async (endpoint: string, data: any) => {
        try {
            await apiService.genericSave(endpoint, data);
            setModal({ open: false, type: '' });
            fetchCoreData();
        } catch (e: any) { alert(e.message); }
    };

    const handleDelete = async (endpoint: string, id: string) => {
        if (window.confirm('Are you sure you want to delete this record?')) {
            try {
                // Assuming apiService has a generic delete. If not, I check api.ts.
                // Looking at api.ts from earlier, I recall deleteItem. I likely need genericDelete or specific cases.
                // Let's assume genericDelete exists or I use specific logic.
                // Wait, api.ts only showed `deleteItem`.
                // I might need to add `deleteGeneric` to api.ts or use specific overrides?
                // Actually, I can check `api.ts` quickly.
                // If genericDelete is missing, I should add it.
                // Or I can use fetch directly.
                // Let's assume genericDelete SHOULD exist.
                // But I haven't seen it. 
                // I will add a method to apiService on the fly or update api.ts first.
                // Better: update api.ts to include genericDelete.
                // But let's first write this placeholder and then I'll fix api.ts.
                await apiService.genericDelete(endpoint, id);
                fetchCoreData();
            } catch (e: any) { alert(e.message); }
        }
    };

    // New Handlers
    const handleSale = async (soldItem: InventoryItem) => {
        try {
            await apiService.genericSave('items', soldItem); // Updates status to SOLD and adds sale details
            setModal({ open: false, type: '' });
            setActiveTab('sales'); // Switch to sales tab
            fetchCoreData();
        } catch (e: any) { alert(e.message); }
    };

    const handleGatePassSave = async (record: GatePassRecord) => {
        try {
            await apiService.genericSave('gate_passes', record);
            setModal({ open: false, type: '' });
            fetchCoreData();
        } catch (e: any) { alert(e.message); }
    };

    const renderModule = () => {
        // Filter out SOLD items for the main table
        const inventoryItems = items.filter(i => i.status !== ItemStatus.SOLD);

        switch (activeTab) {
            case 'dashboard': return <Dashboard stats={dashboardStats} movements={movements} items={items} onFullAudit={() => setActiveTab('movements')} onCheckIn={() => setModal({ open: true, type: 'Assignment' })} themeColor={themeColor} />;
            case 'items': return <InventoryTable items={inventoryItems} onUpdate={fetchCoreData} onEdit={(i) => setModal({ open: true, type: 'Purchase', data: i })} onView={(i) => setModal({ open: true, type: 'Details', data: i })} onAddAsset={() => setModal({ open: true, type: 'AssetEntry' })} onAssign={(i) => setModal({ open: true, type: 'Assignment', data: i })} onDispose={(i) => setModal({ open: true, type: 'Dispose', data: i })} themeColor={themeColor} />;
            case 'departments': return <DepartmentModule departments={departments} items={items} onUpdate={fetchCoreData} onAdd={() => setModal({ open: true, type: 'Department' })} onEdit={(d) => setModal({ open: true, type: 'Department', data: d })} onDelete={(id) => handleDelete('departments', id)} />;
            case 'purchases': return <PurchaseModule items={items} onUpdate={fetchCoreData} onAdd={handleItemSave} budgets={budgets} departments={departments} suppliers={suppliers} />;
            case 'movements': return <GenericListView title="Transaction Ledger" icon="fa-exchange-alt" items={movements} columns={['date', 'item', 'from', 'to', 'employee', 'status']} />;
            case 'maintenance': return <MaintenanceList logs={maintenance} items={items} onUpdate={fetchCoreData} onAdd={() => setModal({ open: true, type: 'Maintenance' })} onEdit={(l) => setModal({ open: true, type: 'Maintenance', data: l })} onDelete={(id) => handleDelete('maintenance_logs', id)} />;
            case 'suppliers': return <SupplierList suppliers={suppliers} onAdd={() => setModal({ open: true, type: 'Supplier' })} />;
            case 'licenses': return <LicenseList licenses={licenses} suppliers={suppliers} onAdd={() => setModal({ open: true, type: 'License' })} onUpdate={fetchCoreData} />;
            case 'budgets': return <BudgetModule items={items} departments={departments} onUpdate={fetchCoreData} />;
            case 'sales': return <SalesList items={items} />; // New View
            case 'gate_pass': return <GatePassList records={gatePasses} onAdd={() => setModal({ open: true, type: 'GatePass' })} onEdit={(r) => setModal({ open: true, type: 'GatePass', data: r })} onDelete={(id) => handleDelete('gate_passes', id)} />; // New View
            default: return <div className="p-20 text-center text-slate-400">Inventory Module Loading...</div>;
        }
    };

    return (
        <div className={`flex min - h - screen bg - slate - 50 theme - ${themeColor} `}>
            <Sidebar
                userRole={UserRole.ADMIN} // Hardcoded or passed from props if roles vary
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                onLogout={() => { window.location.reload(); }}
                permissions={[]}
                appName={appName}
                themeColor={themeColor}
            />
            <main className="flex-1 lg:ml-64 p-6 lg:p-12 max-w-[1600px] mx-auto w-full">
                {dataLoading && <div className="fixed top-0 left-0 w-full h-1 bg-indigo-600 animate-pulse z-50"></div>}
                <header className="mb-10 flex flex-col md:flex-row md:items-end justify-between gap-6 animate-fadeIn">
                    <div className="space-y-1">
                        <div className="flex items-center gap-3">
                            <div className="w-2 h-8 bg-indigo-600 rounded-full shadow-sm"></div>
                            <h1 className="text-3xl font-black text-slate-800 poppins tracking-tight">
                                {activeTab.charAt(0).toUpperCase() + activeTab.slice(1).replace('-', ' ')}
                            </h1>
                        </div>
                        <p className="text-xs text-slate-400 font-bold uppercase tracking-widest pl-5">Enterprise Asset Management</p>
                    </div>
                    <div className="flex items-center gap-4 bg-white px-6 py-4 rounded-[2rem] border border-slate-100 shadow-sm">
                        <div className="w-12 h-12 bg-slate-50 text-slate-400 rounded-2xl flex items-center justify-center text-xl border border-slate-100"><i className="fas fa-user-circle"></i></div>
                        <div className="hidden sm:block">
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Signed In</p>
                            <p className="text-sm font-bold text-slate-800">{user.full_name}</p>
                        </div>
                    </div>
                </header>
                <div className="relative">{renderModule()}</div>
            </main>

            {modal.open && (
                <Modal title={modal.type === 'Details' ? 'Asset Profile' : (modal.type === 'AssetEntry' ? 'Add New Asset' : (modal.type === 'Dispose' ? 'Sell / Dispose Asset' : `Operation: ${modal.type} `))} onClose={() => setModal({ open: false, type: '' })}>
                    {modal.type === 'Details' && <ItemDetails item={modal.data} />}
                    {modal.type === 'Purchase' && <PurchaseForm onSubmit={handleItemSave} suppliers={suppliers} locations={[]} departments={departments} budgets={budgets} initialData={modal.data} />}
                    {modal.type === 'Assignment' && <AssignmentForm items={items} onSubmit={handleItemSave} />}
                    {modal.type === 'Maintenance' && <MaintenanceForm items={items} onSubmit={handleMaintenanceLog} initialData={modal.data} />}
                    {modal.type === 'Department' && <DepartmentForm onSubmit={(d) => handleGenericSubmit('departments', d)} initialData={modal.data} />}
                    {modal.type === 'Supplier' && <SupplierForm onSubmit={(s) => handleGenericSubmit('suppliers', s)} initialData={modal.data} />}
                    {modal.type === 'License' && <LicenseForm suppliers={suppliers} onSubmit={(l) => handleGenericSubmit('licenses', l)} />}

                    {/* New Modals */}
                    {modal.type === 'Dispose' && <SaleForm item={modal.data} onSubmit={handleSale} />}
                    {modal.type === 'GatePass' && <GatePassForm items={items.filter(i => i.status !== ItemStatus.SOLD && i.status !== ItemStatus.SCRAPPED)} onSubmit={handleGatePassSave} initialData={modal.data} />}

                    {/* New Asset Entry Flow */}
                    {modal.type === 'AssetEntry' && (
                        <AssetEntrySelection
                            onReceivePurchase={() => {
                                setModal({ open: false, type: '' });
                                setActiveTab('purchases');
                            }}
                            onDirectEntry={() => setModal({ open: true, type: 'DirectAdd' })}
                            onCancel={() => setModal({ open: false, type: '' })}
                        />
                    )}
                    {modal.type === 'DirectAdd' && (
                        <DirectAssetForm
                            onSubmit={handleItemSave}
                            locations={[]}
                            departments={departments}
                        />
                    )}
                </Modal>
            )}
        </div>
    );
};

export default InventoryModule;

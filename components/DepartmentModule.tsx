
import React, { useState, useMemo } from 'react';
import { Department, InventoryItem, User } from '../types.ts';
import BudgetBreakdown from './BudgetBreakdown.tsx';

interface DepartmentModuleProps {
    departments: Department[];
    items: InventoryItem[];
    allUsers?: User[];
    currencySymbol?: string;
    onUpdate: () => void;
    onEdit?: (dept: Department) => void;
    onDelete?: (id: string) => void;
    onAdd?: () => void;
}


const DepartmentModule: React.FC<DepartmentModuleProps> = ({ departments, items, allUsers = [], currencySymbol = 'Rs.', onUpdate, onEdit, onDelete, onAdd }) => {
    const [selectedDept, setSelectedDept] = useState<Department | null>(null);

    // Map assignee names → department for fallback when the item row lacks one.
    const userDeptByName = useMemo(() => {
        const m = new Map<string, string>();
        allUsers.forEach(u => { if (u.full_name && u.department) m.set(u.full_name, u.department); });
        return m;
    }, [allUsers]);

    const itemDepartment = (i: InventoryItem) => {
        if (i.department && i.department !== '-') return i.department;
        if (i.assignedTo && i.assignedTo !== '-') return userDeptByName.get(i.assignedTo) || '';
        return '';
    };

    const handleDeptClick = (dept: Department) => setSelectedDept(dept);

    if (selectedDept) {
        return (
            <div className="space-y-6 animate-fadeIn">
                <button
                    onClick={() => setSelectedDept(null)}
                    className="flex items-center gap-2 text-slate-500 hover:text-slate-800 transition font-bold text-sm mb-4"
                >
                    <i className="fas fa-arrow-left"></i> Back to Department Registry
                </button>
                <BudgetBreakdown department={selectedDept} items={items.filter(i => itemDepartment(i) === selectedDept.name)} currencySymbol={currencySymbol} />
            </div>
        );
    }

    const enrichedDepts = departments.map(d => {
        const deptItems = items.filter(i => itemDepartment(i) === d.name);
        const assetCount = deptItems.length;
        const totalValue = deptItems.reduce((acc, i) => acc + (Number(i.cost) || 0), 0);
        const budget = Number(d.budget_allocated) || 0;
        const utilization = budget > 0 ? (totalValue / budget) * 100 : 0;
        return {
            ...d,
            assetCount,
            totalValue,
            budget,
            utilization: Math.min(utilization, 100),
            isOverBudget: totalValue > budget && budget > 0
        };
    });

    return (
        <div className="space-y-6 animate-fadeIn">
            <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-6">
                    <div className="w-16 h-16 bg-blue-50 rounded-2xl flex items-center justify-center text-blue-600 text-3xl border border-blue-100">
                        <i className="fas fa-building"></i>
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-slate-800 poppins">Departmental Structure</h3>
                        <p className="text-slate-500 font-medium">Manage organizational units and their allocated assets</p>
                    </div>
                </div>
                {onAdd && (
                    <button
                        onClick={onAdd}
                        className="px-8 py-4 bg-blue-600 text-white rounded-2xl font-bold hover:bg-blue-700 shadow-lg shadow-blue-100 transition flex items-center gap-2"
                    >
                        <i className="fas fa-plus-circle"></i>
                        Register Department
                    </button>
                )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {enrichedDepts.map(dept => (
                    <div
                        key={dept.id}
                        onClick={() => handleDeptClick(dept)}
                        className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm hover:shadow-md transition cursor-pointer group"
                    >
                        <div className="flex justify-between items-start mb-4">
                            <div className="w-12 h-12 bg-slate-50 rounded-2xl flex items-center justify-center text-slate-400 group-hover:bg-blue-600 group-hover:text-white transition">
                                <i className="fas fa-users"></i>
                            </div>
                            <div className="text-right">
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Assets</p>
                                <p className="text-xl font-bold text-slate-800 group-hover:text-blue-600 transition">{dept.assetCount}</p>
                            </div>
                        </div>
                        <h4 className="text-lg font-bold text-slate-800 mb-1">{dept.name}</h4>
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">
                            <i className="fas fa-user-circle"></i> {dept.head || 'No Head Assigned'}
                        </div>


                        <div className="pt-4 border-t border-slate-50 flex justify-between items-center">
                            <span className="text-xs font-bold text-slate-400">Total Asset Value</span>
                            <div className="flex items-center gap-2">
                                <span className="text-sm font-bold text-slate-800 mr-2">{currencySymbol} {Number(dept.totalValue || 0).toLocaleString()}</span>
                                <button
                                    onClick={(e) => { e.stopPropagation(); onEdit && onEdit(dept); }}
                                    className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-100 transition flex items-center justify-center"
                                >
                                    <i className="fas fa-edit text-xs"></i>
                                </button>
                                <button
                                    onClick={(e) => { e.stopPropagation(); onDelete && onDelete(dept.id); }}
                                    className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 transition flex items-center justify-center"
                                >
                                    <i className="fas fa-trash text-xs"></i>
                                </button>
                            </div>
                        </div>
                    </div>
                ))}
                {enrichedDepts.length === 0 && (
                    <div className="col-span-full text-center py-20 text-slate-400 italic bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                        <i className="fas fa-building text-4xl mb-4 text-slate-300 block"></i>
                        No departments found. Click "Onboard Department" to start.
                    </div>
                )}
            </div>
        </div >
    );
};

export default DepartmentModule;

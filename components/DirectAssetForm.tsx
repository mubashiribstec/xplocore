
import React, { useEffect, useState } from 'react';
import { ItemStatus, InventoryItem, LocationRecord, Department } from '../types.ts';
import { apiService } from '../api.ts';

const FALLBACK_CATEGORIES = ['Computers', 'Networking', 'Peripherals', 'Accessories'];

interface DirectAssetFormProps {
    onSubmit: (item: InventoryItem) => void;
    locations: LocationRecord[];
    departments: Department[];
}

const DirectAssetForm: React.FC<DirectAssetFormProps> = ({ onSubmit, locations, departments }) => {
    const [categories, setCategories] = useState<string[]>(FALLBACK_CATEGORIES);
    useEffect(() => {
        apiService.getLookups('ASSET_CATEGORY')
            .then(rows => {
                const vals = (rows || []).map(r => r.value).filter(Boolean);
                if (vals.length) setCategories(vals);
            })
            .catch(() => {});
    }, []);

    const [formData, setFormData] = useState({
        name: '',
        model: '', // New
        category: 'Computers',
        serial: '',
        location: 'IT Store',
        assignedTo: '-',
        department: departments.length > 0 ? departments[0].name : '-',
        cpu: '', // New
        ram: '', // New
        storage: '' // New
    });

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.name || !formData.serial) return;

        // Direct Entry ID pattern
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        const assetId = `IBS-AST-${randomNum}`;

        const finalItem: InventoryItem = {
            id: assetId,
            name: formData.name,
            model: formData.model,
            category: formData.category,
            serial: formData.serial,
            status: ItemStatus.PURCHASED, // Default to PURCHASED
            location: formData.location,
            assignedTo: formData.assignedTo,
            department: formData.department,
            purchaseDate: new Date().toISOString().split('T')[0], // Today
            warranty: new Date().toISOString().split('T')[0], // Placeholder
            cost: 0, // No cost for direct entry
            cpu: formData.cpu,
            ram: formData.ram,
            storage: formData.storage
        };

        onSubmit(finalItem);
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex items-start gap-3">
                <i className="fas fa-bolt text-slate-400 mt-1"></i>
                <div>
                    <p className="text-sm font-bold text-slate-700">Quick Add Mode</p>
                    <p className="text-xs text-slate-500">Adding asset directly to inventory without budget tracking.</p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Asset Name</label>
                    <input
                        type="text"
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
                        required
                        value={formData.name}
                        onChange={e => setFormData({ ...formData, name: e.target.value })}
                        placeholder="e.g. HP ProBook 450"
                    />
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Model / Specs</label>
                    <input
                        type="text"
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
                        value={formData.model}
                        onChange={e => setFormData({ ...formData, model: e.target.value })}
                        placeholder="e.g. 450 G10"
                    />
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Category</label>
                    <select
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
                        value={formData.category}
                        onChange={e => setFormData({ ...formData, category: e.target.value })}
                    >
                        {categories.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Serial Number</label>
                    <input
                        type="text"
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
                        required
                        value={formData.serial}
                        onChange={e => setFormData({ ...formData, serial: e.target.value })}
                        placeholder="SN-XXXXX"
                    />
                </div>

                {/* Technical Specs */}
                <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-2">
                        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">CPU</label>
                        <input
                            type="text"
                            className="w-full px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm"
                            value={formData.cpu}
                            onChange={e => setFormData({ ...formData, cpu: e.target.value })}
                            placeholder="e.g. i5"
                        />
                    </div>
                    <div className="space-y-2">
                        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">RAM</label>
                        <input
                            type="text"
                            className="w-full px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm"
                            value={formData.ram}
                            onChange={e => setFormData({ ...formData, ram: e.target.value })}
                            placeholder="e.g. 8GB"
                        />
                    </div>
                    <div className="space-y-2">
                        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Disk</label>
                        <input
                            type="text"
                            className="w-full px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm"
                            value={formData.storage}
                            onChange={e => setFormData({ ...formData, storage: e.target.value })}
                            placeholder="e.g. 256GB"
                        />
                    </div>
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Initial Location</label>
                    <input
                        type="text"
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
                        value={formData.location}
                        onChange={e => setFormData({ ...formData, location: e.target.value })}
                    />
                </div>

                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Department Owner</label>
                    <select
                        className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none transition"
                        value={formData.department}
                        onChange={e => setFormData({ ...formData, department: e.target.value })}
                    >
                        <option value="-">Unassigned</option>
                        {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
                    </select>
                </div>
            </div>

            <button
                type="submit"
                className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl font-bold transition shadow-lg shadow-indigo-100 flex items-center justify-center gap-2"
            >
                <i className="fas fa-plus"></i>
                <span>Add to Inventory</span>
            </button>
        </form>
    );
};

export default DirectAssetForm;

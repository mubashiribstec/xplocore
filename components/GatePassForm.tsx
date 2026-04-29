
import React, { useState } from 'react';
import { InventoryItem, GatePassRecord, GatePassType } from '../types';

interface GatePassFormProps {
    items: InventoryItem[];
    onSubmit: (data: GatePassRecord) => void;
    initialData?: GatePassRecord;
}

const GatePassForm: React.FC<GatePassFormProps> = ({ items, onSubmit, initialData }) => {
    const [formData, setFormData] = useState<Partial<GatePassRecord>>({
        type: initialData?.type || 'OUT',
        itemId: initialData?.itemId || '',
        personName: initialData?.personName || '',
        reason: initialData?.reason || '',
        contact: initialData?.contact || '',
        date: initialData?.date || new Date().toISOString().split('T')[0],
        time: initialData?.time || new Date().toTimeString().slice(0, 5),
        status: initialData?.status || 'OPEN'
    });

    const selectedItem = items.find(i => i.id === formData.itemId);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const fullData: GatePassRecord = {
            id: initialData?.id || `GP-${Date.now()}`,
            itemId: formData.itemId || '',
            itemName: selectedItem?.name || 'Unknown Item',
            type: formData.type as GatePassType,
            personName: formData.personName || '',
            contact: formData.contact || '',
            reason: formData.reason || '',
            date: formData.date || '',
            time: formData.time || '',
            status: (formData.status as 'OPEN' | 'CLOSED') || 'OPEN'
        };
        onSubmit(fullData);
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Pass Type</label>
                    <div className="flex bg-slate-100 p-1 rounded-xl">
                        <button
                            type="button"
                            onClick={() => setFormData({ ...formData, type: 'OUT' })}
                            className={`flex-1 py-3 rounded-lg text-sm font-bold transition ${formData.type === 'OUT' ? 'bg-white shadow-md text-slate-800' : 'text-slate-400 hover:text-slate-600'}`}
                        >
                            Generic Gate Pass (OUT)
                        </button>
                        <button
                            type="button"
                            onClick={() => setFormData({ ...formData, type: 'IN' })}
                            className={`flex-1 py-3 rounded-lg text-sm font-bold transition ${formData.type === 'IN' ? 'bg-white shadow-md text-slate-800' : 'text-slate-400 hover:text-slate-600'}`}
                        >
                            Return/Inward (IN)
                        </button>
                    </div>
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Date & Time</label>
                    <div className="flex gap-2">
                        <input
                            type="date"
                            required
                            className="flex-1 px-4 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-indigo-500 font-bold"
                            value={formData.date}
                            onChange={e => setFormData({ ...formData, date: e.target.value })}
                        />
                        <input
                            type="time"
                            required
                            className="w-32 px-4 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-indigo-500 font-bold"
                            value={formData.time}
                            onChange={e => setFormData({ ...formData, time: e.target.value })}
                        />
                    </div>
                </div>
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Select Asset</label>
                <select
                    required
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-indigo-500 font-bold"
                    value={formData.itemId}
                    onChange={e => setFormData({ ...formData, itemId: e.target.value })}
                >
                    <option value="">-- Choose Item --</option>
                    {items.map(i => (
                        <option key={i.id} value={i.id}>{i.name} (SN: {i.serial})</option>
                    ))}
                </select>
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Person / Carrier Name</label>
                <input
                    required
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-indigo-500 font-bold"
                    value={formData.personName}
                    onChange={e => setFormData({ ...formData, personName: e.target.value })}
                    placeholder="Who is taking/bringing the item?"
                />
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Contact Details</label>
                <input
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-indigo-500 font-bold"
                    value={formData.contact || ''}
                    onChange={e => setFormData({ ...formData, contact: e.target.value })}
                    placeholder="Phone or ID number"
                />
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Reason / Purpose</label>
                <textarea
                    required
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-indigo-500 font-bold min-h-[80px]"
                    value={formData.reason}
                    onChange={e => setFormData({ ...formData, reason: e.target.value })}
                    placeholder="e.g. Repair, Field Use, Demo..."
                />
            </div>

            <button type="submit" className="w-full py-5 bg-indigo-600 text-white rounded-[2rem] font-bold shadow-xl shadow-indigo-100 hover:bg-indigo-700 transition flex items-center justify-center gap-2 text-lg">
                <i className="fas fa-ticket-alt"></i>
                Generate Gate Pass
            </button>
        </form>
    );
};

export default GatePassForm;

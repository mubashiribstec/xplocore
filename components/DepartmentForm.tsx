
import React, { useState } from 'react';
import { Department } from '../types';

interface DepartmentFormProps {
    initialData?: Department;
    onSubmit: (data: Department) => void;
}

const DepartmentForm: React.FC<DepartmentFormProps> = ({ initialData, onSubmit }) => {
    const [formData, setFormData] = useState<Partial<Department>>({
        name: initialData?.name || '',
        head: initialData?.head || '',
        location: initialData?.location || '',
        budget_allocated: initialData?.budget_allocated || 0
    });

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSubmit({
            ...formData,
            id: initialData?.id || `DEPT-${Date.now()}`
        } as Department);
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Department Name</label>
                <input
                    required
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500 font-bold text-lg"
                    value={formData.name}
                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                    placeholder="Marketing, Engineering, etc."
                />
            </div>

            <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Department Head</label>
                    <input
                        className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                        value={formData.head}
                        onChange={e => setFormData({ ...formData, head: e.target.value })}
                        placeholder="Manager Name"
                    />
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Location / Floor</label>
                    <input
                        className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                        value={formData.location}
                        onChange={e => setFormData({ ...formData, location: e.target.value })}
                        placeholder="Building A, Floor 2"
                    />
                </div>
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Allocated Budget (PKR)</label>
                <input
                    type="number"
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-blue-500 font-bold"
                    value={formData.budget_allocated}
                    onChange={e => setFormData({ ...formData, budget_allocated: Number(e.target.value) })}
                    placeholder="0.00"
                />
            </div>

            <button type="submit" className="w-full py-5 bg-blue-600 text-white rounded-[2rem] font-bold shadow-xl shadow-blue-100 hover:bg-blue-700 transition flex items-center justify-center gap-2 text-lg">
                <i className="fas fa-check-circle"></i>
                {initialData ? 'Update Department' : 'Create Department'}
            </button>
        </form>
    );
};

export default DepartmentForm;

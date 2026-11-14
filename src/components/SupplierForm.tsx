
import React, { useState } from 'react';
import { Supplier } from '../types';

interface SupplierFormProps {
    initialData?: Supplier;
    onSubmit: (data: Supplier) => void;
}

const SupplierForm: React.FC<SupplierFormProps> = ({ initialData, onSubmit }) => {
    const [formData, setFormData] = useState<Partial<Supplier>>({
        name: initialData?.name || '',
        contact_person: initialData?.contact_person || '',
        email: initialData?.email || '',
        phone: initialData?.phone || '',
        address: initialData?.address || '',
        rating: initialData?.rating || 5
    });

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSubmit({
            ...formData,
            id: initialData?.id || Math.floor(Math.random() * 100000)
        } as Supplier);
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Supplier Name</label>
                <input
                    required
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-primary-500 font-bold text-lg"
                    value={formData.name}
                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                    placeholder="Acme Corp"
                />
            </div>

            <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Contact Person</label>
                    <input
                        className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-primary-500 font-bold"
                        value={formData.contact_person}
                        onChange={e => setFormData({ ...formData, contact_person: e.target.value })}
                        placeholder="John Doe"
                    />
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Email</label>
                    <input
                        type="email"
                        className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-primary-500 font-bold"
                        value={formData.email}
                        onChange={e => setFormData({ ...formData, email: e.target.value })}
                        placeholder="john@acmecorp.com"
                    />
                </div>
            </div>

            <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-widest ml-1">Initial Rating (1-5)</label>
                <input
                    type="number"
                    min="1"
                    max="5"
                    className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-primary-500 font-bold"
                    value={formData.rating}
                    onChange={e => setFormData({ ...formData, rating: Number(e.target.value) })}
                />
            </div>

            <button type="submit" className="w-full py-5 bg-primary-600 text-white rounded-[2rem] font-bold shadow-xl shadow-primary-100 hover:bg-primary-700 transition flex items-center justify-center gap-2 text-lg">
                <i className="fas fa-check-circle"></i>
                {initialData ? 'Update Supplier' : 'Onboard Supplier'}
            </button>
        </form>
    );
};

export default SupplierForm;

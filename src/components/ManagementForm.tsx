
import React, { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { apiService } from '../api.ts';
import { User, UserRole } from '../types.ts';
import { ymdLocal } from '../lib/dates.ts';

interface ManagementFormProps {
  type: 'Category' | 'Employee' | 'Department';
  onSubmit: (data: any) => void;
  initialData?: any;
}

const ManagementForm: React.FC<ManagementFormProps> = ({ type, onSubmit, initialData }) => {
  const [availableManagers, setAvailableManagers] = useState<User[]>([]);
  const [formData, setFormData] = useState(initialData || {
    name: '',
    email: '',
    department: '',
    role: '',
    joining_date: ymdLocal(),
    is_active: true,
    manager: '', 
    head: '',
    icon: 'fa-box',
    base_salary: 30000,
    probation_months: 3
  });

  useEffect(() => {
    if (type === 'Department') {
      apiService.getUsers().then(users => {
        const mgrs = (users || []).filter(u => 
          u.role === UserRole.MANAGER || 
          u.role === UserRole.ADMIN || 
          u.role === UserRole.HR || 
          u.role === UserRole.TEAM_LEAD
        );
        setAvailableManagers(mgrs);
      });
    }
  }, [type]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    // Generate unique ID based on type if not present
    const id = formData.id || `${type.substring(0, 3).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
    
    // Preparation of submission data based on strict DB schema requirements
    if (type === 'Department') {
      // VALIDATION: Name is mandatory in DB (NOT NULL)
      if (!formData.name || String(formData.name).trim() === '') {
        toast.error('Department name is required.');
        return;
      }

      const cleanDept = {
        id: String(id),
        name: String(formData.name).trim(),
        manager: String(formData.manager || formData.head || '-').trim(),
        head: String(formData.head || formData.manager || '-').trim()
      };
      
      console.log("Submitting Clean Department Object:", cleanDept);
      onSubmit(cleanDept);
    } else if (type === 'Employee') {
      const submissionData = {
        id: String(id),
        name: String(formData.name || '').trim(),
        email: String(formData.email || '').trim(),
        department: String(formData.department || '').trim(),
        role: String(formData.role || '').trim(),
        joining_date: formData.joining_date,
        is_active: formData.is_active ? 1 : 0,
        base_salary: parseFloat(formData.base_salary) || 30000,
        probation_months: parseInt(formData.probation_months) || 3
      };
      onSubmit(submissionData);
    } else if (type === 'Category') {
      const submissionData = {
        id: String(id),
        name: String(formData.name || '').trim(),
        icon: String(formData.icon || 'fa-tag').trim()
      };
      onSubmit(submissionData);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type: inputType } = e.target;
    const val = inputType === 'checkbox' ? (e.target as HTMLInputElement).checked : value;
    setFormData({ ...formData, [name]: val });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="grid grid-cols-1 gap-6">
        {type === 'Category' && (
          <>
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Category Name</label>
              <input name="name" type="text" required className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500" value={formData.name} onChange={handleChange} placeholder="e.g. Laptops" />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Icon Class</label>
              <input name="icon" type="text" className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500" value={formData.icon} onChange={handleChange} placeholder="fa-laptop" />
            </div>
          </>
        )}

        {type === 'Employee' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Full Name</label>
                <input name="name" type="text" required className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500 font-bold" value={formData.name} onChange={handleChange} />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Email</label>
                <input name="email" type="email" required className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500" value={formData.email} onChange={handleChange} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Department</label>
                <input name="department" type="text" required className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500" value={formData.department} onChange={handleChange} />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Role</label>
                <input name="role" type="text" required className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-primary-500" value={formData.role} onChange={handleChange} />
              </div>
            </div>
          </div>
        )}

        {type === 'Department' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Department Name <span className="text-rose-500">*</span></label>
              <input 
                name="name" 
                type="text" 
                required 
                className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-primary-500 font-bold text-lg" 
                value={formData.name} 
                onChange={handleChange} 
                placeholder="e.g. Information Technology" 
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Department Lead / Manager</label>
              <select 
                name="manager" 
                required
                className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-primary-500 font-bold text-lg" 
                value={formData.manager} 
                onChange={handleChange}
              >
                <option value="">Select Department Manager...</option>
                {availableManagers.map(m => (
                  <option key={m.id} value={m.full_name}>{m.full_name} ({m.role})</option>
                ))}
                {!initialData && <option value="EXECUTIVE">Executive Management</option>}
              </select>
            </div>
             <div className="space-y-2">
              <label className="text-xs font-bold text-slate-500 uppercase tracking-wider ml-1">Secondary Contact (Optional)</label>
              <input 
                name="head" 
                type="text" 
                className="w-full px-4 py-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none focus:ring-2 focus:ring-primary-500 font-medium" 
                value={formData.head} 
                onChange={handleChange} 
                placeholder="e.g. Supervisor Name" 
              />
            </div>
          </div>
        )}
      </div>

      <div className="pt-6 border-t border-slate-50">
        <button type="submit" className="w-full py-4 bg-primary-600 hover:bg-primary-700 text-white rounded-2xl font-bold transition shadow-lg shadow-primary-100 flex items-center justify-center gap-2">
          <i className="fas fa-save"></i>
          <span>Save {type} Information</span>
        </button>
      </div>
    </form>
  );
};

export default ManagementForm;

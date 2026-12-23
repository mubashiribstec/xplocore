

import React, { useState, useEffect } from 'react';
import { confirmDialog } from './Confirm.tsx';
import toast from 'react-hot-toast';
import { Role, PERMISSION_GROUPS, DATA_SCOPES, DataScope } from '../types.ts';
import { apiService } from '../api.ts';
import { getSession } from '../lib/permissions.ts';
import Modal from './Modal.tsx';
import { Button, ColorPicker, Field, inputCls } from './ui.tsx';

// The administrator role always has full access and cannot be removed.
const PROTECTED_ROLES = ['ADMIN'];


const PERMISSION_NAME: Record<string, string> = Object.fromEntries(Object.values(PERMISSION_GROUPS).flat().map(p => [p.key, p.label]));

const RoleManagement: React.FC = () => {
  const [roles, setRoles] = useState<Role[]>([]);
  const [, setLoading] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const allGroups: Record<string, Array<{ key: string; label: string; desc: string }>> = PERMISSION_GROUPS;
  const [formData, setFormData] = useState({
    id: '',
    label: '',
    description: '',
    permissions: [] as string[],
    color: 'indigo',
    scope: 'SELF' as DataScope,
    delegable: false
  });
  const close = () => { setEditingRole(null); setIsCreating(false); };
  const isAdminRole = editingRole?.id === 'ADMIN';
  const currentIsAdmin = getSession()?.user.role === 'ADMIN';

  const fetchRoles = async () => {
    setLoading(true);
    try {
      const data = await apiService.getRoles();
      setRoles(data || []);
    } catch (err: any) {
      toast.error(err.message || 'Could not load roles');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRoles();
  }, []);

  const handleEdit = (role: Role) => {
    setEditingRole(role);
    setIsCreating(false);
    setFormData({
      id: role.id,
      label: role.label,
      description: role.description,
      permissions: role.permissions ? role.permissions.split(',').map(p => p.trim()).filter(Boolean) : [],
      color: role.color || 'indigo',
      scope: role.scope || 'SELF',
      delegable: !!role.delegable
    });
  };

  const handleCreate = () => {
    setEditingRole(null);
    setIsCreating(true);
    setFormData({
      id: '',
      label: '',
      description: '',
      permissions: [],
      color: 'indigo',
      scope: 'SELF',
      delegable: false
    });
  };

  const togglePermission = (permKey: string) => {
    setFormData(prev => {
      const isSelected = prev.permissions.includes(permKey);
      return {
        ...prev,
        permissions: isSelected 
          ? prev.permissions.filter(p => p !== permKey) 
          : [...prev.permissions, permKey]
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const newId = isCreating
      ? formData.label.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')
      : formData.id;
    if (!newId) {
      toast.error('Role label is required.');
      return;
    }
    if (isCreating && roles.some(r => r.id === newId)) {
      toast.error(`A role with id "${newId}" already exists.`);
      return;
    }
    try {
      await apiService.genericSave('roles', {
        ...formData,
        id: newId,
        permissions: formData.permissions.map(p => p.trim()).filter(Boolean).join(',')
      }, { isNew: isCreating });
      toast.success(isCreating ? 'Role created' : 'Role updated');
      // Tell the app to refetch the active user's role so sidebar/permissions
      // refresh without requiring a logout.
      window.dispatchEvent(new CustomEvent('xplocore:roles-changed', { detail: { roleId: newId } }));
      setEditingRole(null);
      setIsCreating(false);
      fetchRoles();
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    }
  };

  const handleDelete = async (id: string) => {
    if (PROTECTED_ROLES.includes(id)) {
      toast.error('System-protected roles cannot be deleted.');
      return;
    }
    if (!await confirmDialog({ title: `Delete the role ${id}?`, body: 'Only possible when no account uses it.', tone: 'danger', confirmLabel: 'Delete' })) return;
    try {
      await apiService.genericDelete('roles', id);
      toast.success('Role deleted');
      window.dispatchEvent(new CustomEvent('xplocore:roles-changed', { detail: { roleId: id } }));
      fetchRoles();
    } catch (err: any) {
      toast.error(err.message || 'Delete failed');
    }
  };

  return (
    <div className="space-y-8 animate-fadeIn">
      {/* Page Header */}
      <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-6 text-center md:text-left">
          <div className="w-11 h-11 bg-primary-50 rounded-2xl flex items-center justify-center text-primary-600 text-lg border border-primary-100">
            <i className="fas fa-user-tag"></i>
          </div>
          <div>
            <p className="text-slate-600 text-sm">What each group of people may see and do</p>
          </div>
        </div>
        <button type="button" 
          onClick={handleCreate}
          className="px-4 py-2.5 bg-primary-600 text-white rounded-xl font-bold text-sm hover:bg-primary-700 transition flex items-center gap-2"
        >
          <i className="fas fa-plus"></i> New role
        </button>
      </div>

      {/* Role Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {roles.map((role) => (
          <div key={role.id} className="bg-white rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-all flex flex-col h-full overflow-hidden group">
            {/* Header / Banner */}
            <div className={`h-2 w-full bg-${role.color || 'slate'}-500`}></div>
            
            <div className="p-6 flex flex-col flex-1">
              <div className="flex items-center justify-between mb-4">
                <div className="flex flex-col">
                  <span className={`text-xs font-bold text-${role.color || 'slate'}-700 mb-1`}>
                    {role.id}
                  </span>
                  <h4 className="text-lg font-bold text-slate-800">{role.label}</h4>
                </div>
                <div className={`w-10 h-10 rounded-xl bg-${role.color || 'slate'}-50 flex items-center justify-center text-${role.color || 'slate'}-600 border border-${role.color || 'slate'}-100`}>
                  <i className="fas fa-shield-alt"></i>
                </div>
              </div>
              
              <p className="text-xs text-slate-500 leading-relaxed mb-6 flex-1 italic">
                {role.description || 'No description.'}
                <span className="block mt-2 not-italic text-xs font-bold text-slate-500">Data scope: {DATA_SCOPES.find(sc => sc.value === (role.id === 'ADMIN' ? 'ALL' : role.scope || 'SELF'))?.label}</span>
              </p>
              
              <div className="space-y-4 pt-4 border-t border-slate-50">
                 <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-slate-500">Can do</p>
                    <span className="text-xs font-bold text-slate-500 px-2 py-0.5 bg-slate-50 rounded-lg border border-slate-100">
                      {role.id === 'ADMIN' ? 'All' : (role.permissions ? role.permissions.split(',').filter(Boolean).length : 0)} permissions
                    </span>
                 </div>
                 <div className="flex flex-wrap gap-1.5">
                   {role.id === 'ADMIN' ? <span className="text-sm text-slate-600">Everything</span> : role.permissions ? role.permissions.split(',').filter(Boolean).map(p => (
                     <span key={p} className="px-2 py-1 bg-slate-50 text-slate-500 rounded-lg text-xs font-bold border border-slate-100 whitespace-nowrap">
                       {PERMISSION_NAME[p.trim()] || p.trim()}
                     </span>
                   )) : <span className="text-xs text-slate-500 italic">No specific permissions</span>}
                 </div>
              </div>

              <div className="grid grid-cols-2 gap-3 mt-6">
                <button type="button" 
                  onClick={() => handleEdit(role)}
                  className="py-3 bg-primary-50 text-primary-600 rounded-xl text-xs font-bold hover:bg-primary-100 transition flex items-center justify-center gap-2"
                >
                  <i className="fas fa-sliders-h"></i> Configure
                </button>
                <button type="button"
                  disabled={PROTECTED_ROLES.includes(role.id)}
                  onClick={() => handleDelete(role.id)}
                  className="py-3 bg-slate-50 text-slate-500 rounded-xl text-xs font-bold hover:bg-rose-50 hover:text-rose-700 transition flex items-center justify-center gap-2 disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <i className="fas fa-trash-alt"></i> Delete
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {(editingRole || isCreating) && (
        <Modal size="lg" title={isCreating ? 'New role' : `Role: ${formData.label}`} onClose={close}>
          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <Field label="Name"><input required maxLength={50} className={inputCls} value={formData.label} onChange={e => setFormData({ ...formData, label: e.target.value })} placeholder="e.g. Store keeper" /></Field>
              <Field label="Whose records" hint={DATA_SCOPES.find(x => x.value === formData.scope)?.desc}>
                <select className={inputCls} disabled={isAdminRole} value={isAdminRole ? 'ALL' : formData.scope} onChange={e => setFormData({ ...formData, scope: e.target.value as DataScope })}>{DATA_SCOPES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select>
              </Field>
              <Field label="Description" className="sm:col-span-2"><input maxLength={255} className={inputCls} value={formData.description || ''} onChange={e => setFormData({ ...formData, description: e.target.value })} /></Field>
            </div>
            {isAdminRole ? <p className="text-sm text-slate-600">Administrators can always do everything.</p> : Object.entries(allGroups).map(([group, perms]) => {
              const keys = perms.map(p => p.key), all = keys.every(k => formData.permissions.includes(k));
              return (
                <fieldset key={group} className="border-t border-slate-200 pt-4">
                  <div className="flex items-center justify-between mb-3">
                    <legend className="font-bold text-slate-800 float-left">{group === 'Inventory Control' ? 'Assets' : group}</legend>
                    <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => setFormData(f => ({ ...f, permissions: all ? f.permissions.filter(k => !keys.includes(k)) : Array.from(new Set([...f.permissions, ...keys])) }))}>{all ? 'Clear all' : 'Select all'}</button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
                    {perms.map(p => (
                      <label key={p.key} className="flex items-start gap-3 p-2 rounded-lg hover:bg-slate-50 cursor-pointer">
                        <input type="checkbox" className="mt-1 w-4 h-4 accent-primary-600" checked={formData.permissions.includes(p.key)} onChange={() => togglePermission(p.key)} />
                        <span><span className="block text-sm font-semibold text-slate-800">{p.label}</span><span className="block text-xs text-slate-500">{p.desc}</span></span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
            {!isAdminRole && !formData.permissions.includes('system.settings') && currentIsAdmin && (
              <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 cursor-pointer">
                <input type="checkbox" className="mt-1 w-4 h-4 accent-primary-600" checked={formData.delegable} onChange={e => setFormData({ ...formData, delegable: e.target.checked })} />
                <span><span className="block text-sm font-semibold text-slate-800">HR may give this role to people</span><span className="block text-xs text-slate-500">Everyone with “Manage accounts” can then create accounts with this role and reset their passwords, even if the role can do things they cannot.</span></span>
              </label>
            )}
            <ColorPicker value={formData.color} onChange={c => setFormData({ ...formData, color: c })} />
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-200"><Button tone="secondary" onClick={close}>Cancel</Button><Button type="submit" icon="fa-save">Save role</Button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

export default RoleManagement;

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ASSET_SCOPES, DATA_SCOPES, PermissionCatalog, Role } from '../types.ts';
import { apiService } from '../api.ts';
import { getSession, isAdmin } from '../lib/permissions.ts';
import { switchOff, switchOn } from '../lib/access.ts';
import { onlyChanges } from '../lib/changes.ts';
import { plural } from '../lib/text.ts';
import { confirmDialog } from './Confirm.tsx';
import Modal from './Modal.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, ColorPicker, Field, Menu, Notice, PageActions, Switch, inputCls } from './ui.tsx';

const keysOf = (r: Role) => (r.permissions || '').split(',').map(p => p.trim()).filter(Boolean);
const blank: Role = { id: '', label: '', description: '', permissions: '', color: 'indigo', scope: 'SELF', asset_scope: 'SELF', delegable: false };

const Editor: React.FC<{ role: Role; isNew: boolean; catalog: PermissionCatalog; onDone: () => void; onClose: () => void }> = ({ role, isNew, catalog, onDone, onClose }) => {
  const [f, setF] = useState({ label: role.label, description: role.description || '', color: role.color || 'indigo', scope: role.scope || 'SELF', asset_scope: role.asset_scope || 'ALL', delegable: !!role.delegable, permissions: keysOf(role) });
  const [busy, setBusy] = useState(false);
  const all = role.id === 'ADMIN', admin = isAdmin();
  const has = (k: string) => f.permissions.includes(k);
  const set = (permissions: string[]) => setF({ ...f, permissions });
  const usable = (keys: { key: string; mine: boolean }[]) => keys.filter(i => admin || i.mine).map(i => i.key);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const values = { ...f, permissions: [...f.permissions].sort().join(',') };
    try {
      if (isNew) await apiService.create('roles', { ...values, id: f.label.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^[^A-Z]+|_+$/g, '').slice(0, 40) || `ROLE_${Date.now()}` });
      else {
        const changes = onlyChanges({ ...role, permissions: keysOf(role).sort().join(',') }, values);
        if (Object.keys(changes).length) await apiService.update('roles', role.id, changes);
      }
      toast.success(isNew ? 'Role created' : 'Role saved. It applies right away.');
      onDone();
    } catch (err: any) { toast.error(err.message || 'Could not save', { duration: 7000 }); }
    finally { setBusy(false); }
  };

  return (
    <Modal size="lg" title={isNew ? 'New role' : role.label} onClose={onClose}>
      <form onSubmit={save} className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Name"><input required maxLength={50} className={inputCls} value={f.label} onChange={e => setF({ ...f, label: e.target.value })} placeholder="For example Store keeper" /></Field>
          <ColorPicker value={f.color} onChange={color => setF({ ...f, color })} />
          <Field label="Description" className="sm:col-span-2"><input maxLength={255} className={inputCls} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></Field>
        </div>
        {all ? <Notice>Administrators can always see and do everything. Only the name and the colour can be changed.</Notice> : (
          <>
            <fieldset className="border-t border-slate-200 pt-5">
              <legend className="font-bold text-slate-800 float-left w-full mb-3">Whose data people with this role see</legend>
              <div className="clear-both grid grid-cols-1 sm:grid-cols-2 gap-5">
                <Field label="Staff, attendance, leave and pay" hint={DATA_SCOPES.find(x => x.value === f.scope)?.desc}><select className={inputCls} value={f.scope} onChange={e => setF({ ...f, scope: e.target.value as any })}>{DATA_SCOPES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></Field>
                <Field label="Assets" hint={ASSET_SCOPES.find(x => x.value === f.asset_scope)?.desc}><select className={inputCls} value={f.asset_scope} onChange={e => setF({ ...f, asset_scope: e.target.value as any })}>{ASSET_SCOPES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></Field>
              </div>
            </fieldset>
            {catalog.groups.map(g => {
              const keys = usable(g.items), full = keys.length > 0 && keys.every(has);
              return (
                <fieldset key={g.group} className="border-t border-slate-200 pt-5">
                  <div className="flex items-center justify-between mb-2">
                    <legend className="font-bold text-slate-800 float-left">{g.group}</legend>
                    {keys.length > 0 && <button type="button" className="text-sm font-semibold text-primary-700 hover:underline" onClick={() => set(keys.reduce((have, k) => (full ? switchOff : switchOn)(catalog.implies, have, k), f.permissions))}>{full ? 'Clear all' : 'Select all'}</button>}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
                    {g.items.map(p => {
                      const locked = !admin && !p.mine;
                      return (
                        <label key={p.key} className={`flex items-start gap-3 p-2 rounded-lg ${locked ? 'opacity-60' : 'hover:bg-slate-50 cursor-pointer'}`}>
                          <input type="checkbox" className="mt-1 w-4 h-4 accent-primary-600" disabled={locked} checked={has(p.key)} onChange={() => set((has(p.key) ? switchOff : switchOn)(catalog.implies, f.permissions, p.key))} />
                          <span><span className="block text-sm font-semibold text-slate-800">{p.label}</span><span className="block text-xs text-slate-500">{p.hint}{p.off && ' (this feature is switched off in Settings)'}{locked && ' (you do not have this yourself)'}</span></span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
            {admin && (
              <div className="flex items-start gap-3 p-4 rounded-xl border border-slate-200">
                <Switch id="delegable" checked={f.delegable} onChange={delegable => setF({ ...f, delegable })} />
                <div><label htmlFor="delegable" className="text-sm font-semibold text-slate-800">People who manage accounts may give this role</label><p className="text-xs text-slate-500">Even when the role can do things they cannot do themselves. For roles such as Payroll officer that HR should be able to hand out.</p></div>
              </div>
            )}
          </>
        )}
        <div className="flex justify-end gap-3 pt-5 border-t border-slate-200"><Button tone="secondary" onClick={onClose}>Cancel</Button><Button type="submit" icon="fa-save" busy={busy}>Save role</Button></div>
      </form>
    </Modal>
  );
};

const RoleManagement: React.FC = () => {
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [catalog, setCatalog] = useState<PermissionCatalog | null>(null);
  const [edit, setEdit] = useState<{ role: Role; isNew: boolean } | null>(null);
  const load = useCallback(async () => {
    try { const [r, c] = await Promise.all([apiService.getRoles(), apiService.getPermissions()]); setRoles(r); setCatalog(c); }
    catch (e: any) { toast.error(e.message || 'Could not load the roles'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!roles || !catalog) return <PageSkeleton />;

  const mine = getSession()?.role.id;
  const total = catalog.groups.reduce((n, g) => n + g.items.length, 0);
  const done = () => { setEdit(null); load(); window.dispatchEvent(new CustomEvent('xplocore:session-changed')); };
  const remove = async (r: Role) => {
    if (!await confirmDialog({ title: `Delete the role ${r.label}?`, body: 'Only possible while no account uses it.', tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.genericDelete('roles', r.id); toast.success('Role deleted'); load(); }
    catch (e: any) { toast.error(e.message || 'Could not delete', { duration: 7000 }); }
  };

  return (
    <>
      <PageActions><Button icon="fa-plus" onClick={() => setEdit({ role: blank, isNew: true })}>New role</Button></PageActions>
      <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {[...roles].sort((a, b) => Number(b.id === 'ADMIN') - Number(a.id === 'ADMIN') || a.label.localeCompare(b.label)).map(r => {
          const keys = keysOf(r), admin = r.id === 'ADMIN', locked = !isAdmin() && (admin || r.id === mine);
          return (
            <li key={r.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col gap-4">
              <div className="flex items-start gap-3">
                <span className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-${r.color || 'slate'}-100 text-${r.color || 'slate'}-700`}><i className="fas fa-id-badge" aria-hidden="true"></i></span>
                <div className="flex-1 min-w-0"><h2 className="font-bold text-slate-800">{r.label}</h2><p className="text-xs text-slate-500">{plural(r.people || 0, 'account')} · {admin ? 'everything' : `${keys.length} of ${total} permissions`}</p></div>
                {!locked && <Menu label={`More for ${r.label}`} items={[
                  { label: 'Edit', icon: 'fa-pen', onClick: () => setEdit({ role: r, isNew: false }) },
                  { label: 'Copy to a new role', icon: 'fa-copy', hidden: admin, onClick: () => setEdit({ role: { ...r, id: '', label: `${r.label} (copy)` }, isNew: true }) },
                  { label: 'Delete', icon: 'fa-trash-alt', tone: 'danger', hidden: admin, onClick: () => remove(r) }
                ]} />}
              </div>
              {r.description && <p className="text-sm text-slate-600">{r.description}</p>}
              <dl className="text-sm grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 mt-auto pt-4 border-t border-slate-100">
                <dt className="text-slate-500">Data scope</dt><dd className="text-slate-800">{admin ? 'Whole organisation' : DATA_SCOPES.find(x => x.value === r.scope)?.label}</dd>
                {(admin || keys.some(k => k.startsWith('inv.'))) && <><dt className="text-slate-500">Asset scope</dt><dd className="text-slate-800">{admin ? 'All assets' : ASSET_SCOPES.find(x => x.value === r.asset_scope)?.label}</dd></>}
                {!admin && catalog.groups.filter(g => g.items.some(i => keys.includes(i.key))).map(g => <React.Fragment key={g.group}><dt className="text-slate-500">{g.group}</dt><dd className="text-slate-800">{g.items.every(i => keys.includes(i.key)) ? 'Everything' : g.items.filter(i => keys.includes(i.key)).map(i => i.label).join(', ')}</dd></React.Fragment>)}
              </dl>
            </li>
          );
        })}
      </ul>
      {edit && <Editor key={edit.role.id || 'new'} {...edit} catalog={catalog} onDone={done} onClose={() => setEdit(null)} />}
    </>
  );
};
export default RoleManagement;

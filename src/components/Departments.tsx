import React, { useMemo, useState } from 'react';
import { Department } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { useOpened } from '../lib/route.ts';
import { failed, useLists, useRemove, useSave, useStore } from '../lib/store.tsx';
import { matchesSearch } from '../lib/text.ts';
import { FormField } from './FieldControl.tsx';
import ImportDialog from './ImportDialog.tsx';
import Modal from './Modal.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, Field, Menu, PageActions, SearchBox, SubmitButton, TableWrap, inputCls, money, usePaged, useSorted } from './ui.tsx';

const DepartmentForm: React.FC<{ department?: Department; onClose: () => void }> = ({ department: old, onClose }) => {
  const { directory } = useLists('directory'), [save, busy] = useSave('departments');
  const [f, setF] = useState<any>({ name: old?.name || '', manager: old?.manager || '', head: old?.head || '', budget_allocated: old?.budget_allocated ? Number(old.budget_allocated) : '' });
  const people = directory.filter(u => u.is_active !== false).sort((a, b) => a.full_name.localeCompare(b.full_name)), seeMoney = !old || old.budget_allocated !== undefined || can('inv.budget'), set = (k: string) => (v: any) => setF({ ...f, [k]: v });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await save(old, { name: f.name.trim(), manager: f.manager || null, head: f.head.trim() || null, ...(seeMoney ? { budget_allocated: f.budget_allocated === '' ? null : Number(f.budget_allocated) } : {}) })) onClose();
  };
  return (
    <Modal title={old ? 'Edit department' : 'New department'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <FormField def={{ key: 'name', label: 'Department name', type: 'text', required: true, max: 255, hint: old ? 'A new name is also used for the staff, accounts and assets that belong to it' : undefined }} value={f.name} onChange={set('name')} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Manager">
            <select className={inputCls} value={f.manager} onChange={e => set('manager')(e.target.value)}>
              <option value="">None</option>{f.manager && !people.some(p => p.full_name === f.manager) && <option value={f.manager}>{f.manager}</option>}
              {people.map(p => <option key={p.id} value={p.full_name}>{p.full_name}{p.designation ? `, ${p.designation}` : ''}</option>)}
            </select>
          </Field>
          <FormField def={{ key: 'head', label: 'Second contact', type: 'text', max: 100 }} value={f.head} onChange={set('head')} />
          {seeMoney && <FormField def={{ key: 'budget_allocated', label: 'Yearly budget', type: 'number', money: true }} value={f.budget_allocated} onChange={set('budget_allocated')} />}
        </div>
        <SubmitButton busy={busy} icon="fa-check">{old ? 'Save' : 'Add department'}</SubmitButton>
      </form>
    </Modal>
  );
};

const Departments: React.FC<{ sub?: string }> = ({ sub }) => {
  const { departments, employees, ready } = useLists('departments', 'employees'), { changed } = useStore(), remove = useRemove('departments');
  const [search, setSearch] = useState(''), [form, setForm] = useState<{ department?: Department } | null>(null), [importing, setImporting] = useState(false);
  const staff = useMemo(() => { const m = new Map<string, number>(); for (const e of employees) if (e.is_active !== false) m.set(e.department, (m.get(e.department) || 0) + 1); return m; }, [employees]);
  const count = can('hr.view'), budget = can(['inv.budget', 'inv.costs', 'hr.departments']);
  const { rows, th } = useSorted(departments.filter(d => matchesSearch(search, [d.name, d.manager, d.head])), (d, k) => (k === 'staff' ? staff.get(d.name) || 0 : k === 'budget' ? Number(d.budget_allocated) || 0 : (d as any)[k]), 'name'), paged = usePaged(rows);
  useOpened(sub, s => { setForm({ department: s === 'new' ? undefined : departments.find(x => String(x.id) === s) }); }, ready);
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      <PageActions>
        <Button icon="fa-plus" onClick={() => setForm({})}>Add department</Button>
        <Menu label="More" items={[
          { label: 'Import from Excel or CSV', icon: 'fa-file-import', onClick: () => setImporting(true), hidden: !can('data.import') },
          { label: 'Export as CSV', icon: 'fa-file-csv', onClick: () => { apiService.exportCsv('departments').catch(failed); }, hidden: !can('data.export') }
        ]} />
      </PageActions>
      {departments.length > 8 && <SearchBox value={search} onChange={setSearch} label="Find a department" placeholder="Name or manager…" />}
      <Card flush>
        <TableWrap label="Departments">
          <table className="data-table">
            <thead><tr>{th('name', 'Department')}{th('manager', 'Manager')}<th>Second contact</th>{count && th('staff', 'Staff', 'num')}{budget && th('budget', 'Yearly budget', 'num')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(d => (
                <tr key={d.id}>
                  <td className="font-semibold text-slate-800">{d.name}</td><td>{d.manager || '—'}</td><td>{d.head || '—'}</td>
                  {count && <td className="num">{staff.get(d.name) || 0}</td>}{budget && <td className="num whitespace-nowrap">{Number(d.budget_allocated) ? money(d.budget_allocated) : '—'}</td>}
                  <td className="text-right"><Menu label={`Actions for ${d.name}`} items={[{ label: 'Edit', icon: 'fa-pen', onClick: () => setForm({ department: d }) }, { label: 'Delete', icon: 'fa-trash', tone: 'danger', onClick: () => { remove(d.id, d.name); } }]} /></td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={6} icon="fa-building" title={search ? 'Nothing found' : 'No departments yet'} hint={search ? undefined : 'Departments are used for access, reports and budgets.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {form && <DepartmentForm department={form.department} onClose={() => setForm(null)} />}
      {importing && <ImportDialog module="departments" title="Import departments" onClose={() => setImporting(false)} onDone={() => { changed('departments'); }} />}
    </div>
  );
};
export default Departments;

import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Employee } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, todayYmd, toYmd } from '../lib/dates.ts';
import { can } from '../lib/permissions.ts';
import { go, useOpened } from '../lib/route.ts';
import { failed, useLists, useRemove, useSave, useStore } from '../lib/store.tsx';
import { matchesSearch, plural } from '../lib/text.ts';
import EmployeeDetails from './EmployeeDetails.tsx';
import ImportDialog from './ImportDialog.tsx';
import Modal from './Modal.tsx';
import PageSkeleton from './Skeleton.tsx';
import StaffForm from './StaffForm.tsx';
import { Avatar, Button, Card, EmptyRow, Menu, PageActions, SearchBox, StatusBadge, TableWrap, Tabs, inputCls, usePaged, useSorted } from './ui.tsx';

type Show = 'HERE' | 'LEFT' | 'ALL';

const StaffDialog: React.FC<{ person?: Employee; onClose: () => void }> = ({ person, onClose }) => {
  const { departments, directory } = useLists('departments', 'directory'), [save, busy] = useSave('employees');
  return <Modal title={person ? 'Edit staff member' : 'New staff member'} onClose={onClose}><StaffForm initialData={person} departments={departments} allUsers={directory} busy={busy} onSubmit={async v => { if (await save(person, v)) onClose(); }} /></Modal>;
};

/** Everyone who works here or did. `sub` is the person whose record is open. */
const Staff: React.FC<{ sub?: string }> = ({ sub }) => {
  const { employees, departments, directory: allUsers, ready } = useLists('employees', 'departments', 'directory'), { changed } = useStore(), remove = useRemove('employees');
  const [form, setForm] = useState<{ person?: Employee } | null>(null), one = sub ? employees.find(e => e.id === sub) : undefined;
  const manage = can('hr.employees.manage'), today = todayYmd();
  useOpened(sub, s => { if (s.startsWith('department/')) setDept(s.slice(11)); else if (s === 'new') { if (manage) setForm({}); } else if (!one) toast.error(`${s} was not found`); else return false; }, ready);
  const [show, setShow] = useState<Show>('HERE');
  const [search, setSearch] = useState(''), [dept, setDept] = useState('');
  const [importing, setImporting] = useState(false);
  const login = useMemo(() => new Map(allUsers.map(u => [u.id, u])), [allUsers]);
  const here = (e: Employee) => e.is_active !== false;
  const list = useMemo(() => employees.filter(e => (show === 'ALL' || here(e) === (show === 'HERE')) && (!dept || e.department === dept)
    && matchesSearch(search, [e.id, e.name, e.role, e.department, e.email, e.phone, login.get(e.user_id || '')?.username, e.custom])), [employees, show, dept, search, login]);
  const { rows, th } = useSorted(list, (e, k) => (k === 'joining_date' || k === 'leaving_date' ? toYmd((e as any)[k]) : (e as any)[k]), 'name');
  const paged = usePaged(rows), names = Array.from(new Set([...departments.map(d => d.name), ...employees.map(e => e.department)].filter(Boolean))).sort();
  if (!ready) return <PageSkeleton />;
  const onView = (e: Employee) => go('employees', e.id), onEdit = (e: Employee) => setForm({ person: e }), update = () => { changed('employees'); };

  return (
    <div className="space-y-5">
      <PageActions>
        {manage && <Button icon="fa-plus" onClick={() => setForm({})}>Add staff member</Button>}
        <Menu label="More" items={[
          { label: 'Import from Excel or CSV', icon: 'fa-file-import', onClick: () => setImporting(true), hidden: !(manage && can('data.import')) },
          { label: 'Export as CSV', icon: 'fa-file-csv', onClick: () => { apiService.exportCsv('employees').catch(failed); }, hidden: !can('data.export') }
        ]} />
      </PageActions>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs<Show> label="Who" value={show} onChange={setShow} options={[{ value: 'HERE', label: `Working here (${employees.filter(here).length})` }, { value: 'LEFT', label: `Left (${employees.filter(e => !here(e)).length})` }, { value: 'ALL', label: 'All' }]} />
        <SearchBox value={search} onChange={setSearch} label="Find a person" placeholder="Name, job, phone…" />
        {names.length > 1 && <select aria-label="Department" className={`${inputCls} !w-auto`} value={dept} onChange={e => setDept(e.target.value)}><option value="">All departments</option>{names.map(d => <option key={d}>{d}</option>)}</select>}
      </div>
      <Card flush>
        <TableWrap label="Staff">
          <table className="data-table">
            <thead><tr>{th('name', 'Name')}{th('department', 'Department')}<th>Contact</th>{th('joining_date', 'Joined')}<th>Login</th>{th('leaving_date', 'Status')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(e => {
                const u = login.get(e.user_id || ''), leaves = toYmd(e.leaving_date);
                return (
                  <tr key={e.id}>
                    <td>
                      <button type="button" title="Details" onClick={() => onView(e)} className="flex items-center gap-3 text-left group">
                        <Avatar name={e.name} /><span><span className="block font-semibold text-slate-800 group-hover:underline">{e.name}</span><span className="block text-xs text-slate-500">{e.role || e.id}</span></span>
                      </button>
                    </td>
                    <td>{e.department || '—'}</td>
                    <td className="text-sm">{e.phone ? <a className="block whitespace-nowrap text-primary-700 hover:underline" href={`tel:${e.phone}`}>{e.phone}</a> : null}{e.email ? <a className="block text-primary-700 hover:underline break-all" href={`mailto:${e.email}`}>{e.email}</a> : null}{!e.phone && !e.email && '—'}</td>
                    <td className="whitespace-nowrap">{formatDate(e.joining_date)}</td>
                    <td>{u ? u.username : <span className="text-slate-500">none</span>}</td>
                    <td><StatusBadge status={here(e) ? 'ACTIVE' : 'INACTIVE'} />{leaves && <span className="block text-xs text-slate-500 mt-1">{here(e) && leaves >= today ? 'leaves' : 'left'} {formatDate(leaves)}</span>}</td>
                    <td className="text-right"><Menu label={`Actions for ${e.name}`} items={[
                      { label: 'Details', icon: 'fa-address-card', onClick: () => onView(e) }, { label: 'Edit', icon: 'fa-pen', onClick: () => onEdit(e), hidden: !manage },
                      { label: 'Delete', icon: 'fa-trash', tone: 'danger', onClick: () => { remove(e.id, e.name); }, hidden: !can('hr.employees.delete') }
                    ]} /></td>
                  </tr>
                );
              })}
              {!rows.length && <EmptyRow span={7} icon="fa-users" title={search || dept ? 'Nobody found' : show === 'LEFT' ? 'Nobody has left' : 'No staff yet'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
        {rows.length > 0 && <p className="px-5 py-3 border-t border-slate-100 text-xs text-slate-500">{plural(rows.length, 'person', 'people')}</p>}
      </Card>
      {importing && <ImportDialog module="employees" title="Import staff" onClose={() => setImporting(false)} onDone={update} />}
      {one && !form && <Modal title="Staff member" size="lg" onClose={() => go('employees')}><EmployeeDetails key={one.id} employee={one} allUsers={allUsers} linkedUser={allUsers.find(u => u.id === one.user_id)} onEdit={manage ? () => onEdit(one) : undefined} onChanged={update} /></Modal>}
      {form && <StaffDialog person={form.person} onClose={() => setForm(null)} />}
    </div>
  );
};
export default Staff;

import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Department, Employee } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { matchesSearch } from '../lib/text.ts';
import ImportDialog from './ImportDialog.tsx';
import { Button, Card, EmptyRow, Menu, PageActions, SearchBox, TableWrap, money, usePaged, useSorted } from './ui.tsx';

interface Props { departments: Department[]; employees: Employee[]; onAdd: () => void; onEdit: (d: Department) => void; onDelete: (d: Department) => void; onUpdate: () => void }
const DepartmentList: React.FC<Props> = ({ departments, employees, onAdd, onEdit, onDelete, onUpdate }) => {
  const [search, setSearch] = useState(''), [importing, setImporting] = useState(false);
  const staff = useMemo(() => { const m = new Map<string, number>(); for (const e of employees) if (e.is_active !== false) m.set(e.department, (m.get(e.department) || 0) + 1); return m; }, [employees]);
  const count = can('hr.view'), budget = can(['inv.budget', 'inv.costs', 'hr.departments']);
  const list = departments.filter(d => matchesSearch(search, [d.name, d.manager, d.head]));
  const { rows, th } = useSorted(list, (d, k) => (k === 'staff' ? staff.get(d.name) || 0 : k === 'budget' ? Number(d.budget_allocated) || 0 : (d as any)[k]), 'name');
  const paged = usePaged(rows);
  return (
    <div className="space-y-5">
      <PageActions>
        <Button icon="fa-plus" onClick={onAdd}>Add department</Button>
        <Menu label="More" items={[
          { label: 'Import from Excel or CSV', icon: 'fa-file-import', onClick: () => setImporting(true), hidden: !can('data.import') },
          { label: 'Export as CSV', icon: 'fa-file-csv', onClick: () => apiService.exportCsv('departments').catch(e => toast.error(e.message)), hidden: !can('data.export') }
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
                  <td className="text-right"><Menu label={`Actions for ${d.name}`} items={[{ label: 'Edit', icon: 'fa-pen', onClick: () => onEdit(d) }, { label: 'Delete', icon: 'fa-trash', tone: 'danger', onClick: () => onDelete(d) }]} /></td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={6} icon="fa-building" title={search ? 'Nothing found' : 'No departments yet'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {importing && <ImportDialog module="departments" title="Import departments" onClose={() => setImporting(false)} onDone={onUpdate} />}
    </div>
  );
};
export default DepartmentList;

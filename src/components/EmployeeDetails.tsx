import React, { useEffect, useMemo, useState } from 'react';
import { Employee, InventoryItem, User } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, parseDate } from '../lib/dates.ts';
import EmployeeDocumentsPanel from './EmployeeDocumentsPanel.tsx';
import { StatusBadge } from './ui.tsx';

interface EmployeeDetailsProps { employee: Employee; linkedUser?: User; allUsers: User[] }

/** Whole years and months between two dates, in words. */
const tenureText = (from?: string | null, to?: string | null) => {
  const start = parseDate(from), end = parseDate(to) || new Date();
  if (!start) return 'Not available';
  let months = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
  if (end.getDate() < start.getDate()) months--;            // the last month is not complete yet
  if (months < 1) return 'Less than a month';
  const y = Math.floor(months / 12), m = months % 12;
  return [y && `${y} year${y === 1 ? '' : 's'}`, m && `${m} month${m === 1 ? '' : 's'}`].filter(Boolean).join(', ');
};

const EmployeeDetails: React.FC<EmployeeDetailsProps> = ({ employee, linkedUser, allUsers }) => {
  const [assets, setAssets] = useState<InventoryItem[] | null>(null);
  useEffect(() => { apiService.getStaffAssets(employee.id).then(setAssets).catch(() => setAssets(null)); }, [employee.id]);
  const nameOf = (id?: string | null) => allUsers.find(u => u.id === id)?.full_name || '—';
  const facts = useMemo<[string, React.ReactNode][]>(() => [
    ['Staff ID', employee.id], ['E-mail', employee.email || '—'], ['Department', employee.department || '—'], ['Job title', employee.role || '—'],
    ['Joined', formatDate(employee.joining_date)], [employee.leaving_date ? 'Leaves / left' : 'With us for', employee.leaving_date ? `${formatDate(employee.leaving_date)}${employee.leaving_reason ? ` (${employee.leaving_reason})` : ''}` : tenureText(employee.joining_date)],
    ['Login', linkedUser ? linkedUser.username : 'No login'], ['Phone', employee.phone ? <a className="text-primary-700 hover:underline" href={`tel:${employee.phone}`}>{employee.phone}</a> : '—'],
    // Only present when the viewer may see them.
    ...(([['Emergency contact', employee.emergency_contact], ['National ID', employee.national_id], ['Bank account', employee.bank_account], ['Home address', employee.address]] as [string, string | null | undefined][]).filter(([, v]) => v))
  ], [employee, linkedUser]);
  const leaving = !!employee.leaving_date || employee.is_active === false;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <span className="w-14 h-14 shrink-0 bg-primary-100 text-primary-700 rounded-2xl flex items-center justify-center text-xl font-bold" aria-hidden="true">{employee.name?.trim().charAt(0).toUpperCase() || '?'}</span>
        <div className="min-w-0"><p className="text-xl font-bold text-slate-800 poppins">{employee.name}</p><StatusBadge status={employee.is_active === false ? 'INACTIVE' : 'ACTIVE'} /></div>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 p-5 bg-slate-50 rounded-2xl">
        {[...facts, ['Team lead', nameOf(linkedUser?.team_lead_id || employee.team_lead_id)] as [string, React.ReactNode], ['Manager', nameOf(linkedUser?.manager_id || employee.manager_id)] as [string, React.ReactNode]].map(([k, v]) => (
          <div key={k}><dt className="text-xs text-slate-600">{k}</dt><dd className="text-sm font-semibold text-slate-800 break-words">{v}</dd></div>
        ))}
      </dl>
      {assets && (
        <section>
          <h3 className="font-bold text-slate-800 mb-3">Assigned assets ({assets.length})</h3>
          {leaving && assets.length > 0 && <p className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">This person is leaving or has left. Collect these assets and return them to stock.</p>}
          {!assets.length && <p className="text-sm text-slate-500">Nothing is assigned to this person.</p>}
          <ul className="divide-y divide-slate-100">
            {assets.map(a => (
              <li key={a.id} className="py-3 flex items-center justify-between gap-3">
                <div><p className="text-sm font-semibold text-slate-800">{a.name}</p><p className="text-xs text-slate-500">{a.id}{a.serial ? ` · ${a.serial}` : ''}{a.assignmentDate ? ` · since ${formatDate(a.assignmentDate)}` : ''}</p></div>
                <StatusBadge status={a.status} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <EmployeeDocumentsPanel employeeId={employee.id} />
    </div>
  );
};

export default EmployeeDetails;

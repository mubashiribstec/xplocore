import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FieldDef, LookupCategory } from '../types.ts';
import { apiService } from '../api.ts';
import { can, feature } from '../lib/permissions.ts';
import { formatClock, formatDate, todayYmd, toYmd } from '../lib/dates.ts';
import { onlyChanges } from '../lib/changes.ts';
import { labelOf, listsChanged, optionsOf } from '../lib/lists.ts';
import { matchesSearch, plural } from '../lib/text.ts';
import { go } from '../lib/route.ts';
import { confirmDialog } from './Confirm.tsx';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import SectionNav from './SectionNav.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyState, IconButton, Notice, SearchBox, StatusBadge, dayNames, inputCls, money } from './ui.tsx';

interface ListDef {
  id: string; title: string; icon: string; group: string; hint: string; one: string;
  table: string; permission: string; feature?: string;
  fields: (row: any) => FieldDef[];
  blank: () => any;
  name: (row: any) => string;
  line?: (row: any) => string;
  only?: (row: any) => boolean;
  newId?: (row: any) => string;
  /** The order can be changed with arrows. */
  ordered?: boolean;
  /** Splits a long list, for example by year. */
  facet?: { label: string; of: (row: any) => string; first: () => string };
}
const filled = (v: unknown) => v !== null && v !== undefined && v !== '';
const slug = (s: string) => s.trim().toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40);
const NAME: FieldDef = { key: 'label', label: 'Name', type: 'text', required: true, max: 100 };
const ACTIVE: FieldDef = { key: 'active', label: 'In use', type: 'bool', hint: 'Switched off: stays on old records but can no longer be chosen' };

/** The dropdown lists all work alike; only leave types have more to set. */
const dropdown = (category: LookupCategory, id: string, title: string, icon: string, group: string, one: string, hint: string, more: Partial<ListDef> = {}): ListDef => ({
  id, title, icon, group, one, hint, table: 'lookup_options', permission: 'system.lists', ordered: true,
  fields: () => [{ ...NAME, wide: true }, ACTIVE],
  blank: () => ({ category, label: '', active: true, color: 'slate' }),
  only: r => r.category === category, name: r => r.label, newId: r => `${category}-${slug(r.label)}`.slice(0, 60), ...more
});
const ownFields = (entity: 'employees' | 'items', id: string, title: string, group: string, hint: string): ListDef => ({
  id, title, icon: 'fa-pen-ruler', group, one: 'field', hint, table: 'custom_fields', permission: 'system.lists', ordered: true,
  fields: r => [
    { ...NAME, wide: true, placeholder: entity === 'employees' ? 'For example Blood group' : 'For example Room number' },
    { key: 'type', label: 'Kind', type: 'choice', options: [['TEXT', 'Text'], ['NUMBER', 'Number'], ['DATE', 'Date'], ['CHOICE', 'Choice from a list'], ['YESNO', 'Yes or no']] },
    ...(r.type === 'CHOICE' ? [{ key: 'options', label: 'Choices', type: 'area', hint: 'One on each line', required: true, wide: true } as FieldDef] : []),
    { key: 'required', label: 'Must be filled in', type: 'bool' },
    { key: 'private', label: 'Private', type: 'bool', hint: entity === 'employees' ? 'Only shown to people who may see private staff details' : 'Only shown to people who manage assets' },
    ACTIVE
  ],
  blank: () => ({ entity, label: '', type: 'TEXT', options: '', required: false, private: false, active: true }),
  only: r => r.entity === entity, name: r => r.label,
  line: r => [({ TEXT: 'Text', NUMBER: 'Number', DATE: 'Date', CHOICE: 'Choice', YESNO: 'Yes or no' } as any)[r.type], r.required && 'must be filled in', r.private && 'private'].filter(Boolean).join(' · '),
  newId: () => `CF-${Date.now().toString(36).toUpperCase()}`
});

const LISTS: ListDef[] = [
  dropdown('LEAVE_TYPE', 'leave-types', 'Leave types', 'fa-calendar-alt', 'Working time', 'leave type', 'Kinds of leave, how many days a year and how many unused days move to the next year', {
    feature: 'leave',
    fields: () => [
      { ...NAME, wide: true },
      { key: 'default_days', label: 'Days a year', type: 'number', step: 0.5, max: 366, hint: 'Empty: the number from Settings' },
      { key: 'carry_forward_max', label: 'Unused days that move on', type: 'number', step: 0.5, max: 366, hint: 'At most this many go into the next year' },
      { key: 'notice_days', label: 'Ask at least this many days ahead', type: 'number', max: 366, hint: 'Empty: any time. Whoever approves leave may still record it.' },
      { key: 'color', label: 'Colour', type: 'colour', wide: true }, ACTIVE
    ],
    blank: () => ({ category: 'LEAVE_TYPE', label: '', default_days: '', carry_forward_max: '', notice_days: '', active: true, color: 'indigo' }),
    line: r => [r.default_days === null || r.default_days === undefined || r.default_days === '' ? (r.value === 'UNPAID' ? 'no limit' : 'days from Settings') : `${plural(r.default_days, 'day')} a year`, Number(r.carry_forward_max) > 0 && `up to ${plural(r.carry_forward_max, 'day')} move on`, Number(r.notice_days) > 0 && `${plural(r.notice_days, 'day')} notice`].filter(Boolean).join(' · ')
  }),
  {
    id: 'holidays', title: 'Holidays', icon: 'fa-umbrella-beach', group: 'Working time', one: 'holiday', hint: 'Days off for everyone. They are not counted as absence or leave.', table: 'holidays', permission: 'hr.calendar',
    fields: () => [
      { key: 'date', label: 'Date', type: 'date', required: true }, NAME,
      { key: 'type', label: 'Kind', type: 'choice', options: optionsOf('HOLIDAY_TYPE') },
      { key: 'recurring', label: 'Every year on the same date', type: 'bool' }
    ],
    blank: () => ({ date: todayYmd(), label: '', type: optionsOf('HOLIDAY_TYPE')[0]?.[0] || 'PUBLIC', recurring: false }),
    name: r => r.label, line: r => `${formatDate(r.date)} · ${labelOf('HOLIDAY_TYPE', r.type)}${r.recurring ? ' · every year' : ''}`,
    newId: r => `HOL-${r.date}`, facet: { label: 'Year', of: r => (r.recurring ? '' : toYmd(r.date).slice(0, 4)), first: () => todayYmd().slice(0, 4) }
  },
  dropdown('HOLIDAY_TYPE', 'holiday-types', 'Kinds of holiday', 'fa-tag', 'Working time', 'kind', 'Offered when a holiday is added'),
  {
    id: 'shifts', title: 'Shifts', icon: 'fa-clock', group: 'Working time', one: 'shift', hint: 'For people whose hours differ from the company working time in Settings', table: 'shifts', permission: 'hr.calendar', feature: 'attendance',
    fields: () => [
      { ...NAME, wide: true, placeholder: 'For example Night shift' },
      { key: 'start_time', label: 'From', type: 'time', required: true }, { key: 'end_time', label: 'To', type: 'time', required: true, hint: 'Earlier than the start: the shift ends the next day' },
      { key: 'grace_minutes', label: 'Late after', type: 'number', max: 240, unit: 'minutes' }, { key: 'color', label: 'Colour', type: 'colour' },
      { key: 'working_days', label: 'Working days', type: 'days', wide: true }
    ],
    blank: () => ({ label: '', start_time: '09:00', end_time: '17:00', grace_minutes: 15, working_days: '1,2,3,4,5', color: 'indigo' }),
    name: r => r.label, line: r => `${formatClock(r.start_time)}–${formatClock(r.end_time)} · ${dayNames(r.working_days)} · late after ${r.grace_minutes ?? 0} min`, newId: r => `SHIFT-${slug(r.label)}`
  },
  dropdown('JOB_TITLE', 'job-titles', 'Job titles', 'fa-briefcase', 'Staff', 'job title', 'Suggested when a staff member is added'),
  dropdown('DOC_TYPE', 'document-types', 'Kinds of document', 'fa-file-lines', 'Staff', 'kind', 'For papers kept with a staff record'),
  dropdown('LEAVING_REASON', 'leaving-reasons', 'Reasons for leaving', 'fa-door-open', 'Staff', 'reason', 'Offered when a staff member leaves'),
  {
    id: 'letters', title: 'Letters', icon: 'fa-envelope-open-text', group: 'Staff', one: 'letter', hint: 'Texts that can be printed for a staff member', table: 'letter_templates', permission: 'system.lists', ordered: true,
    fields: () => [
      { key: 'name', label: 'Name', type: 'text', required: true, max: 100, wide: true },
      { key: 'body', label: 'Text', type: 'area', required: true, wide: true, rows: 14, hint: 'These words are replaced when printing: {{name}} {{job_title}} {{department}} {{joining_date}} {{leaving_date}} {{service}} {{salary}} {{national_id}} {{company}}' }, ACTIVE
    ],
    blank: () => ({ name: '', body: '', active: true }), name: r => r.name, line: r => String(r.body || '').replace(/\s+/g, ' ').slice(0, 90), newId: () => `LET-${Date.now().toString(36).toUpperCase()}`
  },
  ownFields('employees', 'staff-fields', 'Own staff fields', 'Staff', 'Extra details you want to keep about people'),
  {
    id: 'salary-parts', title: 'Allowances and deductions', icon: 'fa-coins', group: 'Pay', one: 'entry', hint: 'Added to or taken from the salary every month, for example house rent, tax or provident fund', table: 'salary_components', permission: 'hr.salaries.edit', feature: 'payroll', ordered: true,
    fields: r => [
      { ...NAME, wide: true, placeholder: 'For example House rent' },
      { key: 'kind', label: 'Effect', type: 'choice', options: [['EARNING', 'Added to the pay'], ['DEDUCTION', 'Taken from the pay']] },
      { key: 'method', label: 'How much', type: 'choice', options: [['FIXED', 'Fixed amount'], ['PERCENT', 'Share of the salary']] },
      r.method === 'PERCENT' ? { key: 'amount', label: 'Share', type: 'number', step: 0.01, max: 100, unit: '%', required: true } : { key: 'amount', label: 'Amount', type: 'number', money: true, required: true },
      { key: 'applies_to', label: 'For whom', type: 'choice', options: [['ALL', 'Everyone'], ['SELECTED', 'Only people it is added to']], hint: 'It can be added to a person, with their own amount, on the staff record' }, ACTIVE
    ],
    blank: () => ({ label: '', kind: 'EARNING', method: 'FIXED', amount: '', applies_to: 'ALL', active: true }), name: r => r.label,
    line: r => `${r.kind === 'DEDUCTION' ? 'minus' : 'plus'} ${r.method === 'PERCENT' ? `${Number(r.amount)} % of the salary` : money(r.amount)} · ${r.applies_to === 'ALL' ? 'everyone' : 'selected people'}`, newId: () => `SC-${Date.now().toString(36).toUpperCase()}`
  },
  dropdown('PAYMENT_METHOD', 'payment-methods', 'Ways to pay', 'fa-money-check', 'Pay', 'way to pay', 'Offered when salaries are paid', { feature: 'payroll' }),
  dropdown('ASSET_CATEGORY', 'asset-categories', 'Asset categories', 'fa-cube', 'Assets', 'category', 'Groups in the asset register, each with its own stock reminder and loss of value', {
    feature: 'assets',
    fields: () => [
      { ...NAME, wide: true },
      { key: 'min_stock', label: 'Remind when this many or fewer are in stock', type: 'number', max: 100000, hint: 'Empty: no reminder' },
      { key: 'depreciation', label: 'Loses value each year', type: 'number', step: 0.1, max: 100, unit: '%', hint: 'Used for new assets of this category. Empty: the number from Settings' }, ACTIVE
    ],
    blank: () => ({ category: 'ASSET_CATEGORY', label: '', min_stock: '', depreciation: '', active: true, color: 'slate' }),
    line: r => [filled(r.min_stock) && `reminder at ${r.min_stock} in stock`, filled(r.depreciation) && `loses ${Number(r.depreciation)} % a year`].filter(Boolean).join(' · ')
  }),
  dropdown('LOCATION', 'locations', 'Locations', 'fa-location-dot', 'Assets', 'location', 'Suggested as the place of an asset', { feature: 'assets' }),
  dropdown('BUDGET_CATEGORY', 'budget-categories', 'Kinds of budget', 'fa-wallet', 'Assets', 'kind', 'Offered when a budget is added', { feature: 'purchasing' }),
  dropdown('ISSUE_TYPE', 'issue-types', 'Kinds of fault', 'fa-screwdriver-wrench', 'Assets', 'kind', 'Offered on maintenance tickets', { feature: 'maintenance' }),
  { ...ownFields('items', 'asset-fields', 'Own asset fields', 'Assets', 'Extra details you want to keep about assets'), feature: 'assets' }
];

const EntryForm: React.FC<{ def: ListDef; row: any; onSaved: () => void; onClose: () => void }> = ({ def, row, onSaved, onClose }) => {
  const isNew = !row.id;
  const [f, setF] = useState<any>(() => ({ ...row, ...(def.id === 'holidays' ? { date: toYmd(row.date) } : {}) }));
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (isNew) await apiService.create(def.table, { ...f, id: def.newId?.(f) });
      else {
        const patch: any = onlyChanges(row, f);
        // Where records store the name itself, renaming the entry renames it there too.
        if (def.table === 'lookup_options' && 'label' in patch && row.value === row.label) patch.value = patch.label;
        if (Object.keys(patch).length) await apiService.update(def.table, row.id, patch);
      }
      toast.success('Saved');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save', { duration: 6000 }); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={isNew ? `New ${def.one}` : def.name(row)} onClose={onClose}>
      <form onSubmit={save} className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">{def.fields(f).map(d => <FormField key={d.key} def={d} value={f[d.key]} onChange={v => setF((p: any) => ({ ...p, [d.key]: v }))} />)}</div>
        <div className="flex justify-end gap-3 pt-5 border-t border-slate-200"><Button tone="secondary" onClick={onClose}>Cancel</Button><Button type="submit" icon="fa-save" busy={busy}>Save</Button></div>
      </form>
    </Modal>
  );
};

/** Rows of one list, with adding, editing, ordering and deleting. */
const ListEditor: React.FC<{ def: ListDef }> = ({ def }) => {
  const [all, setAll] = useState<any[] | null>(null);
  const [edit, setEdit] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [facet, setFacet] = useState(def.facet?.first() || '');
  const [failed, setFailed] = useState('');
  const load = useCallback(async () => {
    try { setAll((await apiService.get<any>(def.table)).filter(r => !def.only || def.only(r))); setFailed(''); }
    catch (e: any) { setFailed(e.message || 'Could not load the list'); }
  }, [def]);
  useEffect(() => { load(); }, [load]);
  const facets = useMemo(() => (def.facet ? Array.from(new Set([def.facet.first(), ...(all || []).map(def.facet.of)])).filter(Boolean).sort() : []), [all, def]);
  if (failed && !all) return <Notice tone="danger" action={<Button size="sm" onClick={load}>Try again</Button>}>{failed}</Notice>;
  if (!all) return <PageSkeleton />;

  const rows = all.filter(r => (!def.facet || !facet || !def.facet.of(r) || def.facet.of(r) === facet) && matchesSearch(search, [def.name(r), def.line?.(r)]));
  const done = async () => { setEdit(null); await load(); listsChanged(); };
  const move = async (i: number, by: number) => {
    const next = [...all];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setAll(next);                                             // show it at once
    try { await Promise.all(next.map((r, n) => (Number(r.sort_order) === (n + 1) * 10 ? null : apiService.update(def.table, r.id, { sort_order: (n + 1) * 10 })))); }
    catch (e: any) { toast.error(e.message || 'Could not change the order'); }
    done();
  };
  const remove = async (r: any) => {
    if (!await confirmDialog({ title: `Delete "${def.name(r)}"?`, body: 'Entries that are already used cannot be deleted, only switched off.', tone: 'danger', confirmLabel: 'Delete' })) return;
    try { await apiService.genericDelete(def.table, r.id); toast.success('Deleted'); done(); }
    catch (e: any) { toast.error(e.message || 'Could not delete', { duration: 8000 }); }
  };

  return (
    <Card flush icon={def.icon} title={<span className="flex flex-col"><span>{def.title}</span><span className="text-xs font-normal text-slate-500">{def.hint}</span></span>} actions={<Button icon="fa-plus" onClick={() => setEdit(def.blank())}>Add</Button>}>
      {(all.length > 12 || facets.length > 1) && (
        <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap gap-3">
          {all.length > 12 && <SearchBox value={search} onChange={setSearch} />}
          {facets.length > 1 && <select aria-label={def.facet!.label} className={`${inputCls} sm:w-auto`} value={facet} onChange={e => setFacet(e.target.value)}><option value="">All years</option>{facets.map(y => <option key={y} value={y}>{y}</option>)}</select>}
        </div>
      )}
      {!rows.length ? <EmptyState icon={def.icon} title={all.length ? 'Nothing matches' : 'Nothing here yet'} action={!all.length && <Button icon="fa-plus" onClick={() => setEdit(def.blank())}>Add the first {def.one}</Button>} /> : (
        <ul className="divide-y divide-slate-100">
          {rows.map(r => {
            const i = all.indexOf(r), name = def.name(r);
            return (
              <li key={r.id} className="px-5 py-3 flex items-center gap-4">
                {def.ordered && !search && (
                  <div className="flex flex-col -my-1 shrink-0">
                    {[-1, 1].map(by => <button key={by} type="button" disabled={by < 0 ? i === 0 : i === all.length - 1} aria-label={`Move ${name} ${by < 0 ? 'up' : 'down'}`} onClick={() => move(i, by)} className="w-7 h-5 text-slate-500 hover:text-primary-700 disabled:opacity-25"><i className={`fas ${by < 0 ? 'fa-chevron-up' : 'fa-chevron-down'} text-[10px]`} aria-hidden="true"></i></button>)}
                  </div>
                )}
                {def.fields(r).some(f => f.type === 'colour') && <span className={`w-3 h-3 rounded-full shrink-0 bg-${r.color || 'slate'}-500`} aria-hidden="true"></span>}
                <div className="flex-1 min-w-0"><p className={`text-sm font-semibold ${r.active === false ? 'text-slate-500' : 'text-slate-800'}`}>{name}</p>{def.line && <p className="text-xs text-slate-500 truncate">{def.line(r)}</p>}</div>
                {r.active === false && <StatusBadge status="OFF" />}
                <IconButton icon="fa-pen" label={`Edit ${name}`} onClick={() => setEdit(r)} />
                <IconButton icon="fa-trash-alt" label={`Delete ${name}`} tone="danger" onClick={() => remove(r)} />
              </li>
            );
          })}
        </ul>
      )}
      {edit && <EntryForm key={edit.id || 'new'} def={def} row={edit} onSaved={done} onClose={() => setEdit(null)} />}
    </Card>
  );
};

const Lists: React.FC<{ sub?: string }> = ({ sub: section }) => {
  const mine = LISTS.filter(l => can(l.permission) && feature(l.feature));
  const here = mine.find(l => l.id === section) || mine[0];
  if (!here) return null;
  return (
    <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] gap-6 items-start">
      <div className="mb-5 lg:mb-0"><SectionNav label="Lists" sections={mine} value={here.id} onChange={id => go('lists', id)} /></div>
      <div className="min-w-0 max-w-4xl"><ListEditor key={here.id} def={here} /></div>
    </div>
  );
};
export default Lists;

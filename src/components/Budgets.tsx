import React, { useState } from 'react';
import { InventoryItem, PersonalBudget } from '../types.ts';
import { formatDate, monthLabel, toYmd } from '../lib/dates.ts';
import { labelOf, optionsOf } from '../lib/lists.ts';
import { can } from '../lib/permissions.ts';
import { go, useOpened } from '../lib/route.ts';
import { settingsNow } from '../lib/settings.ts';
import { useLists, useRemove, useSave } from '../lib/store.tsx';
import { matchesSearch, plural } from '../lib/text.ts';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, EmptyState, Field, Menu, PageActions, Row, RowList, SearchBox, Stat, StatusBadge, SubmitButton, TableWrap, inputCls, money, usePaged, useSorted } from './ui.tsx';

const PERIODS: [NonNullable<PersonalBudget['frequency']>, string][] = [['ANNUAL', 'Every year'], ['MONTHLY', 'Every month'], ['ONE-TIME', 'Once']];
const used = (b: PersonalBudget) => (Number(b.total_limit) > 0 ? (Number(b.spent_amount) || 0) / Number(b.total_limit) : 0);
const left = (b: PersonalBudget) => Number(b.total_limit || 0) - Number(b.spent_amount || 0);
const state = (b: PersonalBudget): [string, string] => (used(b) > 1 ? ['Over the limit', 'FAULTY'] : used(b) > 0.8 ? ['Almost used up', 'PENDING'] : ['Fine', 'ACTIVE']);
const period = (b: PersonalBudget) => (!b.period_from ? 'In total' : b.frequency === 'MONTHLY' ? monthLabel(b.period_from.slice(0, 7)) : `${formatDate(b.period_from)} – ${formatDate(b.period_to)}`);
/** How much of a limit is used. The numbers stand beside it, so it is only a picture for the eye. `plain`: being full is fine. */
export const Meter: React.FC<{ part: number; plain?: boolean }> = ({ part, plain }) => (
  <span className="block h-2 w-full min-w-24 rounded-full bg-slate-200 overflow-hidden" aria-hidden="true"><span className={`block h-full rounded-full ${plain ? 'bg-primary-600' : part > 1 ? 'bg-rose-600' : part > 0.8 ? 'bg-amber-500' : 'bg-primary-600'}`} style={{ width: `${Math.min(100, Math.max(0, part * 100))}%` }}></span></span>
);

const BudgetForm: React.FC<{ budget?: PersonalBudget; onClose: () => void }> = ({ budget: b, onClose }) => {
  const { departments } = useLists('departments');
  const [f, setF] = useState<any>({ person_name: b?.person_name || '', total_limit: b ? Number(b.total_limit) : '', category: b?.category || optionsOf('BUDGET_CATEGORY')[0]?.[0] || '', frequency: b?.frequency || 'ANNUAL', department_id: b?.department_id || '', notes: b?.notes || '' });
  const [save, busy] = useSave('budgets'), set = (k: string) => (v: any) => setF({ ...f, [k]: v });
  return (
    <Modal title={b ? 'Edit budget' : 'New budget'} onClose={onClose}>
      <form onSubmit={async e => { e.preventDefault(); if (await save(b, { ...f, person_name: f.person_name.trim(), total_limit: Number(f.total_limit) || 0, department_id: f.department_id || null, category: f.category || null })) onClose(); }} className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <FormField def={{ key: 'person_name', label: 'Name', type: 'text', required: true, max: 100, placeholder: 'e.g. IT equipment' }} value={f.person_name} onChange={set('person_name')} />
          <Field label="Kind"><select className={inputCls} value={f.category} onChange={e => set('category')(e.target.value)}><option value="">None</option>{optionsOf('BUDGET_CATEGORY', b?.category).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <FormField def={{ key: 'total_limit', label: 'Limit', type: 'number', money: true, required: true }} value={f.total_limit} onChange={set('total_limit')} />
          <Field label="Starts again" hint={f.frequency === 'ANNUAL' ? 'The first month of the year is set under Settings, Assets' : undefined}><select className={inputCls} value={f.frequency} onChange={e => set('frequency')(e.target.value)}>{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Department"><select className={inputCls} value={f.department_id} onChange={e => set('department_id')(e.target.value)}><option value="">All</option>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          <FormField def={{ key: 'notes', label: 'Notes', type: 'area', rows: 2, max: 2000 }} value={f.notes} onChange={set('notes')} />
        </div>
        <SubmitButton busy={busy} icon="fa-check">Save</SubmitButton>
      </form>
    </Modal>
  );
};

const Charged: React.FC<{ budget: PersonalBudget; items: InventoryItem[]; onClose: () => void }> = ({ budget: b, items, onClose }) => {
  const [all, setAll] = useState(false), mine = items.filter(i => i.budget_id === b.id && !i.is_kit).sort((x, y) => String(y.purchaseDate || '').localeCompare(String(x.purchaseDate || '')));
  const now = mine.filter(i => !b.period_from || (toYmd(i.purchaseDate) >= b.period_from && toYmd(i.purchaseDate) <= String(b.period_to))), shown = all ? mine : now;
  return (
    <Modal title={b.person_name} onClose={onClose}>
      <div className="space-y-5">
        <div className="grid grid-cols-3 gap-3"><Stat label="Limit" value={money(b.total_limit)} /><Stat label="Spent" value={money(b.spent_amount)} hint={period(b)} /><Stat label="Left" value={money(left(b))} /></div>
        {b.period_from && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="w-4 h-4 accent-primary-600" checked={all} onChange={e => setAll(e.target.checked)} />Show earlier purchases too ({money(b.spent_total)} in total)</label>}
        {shown.length ? <RowList>{shown.map(i => <Row key={i.id} title={i.name} sub={[i.id, formatDate(i.purchaseDate), i.supplier].filter(Boolean).join(' · ')}><span className="text-sm font-semibold text-slate-800">{money(i.cost)}</span>{can('inv.view') && <Button size="sm" tone="secondary" onClick={() => { onClose(); setTimeout(() => go('items', i.id)); }}>Open</Button>}</Row>)}</RowList>
          : <EmptyState icon="fa-receipt" title="Nothing was bought from this budget" hint={mine.length ? 'In this period. Earlier purchases can be shown above.' : 'Choose the budget when you record a purchase.'} />}
      </div>
    </Modal>
  );
};

/** Limits for buying. What was spent is counted from the assets charged to each budget. */
const Budgets: React.FC<{ sub?: string }> = ({ sub }) => {
  const { budgets, items, departments, ready } = useLists('budgets', 'items', 'departments'), remove = useRemove('budgets');
  const [search, setSearch] = useState(''), [form, setForm] = useState<{ budget?: PersonalBudget } | null>(null), [open, setOpen] = useState<PersonalBudget | null>(null);
  const dept = (b: PersonalBudget) => departments.find(d => d.id === b.department_id)?.name || '', manage = can('inv.budget');
  const { rows, th } = useSorted(budgets.filter(b => matchesSearch(search, [b.person_name, labelOf('BUDGET_CATEGORY', b.category), dept(b), b.notes])), (b, k) => (k === 'left' ? left(b) : k === 'department' ? dept(b) : ['total_limit', 'spent_amount'].includes(k) ? Number((b as any)[k]) || 0 : (b as any)[k]), 'person_name'), paged = usePaged(rows);
  useOpened(sub, s => { if (s === 'new' && manage) setForm({}); }, ready);
  if (!ready) return <PageSkeleton />;
  const over = budgets.filter(b => used(b) > 1).length;
  return (
    <div className="space-y-5">
      {manage && <PageActions><Button icon="fa-plus" onClick={() => setForm({})}>New budget</Button><Menu label="More" items={[{ label: 'Kinds of budget', icon: 'fa-gear', hidden: !can('system.lists'), onClick: () => go('lists', 'budget-categories') }, { label: 'Rules', icon: 'fa-sliders', hidden: !can('system.settings'), onClick: () => go('settings', 'assets') }]} /></PageActions>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Limits together" value={money(budgets.reduce((s, b) => s + (Number(b.total_limit) || 0), 0))} /><Stat label="Spent" value={money(budgets.reduce((s, b) => s + (Number(b.spent_amount) || 0), 0))} hint="In the present period of each" />
        <Stat label="Left" value={money(budgets.reduce((s, b) => s + Math.max(0, left(b)), 0))} /><Stat label="Over the limit" value={over} hint={settingsNow().budget_over === 'BLOCK' ? 'Purchases over a limit are refused' : 'Purchases over a limit give a warning'} />
      </div>
      {budgets.length > 5 && <SearchBox value={search} onChange={setSearch} label="Search budgets" />}
      <Card flush>
        <TableWrap label="Budgets">
          <table className="data-table">
            <thead><tr>{th('person_name', 'Budget')}{th('department', 'Department')}{th('period_from', 'Period')}{th('total_limit', 'Limit', 'num')}{th('spent_amount', 'Spent', 'num')}{th('left', 'Left', 'num')}<th>State</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(b => { const [word, tone] = state(b); return (
                <tr key={b.id}>
                  <td><button type="button" onClick={() => setOpen(b)} className="text-left font-semibold text-slate-800 hover:text-primary-700">{b.person_name}</button><span className="block text-xs text-slate-500">{b.category ? labelOf('BUDGET_CATEGORY', b.category) : ''}</span></td>
                  <td>{dept(b) || 'All'}</td><td className="whitespace-nowrap">{period(b)}</td><td className="num">{money(b.total_limit)}</td>
                  <td className="num"><span className="block">{money(b.spent_amount)}</span><Meter part={used(b)} /></td><td className={`num ${left(b) < 0 ? 'text-rose-700 font-semibold' : ''}`}>{money(left(b))}</td><td><StatusBadge status={tone} label={word} /></td>
                  <td className="text-right">{manage && <Menu label={`Actions for ${b.person_name}`} items={[
                    { label: 'What was bought', icon: 'fa-receipt', onClick: () => setOpen(b) }, { label: 'Edit', icon: 'fa-pen', onClick: () => setForm({ budget: b }) },
                    { label: 'Delete', icon: 'fa-trash', tone: 'danger', divider: true, onClick: () => { const n = items.filter(i => i.budget_id === b.id).length; remove(b.id, `the budget ${b.person_name}`, n ? `${plural(n, 'asset')} charged to it stay in the register, without a budget.` : undefined); } }
                  ]} />}</td>
                </tr>); })}
              {!rows.length && <EmptyRow span={8} icon="fa-wallet" title={budgets.length ? 'Nothing found' : 'No budgets yet'} hint={budgets.length ? undefined : 'Set a limit, and charge purchases to it. You see at once what is left.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {form && <BudgetForm budget={form.budget} onClose={() => setForm(null)} />}
      {open && <Charged budget={open} items={items} onClose={() => setOpen(null)} />}
    </div>
  );
};
export default Budgets;

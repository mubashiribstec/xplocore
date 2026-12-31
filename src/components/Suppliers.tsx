import React, { useMemo, useState } from 'react';
import { ItemStatus, Supplier } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { useOpened } from '../lib/route.ts';
import { failed, useLists, useRemove, useSave, useStore } from '../lib/store.tsx';
import { matchesSearch, plural } from '../lib/text.ts';
import { FormField } from './FieldControl.tsx';
import ImportDialog from './ImportDialog.tsx';
import Modal from './Modal.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, FieldGroup, Menu, PageActions, SearchBox, SubmitButton, TableWrap, usePaged, useSorted } from './ui.tsx';

const SupplierForm: React.FC<{ supplier?: Supplier; onClose: () => void }> = ({ supplier: s, onClose }) => {
  const [f, setF] = useState<any>({ name: s?.name || '', contact_person: s?.contact_person || '', email: s?.email || '', phone: s?.phone || '', address: s?.address || '', category: s?.category || '', rating: Number(s?.rating) || 0 });
  const [save, busy] = useSave('suppliers'), set = (k: string) => (v: any) => setF({ ...f, [k]: v });
  return (
    <Modal title={s ? 'Edit supplier' : 'New supplier'} onClose={onClose}>
      <form onSubmit={async e => { e.preventDefault(); if (await save(s, { ...f, name: f.name.trim() })) onClose(); }} className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <FormField def={{ key: 'name', label: 'Company', type: 'text', required: true, max: 100 }} value={f.name} onChange={set('name')} />
          <FormField def={{ key: 'category', label: 'Sells', type: 'text', max: 100, placeholder: 'e.g. computers' }} value={f.category} onChange={set('category')} />
          <FormField def={{ key: 'contact_person', label: 'Contact person', type: 'text', max: 100 }} value={f.contact_person} onChange={set('contact_person')} />
          <FormField def={{ key: 'phone', label: 'Phone', type: 'text', max: 50 }} value={f.phone} onChange={set('phone')} />
          <FormField def={{ key: 'email', label: 'E-mail', type: 'email', max: 255 }} value={f.email} onChange={set('email')} />
          <FieldGroup label="How good are they?"><div className="flex gap-1">{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" aria-label={plural(n, 'star')} aria-pressed={f.rating === n} onClick={() => set('rating')(f.rating === n ? 0 : n)} className={`w-9 h-9 text-lg ${n <= f.rating ? 'text-amber-500' : 'text-slate-300 hover:text-amber-300'}`}><i className="fas fa-star" aria-hidden="true"></i></button>)}</div></FieldGroup>
          <FormField def={{ key: 'address', label: 'Address', type: 'area', rows: 2, max: 2000 }} value={f.address} onChange={set('address')} />
        </div>
        <SubmitButton busy={busy} icon="fa-check">Save</SubmitButton>
      </form>
    </Modal>
  );
};

const Suppliers: React.FC<{ sub?: string }> = ({ sub }) => {
  const { suppliers, items, ready } = useLists('suppliers', 'items'), { changed } = useStore(), remove = useRemove('suppliers');
  const [search, setSearch] = useState(''), [form, setForm] = useState<{ supplier?: Supplier } | null>(null), [importing, setImporting] = useState(false), manage = can('sys.suppliers'), assets = can('inv.view');
  const bought = useMemo(() => { const m = new Map<string, { n: number; order: number }>(); for (const i of items) if (i.supplier) { const x = m.get(i.supplier) || { n: 0, order: 0 }; x.n++; if (i.status === ItemStatus.PURCHASED) x.order++; m.set(i.supplier, x); } return m; }, [items]);
  const { rows, th } = useSorted(suppliers.filter(s => matchesSearch(search, [s.name, s.contact_person, s.email, s.phone, s.category, s.address])), (s, k) => (k === 'bought' ? bought.get(s.name)?.n || 0 : (s as any)[k]), 'name'), paged = usePaged(rows);
  useOpened(sub, s => { if (manage) setForm({ supplier: s === 'new' ? undefined : suppliers.find(x => String(x.id) === s) }); }, ready);
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      <PageActions>
        {manage && <Button icon="fa-plus" onClick={() => setForm({})}>New supplier</Button>}
        <Menu label="More" items={[{ label: 'Import from Excel or CSV', icon: 'fa-file-import', hidden: !(manage && can('data.import')), onClick: () => setImporting(true) }, { label: 'Export as CSV', icon: 'fa-file-csv', hidden: !can('data.export'), onClick: () => { apiService.exportCsv('suppliers').catch(failed); } }]} />
      </PageActions>
      <SearchBox value={search} onChange={setSearch} label="Search suppliers" placeholder="Company, person, phone…" />
      <Card flush>
        <TableWrap label="Suppliers">
          <table className="data-table">
            <thead><tr>{th('name', 'Company')}{th('contact_person', 'Contact')}<th>Phone and e-mail</th>{th('rating', 'Rating')}{assets && th('bought', 'Assets', 'num')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(s => (
                <tr key={s.id}>
                  <td><span className="font-semibold text-slate-800">{s.name}</span>{s.category && <span className="block text-xs text-slate-500">{s.category}</span>}</td><td>{s.contact_person || '—'}</td>
                  <td>{s.phone && <a className="block text-primary-700 hover:underline" href={`tel:${s.phone}`}>{s.phone}</a>}{s.email && <a className="block text-primary-700 hover:underline break-all" href={`mailto:${s.email}`}>{s.email}</a>}{!s.phone && !s.email && '—'}</td>
                  <td>{Number(s.rating) ? <span className="whitespace-nowrap text-xs" role="img" aria-label={`${s.rating} of 5`}>{[1, 2, 3, 4, 5].map(n => <i key={n} className={`fas fa-star ${n <= Number(s.rating) ? 'text-amber-500' : 'text-slate-200'}`} aria-hidden="true"></i>)}</span> : '—'}</td>
                  {assets && <td className="num">{bought.get(s.name)?.n || '—'}{!!bought.get(s.name)?.order && <span className="block text-xs text-slate-500">{bought.get(s.name)!.order} on order</span>}</td>}
                  <td className="text-right">{manage && <Menu label={`Actions for ${s.name}`} items={[{ label: 'Edit', icon: 'fa-pen', onClick: () => setForm({ supplier: s }) }, { label: 'Delete', icon: 'fa-trash', tone: 'danger', divider: true, onClick: () => { const n = bought.get(s.name)?.n; remove(s.id, s.name, n ? `${plural(n, 'asset')} from this supplier stay, without the name.` : undefined); } }]} />}</td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={6} icon="fa-truck-field" title={suppliers.length ? 'Nothing found' : 'No suppliers yet'} hint={suppliers.length ? undefined : 'Add the companies you buy from. They can then be chosen for orders and licences.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {form && <SupplierForm supplier={form.supplier} onClose={() => setForm(null)} />}
      {importing && <ImportDialog module="suppliers" title="Import suppliers" onClose={() => setImporting(false)} onDone={() => { changed('suppliers'); }} />}
    </div>
  );
};
export default Suppliers;

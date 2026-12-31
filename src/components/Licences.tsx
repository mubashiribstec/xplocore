import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { License, LicenseSeat } from '../types.ts';
import { apiService } from '../api.ts';
import { addDaysYmd, formatDate, todayYmd, toYmd } from '../lib/dates.ts';
import { useOpened } from '../lib/route.ts';
import { can } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { failed, useLists, useRemove, useSave, useStore } from '../lib/store.tsx';
import { matchesSearch, plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { Meter } from './Budgets.tsx';
import { FormField } from './FieldControl.tsx';
import Modal from './Modal.tsx';
import { PersonPicker } from './Picker.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyRow, EmptyState, Field, IconButton, Menu, Notice, PageActions, Row, RowList, SearchBox, Stat, StatusBadge, SubmitButton, TableWrap, inputCls, money, usePaged, useSorted } from './ui.tsx';

const ended = (l: License) => !!l.expiryDate && toYmd(l.expiryDate) < todayYmd();
const soon = (l: License) => !!l.expiryDate && !ended(l) && toYmd(l.expiryDate) <= addDaysYmd(todayYmd(), Number(settingsNow().warranty_notice_days) || 30);

const LicenceForm: React.FC<{ licence?: License; onClose: () => void }> = ({ licence: l, onClose }) => {
  const { suppliers } = useLists('suppliers'), [f, setF] = useState<any>({ softwareName: l?.softwareName || '', keyString: l?.keyString || '', seatsTotal: l?.seatsTotal ?? 1, seatsUsed: l?.seatsUsed ?? 0, expiryDate: toYmd(l?.expiryDate), supplier: l?.supplier || '', cost: Number(l?.cost) || '' });
  const [save, busy] = useSave('licenses'), set = (k: string) => (v: any) => setF({ ...f, [k]: v });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await save(l, { ...f, softwareName: f.softwareName.trim(), keyString: f.keyString.trim(), seatsTotal: Number(f.seatsTotal) || 0, seatsUsed: Number(f.seatsUsed) || 0, cost: Number(f.cost) || 0, expiryDate: f.expiryDate || null, supplier: f.supplier || null })) onClose();
  };
  return (
    <Modal title={l ? 'Edit licence' : 'New licence'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <FormField def={{ key: 'softwareName', label: 'Software', type: 'text', required: true, max: 255, wide: true }} value={f.softwareName} onChange={set('softwareName')} />
          <FormField def={{ key: 'keyString', label: 'Key or account', type: 'text', max: 255, wide: true, hint: 'Only people with access to this page can see it' }} value={f.keyString} onChange={set('keyString')} />
          <FormField def={{ key: 'seatsTotal', label: 'Seats bought', type: 'number', max: 1000000 }} value={f.seatsTotal} onChange={set('seatsTotal')} />
          {l?.seats_named ? <Field label="Seats in use" hint="Counted from the names"><input readOnly disabled className={inputCls} value={l.seatsUsed} /></Field> : <FormField def={{ key: 'seatsUsed', label: 'Seats in use', type: 'number', max: 1000000, hint: 'Or write down who has a seat, then it is counted' }} value={f.seatsUsed} onChange={set('seatsUsed')} />}
          <FormField def={{ key: 'expiryDate', label: 'Valid until', type: 'date', hint: 'Empty: does not end' }} value={f.expiryDate} onChange={set('expiryDate')} />
          <FormField def={{ key: 'cost', label: 'Price', type: 'number', money: true }} value={f.cost} onChange={set('cost')} />
          <Field label="Supplier"><select className={inputCls} value={f.supplier} onChange={e => set('supplier')(e.target.value)}><option value="">None</option>{f.supplier && !suppliers.some(s => s.name === f.supplier) && <option value={f.supplier}>{f.supplier}</option>}{suppliers.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}</select></Field>
        </div>
        <SubmitButton busy={busy} icon="fa-check">Save</SubmitButton>
      </form>
    </Modal>
  );
};

/** Who uses the software. */
const Seats: React.FC<{ licence: License; onClose: () => void }> = ({ licence: l, onClose }) => {
  const { people, licenses } = useLists('people', 'licenses'), { changed } = useStore(), now = licenses.find(x => x.id === l.id) || l;
  const [seats, setSeats] = useState<LicenseSeat[] | null>(null), [who, setWho] = useState({ id: '', text: '' }), [note, setNote] = useState('');
  const load = useCallback(() => apiService.getSeats(l.id).then(setSeats).catch(e => { setSeats([]); failed(e); }), [l.id]);
  useEffect(() => { load(); }, [load]);
  const [run, busy] = useAsyncAction(async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); setWho({ id: '', text: '' }); setNote(''); await Promise.all([load(), changed('licenses')]); } catch (e) { failed(e); } });
  const free = Number(now.seatsTotal) - (seats?.length || 0), gone = seats?.filter(s => s.employee_id && !s.is_active) || [];
  return (
    <Modal title={`Who uses ${l.softwareName}`} onClose={onClose}>
      <div className="space-y-5">
        <p className="text-sm text-slate-600">{plural(seats?.length || 0, 'seat')} given out{Number(now.seatsTotal) ? ` of ${now.seatsTotal}` : ''}.</p>
        {gone.length > 0 && <Notice tone="warning">{gone.length === 1 ? `${gone[0].person_name} has left the company, so this seat can be used by somebody else.` : `${gone.length} seats belong to people who have left. They can be used by somebody else.`}</Notice>}
        {!seats ? <PageSkeleton /> : seats.length ? <RowList>{seats.map(s => (
          <Row key={s.id} title={s.person_name} sub={[s.department, s.note, `since ${formatDate(s.assigned_at)}`].filter(Boolean).join(' · ')}>{s.employee_id && !s.is_active && <StatusBadge status="INACTIVE" label="Has left" />}<IconButton icon="fa-user-minus" label={`Take the seat from ${s.person_name}`} onClick={() => run(() => apiService.removeSeat(s.id), 'The seat is free')} /></Row>
        ))}</RowList> : <EmptyState icon="fa-user-tag" title="No names yet" hint="Write down who has a seat, so it can be taken back when they leave." />}
        {(free > 0 || !Number(now.seatsTotal)) && (
          <form onSubmit={e => { e.preventDefault(); run(() => apiService.addSeat(l.id, who.id ? { employee_id: who.id, note } : { person_name: who.text, note }), 'Seat given'); }} className="p-4 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-4 items-end">
            <PersonPicker label="Give a seat to" people={people} value={who.id} text={who.text} free required onChange={(id, text) => setWho({ id, text })} placeholder="Name" /><Field label="Note"><input maxLength={255} className={inputCls} value={note} placeholder="e.g. account name" onChange={e => setNote(e.target.value)} /></Field>
            <Button type="submit" busy={busy} icon="fa-plus" disabled={!who.id && !who.text}>Add</Button>
          </form>
        )}
      </div>
    </Modal>
  );
};

/** The key stays hidden until somebody asks for it. */
const Key: React.FC<{ value?: string }> = ({ value }) => {
  const [show, setShow] = useState(false);
  if (!value) return <>—</>;
  return <span className="inline-flex items-center gap-1 font-mono text-xs"><span className="max-w-48 truncate">{show ? value : '••••••••'}</span><IconButton icon={show ? 'fa-eye-slash' : 'fa-eye'} label={show ? 'Hide the key' : 'Show the key'} onClick={() => setShow(!show)} />{show && <IconButton icon="fa-copy" label="Copy the key" onClick={() => { navigator.clipboard.writeText(value).then(() => toast.success('Copied')).catch(() => toast.error('Could not copy')); }} />}</span>;
};

const Licences: React.FC<{ sub?: string }> = ({ sub }) => {
  const { licenses, ready } = useLists('licenses'), remove = useRemove('licenses');
  const [show, setShow] = useState<'' | 'ended' | 'soon' | 'left'>(''), [search, setSearch] = useState(''), [form, setForm] = useState<{ licence?: License } | null>(null), [seats, setSeats] = useState<License | null>(null);
  const fits = { '': () => true, ended, soon, left: (l: License) => !!l.seats_left };
  const { rows, th } = useSorted(licenses.filter(l => fits[show](l) && matchesSearch(search, [l.softwareName, l.supplier])), (l, k) => (k === 'cost' ? Number(l.cost) || 0 : (l as any)[k]), 'softwareName'), paged = usePaged(rows);
  useOpened(sub, s => { setForm({ licence: s === 'new' ? undefined : licenses.find(x => String(x.id) === s) }); }, ready);
  if (!ready) return <PageSkeleton />;
  const stat = (k: typeof show, label: string, hint?: string) => <Stat label={label} value={licenses.filter(l => fits[k](l)).length} hint={hint} active={show === k && !!k} onClick={() => setShow(show === k ? '' : k)} />;
  return (
    <div className="space-y-5">
      <PageActions><Button icon="fa-plus" onClick={() => setForm({})}>New licence</Button>{can('data.export') && <Menu label="More" items={[{ label: 'Export as CSV', icon: 'fa-file-csv', onClick: () => { apiService.exportCsv('licenses').catch(failed); } }]} />}</PageActions>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat label="Licences" value={licenses.length} hint={`${money(licenses.reduce((s, l) => s + (Number(l.cost) || 0), 0))} together`} />{stat('soon', 'End soon')}{stat('ended', 'Ended')}{stat('left', 'Seats of people who left')}</div>
      <SearchBox value={search} onChange={setSearch} label="Search licences" placeholder="Software or supplier…" />
      <Card flush>
        <TableWrap label="Software licences">
          <table className="data-table">
            <thead><tr>{th('softwareName', 'Software')}{th('seatsUsed', 'Seats in use')}{th('expiryDate', 'Valid until')}<th>Key</th>{th('cost', 'Price', 'num')}<th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {paged.rows.map(l => (
                <tr key={l.id}>
                  <td><span className="font-semibold text-slate-800">{l.softwareName}</span>{l.supplier && <span className="block text-xs text-slate-500">{l.supplier}</span>}</td>
                  <td><button type="button" onClick={() => setSeats(l)} className="text-left hover:text-primary-700"><span className="block mb-1">{l.seatsUsed || 0}{Number(l.seatsTotal) ? ` of ${l.seatsTotal}` : ''}</span>{Number(l.seatsTotal) > 0 && <Meter plain part={(Number(l.seatsUsed) || 0) / Number(l.seatsTotal)} />}{!!l.seats_left && <span className="block text-xs text-amber-800 mt-1">{l.seats_left} of people who left</span>}</button></td>
                  <td className="whitespace-nowrap">{l.expiryDate ? <span className={ended(l) ? 'text-rose-700 font-semibold' : soon(l) ? 'text-amber-800 font-semibold' : ''}>{formatDate(l.expiryDate)}{ended(l) && ' · ended'}</span> : 'No end'}</td><td><Key value={l.keyString} /></td><td className="num">{Number(l.cost) ? money(l.cost) : '—'}</td>
                  <td className="text-right"><Menu label={`Actions for ${l.softwareName}`} items={[{ label: 'Who uses it', icon: 'fa-user-tag', onClick: () => setSeats(l) }, { label: 'Edit', icon: 'fa-pen', onClick: () => setForm({ licence: l }) }, { label: 'Delete', icon: 'fa-trash', tone: 'danger', divider: true, onClick: () => { remove(l.id, l.softwareName); } }]} /></td>
                </tr>
              ))}
              {!rows.length && <EmptyRow span={6} icon="fa-key" title={licenses.length ? 'Nothing found' : 'No licences yet'} hint={licenses.length ? undefined : 'You are reminded before a licence ends.'} />}
            </tbody>
          </table>
        </TableWrap>
        {paged.pager}
      </Card>
      {form && <LicenceForm licence={form.licence} onClose={() => setForm(null)} />}
      {seats && <Seats licence={seats} onClose={() => setSeats(null)} />}
    </div>
  );
};
export default Licences;

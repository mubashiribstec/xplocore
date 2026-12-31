import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Announcement } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, formatDateTime, parseDate, todayYmd, toYmd } from '../lib/dates.ts';
import { useOpened } from '../lib/route.ts';
import { can } from '../lib/permissions.ts';
import { matchesSearch, plural, statusText } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { confirmDialog } from './Confirm.tsx';
import Modal from './Modal.tsx';
import { Button, Card, EmptyState, Field, Menu, Notice, PageActions, SearchBox, SubmitButton, Switch, inputCls, usePaged } from './ui.tsx';

const TYPES = [['UPDATE', 'Update', 'fa-circle-info', 'bg-primary-50 text-primary-700'], ['POLICY', 'Policy', 'fa-scale-balanced', 'bg-rose-50 text-rose-700'], ['EVENT', 'Event', 'fa-calendar-day', 'bg-emerald-50 text-emerald-700'], ['GENERAL', 'General', 'fa-bullhorn', 'bg-slate-100 text-slate-700']] as const;
const typeOf = (v?: string) => TYPES.find(t => t[0] === v) || TYPES[3];
type Form = { id?: string; title: string; body: string; type: string; audience: string; audience_value: string; pinned: boolean; needs_ack: boolean; expires_at: string };
const formOf = (a?: Announcement): Form => ({ id: a?.id, title: a?.title || '', body: a?.body || '', type: a?.type || 'UPDATE', audience: a?.audience || 'ALL', audience_value: a?.audience_value || '', pinned: !!a?.pinned, needs_ack: !!a?.needs_ack, expires_at: toYmd(a?.expires_at) });

/** News for the staff. The server decides who sees what; writers see everything. */
const AnnouncementsBoard: React.FC<{ sub?: string }> = ({ sub: focus }) => {
  const write = can('hr.announce');
  const [items, setItems] = useState<Announcement[] | null>(null);
  const [type, setType] = useState(''), [search, setSearch] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [readers, setReaders] = useState<Announcement | null>(null);
  const [names, setNames] = useState<{ depts: [string, string][]; roles: [string, string][] }>({ depts: [], roles: [] });
  const load = useCallback(() => apiService.getAnnouncements().then(setItems).catch(e => { toast.error(e.message || 'Could not load the announcements'); }), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!write) return;
    Promise.all([apiService.getDepartments().catch(() => []), apiService.getRoles().catch(() => [])]).then(([d, r]) => setNames({ depts: d.map((x): [string, string] => [x.name, x.name]), roles: r.map((x): [string, string] => [x.id, x.label]) }));
  }, [write]);
  const list = useMemo(() => (items || []).filter(a => (!type || a.type === type) && matchesSearch(search, [a.title, a.body, a.posted_by_name]))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || String(b.posted_at || '').localeCompare(String(a.posted_at || ''))), [items, type, search]);
  const paged = usePaged(list, 20), found = !!focus && list.some(a => a.id === focus);
  useEffect(() => { if (found) document.getElementById(`a-${focus}`)?.scrollIntoView({ block: 'center' }); }, [found, focus]);

  useOpened(focus, s => (s === 'new' && write ? setForm(formOf()) : false));
  const act = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); await load(); } catch (e: any) { toast.error(e.message || 'That did not work', { duration: 7000 }); } };
  const remove = async (a: Announcement) => { if (await confirmDialog({ title: 'Delete this announcement?', body: a.title, tone: 'danger', confirmLabel: 'Delete' })) act(() => apiService.del('announcements', a.id), 'Announcement deleted'); };
  const audience = (a: Announcement) => (a.audience === 'DEPT' ? a.audience_value : a.audience === 'ROLE' ? names.roles.find(r => r[0] === a.audience_value)?.[1] || statusText(a.audience_value) : 'Everyone');
  const over = (a: Announcement) => { const d = parseDate(a.expires_at); return !!d && d < new Date(); };

  return (
    <div className="space-y-5 max-w-4xl">
      {write && <PageActions><Button icon="fa-plus" onClick={() => setForm(formOf())}>New announcement</Button></PageActions>}
      {(items?.length || 0) > 3 && (
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox value={search} onChange={setSearch} label="Find an announcement" />
          <select aria-label="Kind" className={`${inputCls} !w-auto`} value={type} onChange={e => setType(e.target.value)}><option value="">All kinds</option>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
      )}
      {items && !list.length && <Card><EmptyState icon="fa-bullhorn" title={search || type ? 'Nothing found' : 'No announcements yet'} hint={write && !search && !type ? 'News and policies for everyone, one department or one role.' : undefined} /></Card>}
      {paged.rows.map(a => {
        const [, label, icon, cls] = typeOf(a.type);
        return (
          <article key={a.id} id={`a-${a.id}`} className={`bg-white rounded-2xl border shadow-sm p-5 ${a.id === focus ? 'border-primary-500 ring-2 ring-primary-200' : 'border-slate-200'} ${over(a) ? 'opacity-75' : ''}`}>
            <div className="flex items-start gap-4">
              <span className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${cls}`}><i className={`fas ${icon}`} aria-hidden="true"></i></span>
              <div className="flex-1 min-w-0">
                <h2 className="font-bold text-slate-800 break-words">{a.pinned && <i className="fas fa-thumbtack text-amber-700 text-xs mr-2" role="img" aria-label="Pinned"></i>}{a.title}</h2>
                <p className="text-xs text-slate-500 mt-0.5">{[label, formatDateTime(a.posted_at), a.posted_by_name, write && `for ${String(audience(a)).toLowerCase() === 'everyone' ? 'everyone' : audience(a)}`, a.expires_at && `${over(a) ? 'ended' : 'until'} ${formatDate(a.expires_at)}`].filter(Boolean).join(' · ')}</p>
                {a.body && <p className="mt-3 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap break-words">{a.body}</p>}
                {a.needs_ack && (
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    {a.acked ? <span className="text-sm font-semibold text-emerald-700"><i className="fas fa-check mr-2" aria-hidden="true"></i>You have confirmed this</span> : !over(a) && <Button size="sm" icon="fa-check" onClick={() => act(() => apiService.confirmAnnouncement(a.id), 'Thank you')}>I have read this</Button>}
                    {write && <Button size="sm" tone="secondary" icon="fa-list-check" onClick={() => setReaders(a)}>Who has read it?</Button>}
                  </div>
                )}
              </div>
              {write && <Menu label={`Actions for ${a.title}`} items={[
                { label: 'Edit', icon: 'fa-pen', onClick: () => setForm(formOf(a)) }, { label: a.pinned ? 'Do not keep on top' : 'Keep on top', icon: 'fa-thumbtack', onClick: () => act(() => apiService.update('announcements', a.id, { pinned: !a.pinned }), 'Saved') },
                { label: 'Delete', icon: 'fa-trash', tone: 'danger', onClick: () => remove(a) }
              ]} />}
            </div>
          </article>
        );
      })}
      {paged.pager}
      {form && <AnnouncementForm start={form} depts={names.depts} roles={names.roles} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
      {readers && <Readers announcement={readers} onClose={() => setReaders(null)} />}
    </div>
  );
};

const AnnouncementForm: React.FC<{ start: Form; depts: [string, string][]; roles: [string, string][]; onClose: () => void; onSaved: () => void }> = ({ start, depts, roles, onClose, onSaved }) => {
  const [f, setF] = useState(start);
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const { id, ...rest } = f, body = { ...rest, title: f.title.trim(), audience_value: f.audience === 'ALL' ? null : f.audience_value, expires_at: f.expires_at || null };
    try {
      if (id) await apiService.update('announcements', id, body); else await apiService.create('announcements', body);
      toast.success(id ? 'Announcement saved' : 'Announcement posted');
      onSaved();
    } catch (err: any) { toast.error(err.message || 'Could not save', { duration: 7000 }); }
  });
  return (
    <Modal title={f.id ? 'Edit announcement' : 'New announcement'} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <Field label="Title"><input required maxLength={255} className={inputCls} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Text"><textarea rows={7} className={inputCls} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} /></Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <Field label="Kind"><select className={inputCls} value={f.type} onChange={e => setF({ ...f, type: e.target.value })}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Show until" hint="Empty = no end"><input type="date" min={f.id ? undefined : todayYmd()} className={inputCls} value={f.expires_at} onChange={e => setF({ ...f, expires_at: e.target.value })} /></Field>
          <Field label="For"><select className={inputCls} value={f.audience} onChange={e => setF({ ...f, audience: e.target.value, audience_value: '' })}><option value="ALL">Everyone</option><option value="DEPT">One department</option><option value="ROLE">One role</option></select></Field>
          {f.audience !== 'ALL' && <Field label={f.audience === 'DEPT' ? 'Department' : 'Role'}><select required className={inputCls} value={f.audience_value} onChange={e => setF({ ...f, audience_value: e.target.value })}><option value="">Choose…</option>{(f.audience === 'DEPT' ? depts : roles).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        </div>
        {([['pinned', 'Keep on top', 'Stays above newer announcements'], ['needs_ack', 'Ask for a confirmation', 'Everyone it is for must press "I have read this". You see who has not.']] as const).map(([k, label, hint]) => (
          <div key={k} className="flex items-start gap-3"><Switch id={`an-${k}`} checked={f[k]} onChange={v => setF({ ...f, [k]: v })} /><div><label htmlFor={`an-${k}`} className="text-sm font-semibold text-slate-700">{label}</label><p className="text-xs text-slate-500">{hint}</p></div></div>
        ))}
        <SubmitButton busy={busy} icon={f.id ? 'fa-check' : 'fa-paper-plane'}>{f.id ? 'Save' : 'Post announcement'}</SubmitButton>
      </form>
    </Modal>
  );
};

const Readers: React.FC<{ announcement: Announcement; onClose: () => void }> = ({ announcement, onClose }) => {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof apiService.getAnnouncementReaders>> | null>(null);
  useEffect(() => { apiService.getAnnouncementReaders(announcement.id).then(setRows).catch(e => { toast.error(e.message); setRows([]); }); }, [announcement.id]);
  const open = rows?.filter(r => !r.acked_at) || [], done = rows?.filter(r => r.acked_at) || [];
  return (
    <Modal size="sm" title={announcement.title} onClose={onClose}>
      {!rows ? <p className="py-8 text-center text-slate-500"><i className="fas fa-spinner animate-spin text-xl" aria-label="Loading"></i></p> : (
        <div className="space-y-5">
          <Notice tone={open.length ? 'warning' : 'success'}>{open.length ? `${plural(open.length, 'person has', 'people have')} not confirmed yet, ${done.length} of ${rows.length} have.` : 'Everyone has confirmed.'}</Notice>
          <ul className="divide-y divide-slate-100">
            {[...open, ...done].map(r => <li key={r.id} className="py-2.5 flex items-center justify-between gap-3 text-sm"><span><b className="font-semibold text-slate-800">{r.full_name}</b>{r.department && <span className="text-slate-500">, {r.department}</span>}</span>{r.acked_at ? <span className="text-emerald-700 text-xs whitespace-nowrap"><i className="fas fa-check mr-1" aria-hidden="true"></i>{formatDateTime(r.acked_at)}</span> : <span className="text-amber-800 text-xs">not yet</span>}</li>)}
          </ul>
        </div>
      )}
    </Modal>
  );
};
export default AnnouncementsBoard;

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { AssetRequest, OwnAsset } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate } from '../lib/dates.ts';
import { useOpened } from '../lib/route.ts';
import { optionsOf } from '../lib/lists.ts';
import { feature } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { failed } from '../lib/store.tsx';
import { plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { confirmDialog } from './Confirm.tsx';
import { FormField } from './FieldControl.tsx';
import ItemImage from './ItemImage.tsx';
import Modal from './Modal.tsx';
import Picker from './Picker.tsx';
import { RequestBadge, ownTitle } from './requestText.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyState, Field, Menu, Notice, PageActions, Row, RowList, SubmitButton, Tabs, inputCls } from './ui.tsx';

type Kind = AssetRequest['kind'];
export const AskDialog: React.FC<{ kind: Kind; asset?: OwnAsset; assets: OwnAsset[]; onClose: () => void; onDone: () => void }> = ({ kind: start, asset, assets, onClose, onDone }) => {
  const [kind, setKind] = useState<Kind>(start), [f, setF] = useState({ category: '', item: asset?.id || '', text: '', details: '', urgent: false });
  const [save, busy] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiService.askAssetTeam({ kind, details: f.details.trim(), ...(kind === 'ITEM' ? { category: f.category } : f.item ? { item_id: f.item } : { item_name: f.text }), ...(f.urgent ? { urgency: 'HIGH' as const } : {}) });
      toast.success('Sent. You are told as soon as something happens.'); onDone();
    } catch (err) { failed(err, 'Could not send'); }
  });
  const title = asset ? { ITEM: '', PROBLEM: 'Report a problem', RETURN: 'Give back', LOST: 'I cannot find it' }[kind] : 'Ask the asset team';
  return (
    <Modal title={title} size="sm" onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {asset ? <p className="text-sm text-slate-600"><b className="font-semibold text-slate-800">{asset.name}</b> · {asset.id}</p>
          : <Tabs<Kind> label="What is it about" value={kind} onChange={setKind} options={[{ value: 'ITEM', label: 'I need something', icon: 'fa-hand' }, { value: 'PROBLEM', label: 'Something is broken', icon: 'fa-screwdriver-wrench' }]} />}
        {kind === 'ITEM' && <Field label="What do you need?"><select autoFocus className={inputCls} value={f.category} onChange={e => setF({ ...f, category: e.target.value })}><option value="">Something else</option>{optionsOf('ASSET_CATEGORY').filter(([v]) => v !== 'Kit').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>}
        {kind === 'PROBLEM' && !asset && <Picker label="What is broken?" free required value={f.item} text={f.text} options={assets.map(a => ({ value: a.id, label: a.name, hint: [a.id, a.serial].filter(Boolean).join(' · ') }))} placeholder="One of your assets, or for example “Printer 2nd floor”" onChange={(item, text) => setF({ ...f, item, text })} />}
        <FormField def={{ key: 'details', label: { ITEM: 'What for?', PROBLEM: 'What is wrong?', RETURN: 'Anything we should know?', LOST: 'When did you last have it?' }[kind], type: 'area', rows: 3, max: 2000, required: kind === 'PROBLEM' || (kind === 'ITEM' && !f.category) }} value={f.details} onChange={v => setF({ ...f, details: v })} />
        {(kind === 'ITEM' || kind === 'PROBLEM') && <FormField def={{ key: 'urgent', label: 'I cannot work without it', type: 'bool' }} value={f.urgent} onChange={v => setF({ ...f, urgent: v })} />}
        <SubmitButton busy={busy} icon="fa-paper-plane">Send</SubmitButton>
      </form>
    </Modal>
  );
};

/** What I have from the company, and what I asked for. */
const MyAssets: React.FC<{ sub?: string }> = ({ sub }) => {
  const [d, setD] = useState<{ assets: OwnAsset[]; requests: AssetRequest[] } | null>(null), [ask, setAsk] = useState<{ kind: Kind; asset?: OwnAsset } | null>(null);
  const load = useCallback(() => apiService.getMyAssets().then(setD).catch(e => { setD({ assets: [], requests: [] }); failed(e); }), []);
  useEffect(() => { load(); }, [load]);
  const [act] = useAsyncAction(async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast.success(done); await load(); } catch (e) { failed(e); } });
  useOpened(sub, s => { if (feature('requests') && (s === 'ask' || s === 'problem')) setAsk({ kind: s === 'ask' ? 'ITEM' : 'PROBLEM' }); }, !!d);
  if (!d) return <PageSkeleton />;
  const asks = feature('requests'), confirm = !!settingsNow().confirm_receipt, kits = new Set(d.assets.filter(a => a.is_kit).map(a => a.id)), top = d.assets.filter(a => !a.kit_parent_id || !kits.has(a.kit_parent_id));
  const open = d.requests.filter(r => r.status === 'PENDING' || r.status === 'ACCEPTED'), busyWith = new Map(open.filter(r => r.item_id).map(r => [r.item_id!, r])), waiting = confirm ? top.filter(a => !a.confirmed_at) : [];
  const line = (a: OwnAsset, inKit = false) => (
    <Row key={a.id} title={<span className="flex items-center gap-3">{!inKit && <span className="w-10 h-10 shrink-0 rounded-lg bg-slate-100 text-slate-500 overflow-hidden flex items-center justify-center">{a.image ? <ItemImage itemId={a.id} version={a.image} className="w-full h-full object-cover" alt="" fallback={<i className="fas fa-cube" aria-hidden="true"></i>} /> : <i className={`fas ${a.is_kit ? 'fa-cubes-stacked' : 'fa-cube'}`} aria-hidden="true"></i>}</span>}<span>{a.name}<span className="block text-xs font-normal text-slate-500">{[a.model, a.id, a.serial, !inKit && a.assignmentDate && `since ${formatDate(a.assignmentDate)}`].filter(Boolean).join(' · ')}</span></span></span>}>
      {busyWith.has(a.id) && <RequestBadge status={busyWith.get(a.id)!.status} />}
      {confirm && !inKit && !a.confirmed_at && <Button size="sm" icon="fa-check" onClick={() => act(() => apiService.confirmAsset(a.id), 'Thank you')}>I have it</Button>}
      {asks && !busyWith.has(a.id) && <Menu label={`Actions for ${a.name}`} items={[{ label: 'Report a problem', icon: 'fa-screwdriver-wrench', onClick: () => setAsk({ kind: 'PROBLEM', asset: a }) }, { label: 'Give it back', icon: 'fa-rotate-left', hidden: inKit, onClick: () => setAsk({ kind: 'RETURN', asset: a }) }, { label: 'I cannot find it', icon: 'fa-circle-question', onClick: () => setAsk({ kind: 'LOST', asset: a }) }]} />}
    </Row>
  );
  return (
    <div className="space-y-5">
      {asks && <PageActions><Button tone="secondary" icon="fa-screwdriver-wrench" onClick={() => setAsk({ kind: 'PROBLEM' })}>Something is broken</Button><Button icon="fa-hand" onClick={() => setAsk({ kind: 'ITEM' })}>I need something</Button></PageActions>}
      {waiting.length > 0 && <Notice tone="warning">Please confirm that you have {waiting.length === 1 ? waiting[0].name : `these ${waiting.length} things`}. If something is missing, report it instead.</Notice>}
      <Card title={`What I have${d.assets.length ? ` (${d.assets.length})` : ''}`} icon="fa-box-open">
        {top.length ? <RowList>{top.map(a => <React.Fragment key={a.id}>{line(a)}{a.is_kit && d.assets.some(x => x.kit_parent_id === a.id) && <li className="pl-6 sm:pl-13 pb-3"><RowList>{d.assets.filter(x => x.kit_parent_id === a.id).map(x => line(x, true))}</RowList></li>}</React.Fragment>)}</RowList>
          : <EmptyState icon="fa-box-open" title="You have nothing from the company" hint={asks ? 'If you do have something, tell the asset team so the list is right.' : undefined} />}
      </Card>
      {(asks || d.requests.length > 0) && (
        <Card title="My requests" icon="fa-paper-plane">
          {d.requests.length ? <RowList>{d.requests.slice(0, 30).map(r => (
            <Row key={r.id} title={ownTitle(r)} sub={<>{formatDate(r.created_at)}{r.details && ` · ${r.details.slice(0, 120)}`}{r.decision_note && <span className="block text-slate-700">Answer: {r.decision_note}</span>}</>}>
              <RequestBadge status={r.status} />{r.status === 'PENDING' && <Button size="sm" tone="secondary" onClick={async () => { if (await confirmDialog({ title: 'Withdraw this request?', confirmLabel: 'Withdraw' })) act(() => apiService.cancelRequest(r.id), 'Withdrawn'); }}>Withdraw</Button>}
            </Row>
          ))}</RowList> : <EmptyState icon="fa-paper-plane" title="You have not asked for anything" hint="Ask for equipment or report something that is broken. You see here what happens with it." />}
          {d.requests.length > 30 && <p className="pt-3 text-xs text-slate-500">The newest 30 of {plural(d.requests.length, 'request')}.</p>}
        </Card>
      )}
      {ask && <AskDialog kind={ask.kind} asset={ask.asset} assets={d.assets} onClose={() => setAsk(null)} onDone={() => { setAsk(null); load(); }} />}
    </div>
  );
};
export default MyAssets;

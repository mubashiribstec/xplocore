import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { InventoryItem, ItemStatus } from '../types.ts';
import { apiService } from '../api.ts';
import { todayYmd } from '../lib/dates.ts';
import { can } from '../lib/permissions.ts';
import { go, useOpened } from '../lib/route.ts';
import { isGone, isInStock } from '../lib/stock.ts';
import { failed, useLists, useStore } from '../lib/store.tsx';
import { matchesSearch, plural } from '../lib/text.ts';
import { useAsyncAction } from '../lib/useAsyncAction.ts';
import { useAssetActions } from './AssetActions.tsx';
import Modal from './Modal.tsx';
import { AssetPicker } from './Picker.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyState, Field, IconButton, Menu, PageActions, Row, RowList, SearchBox, StatusBadge, SubmitButton, inputCls, money } from './ui.tsx';

/** Things that belong together and are handed out in one go, for example laptop, dock and bag. */
const Kits: React.FC<{ sub?: string }> = ({ sub }) => {
  const { items, ready } = useLists('items'), { changed } = useStore(), manage = can('inv.manage');
  const [search, setSearch] = useState(''), [name, setName] = useState<string | null>(null), { run, menu, first, label, dialogs } = useAssetActions();
  const inside = (kit: InventoryItem) => items.filter(i => i.kit_parent_id === kit.id && !isGone(i));
  const kits = items.filter(i => i.is_kit && !isGone(i)), list = kits.filter(k => matchesSearch(search, [k.name, k.id, k.assignedTo, k.location, ...inside(k).flatMap(i => [i.name, i.id, i.serial])]));
  const loose = items.filter(i => !i.is_kit && !i.kit_parent_id && isInStock(i));
  const [create, creating] = useAsyncAction(async (e: React.FormEvent) => {
    e.preventDefault();
    try { await apiService.create('items', { name: name!.trim(), category: 'Kit', status: ItemStatus.AVAILABLE, purchaseDate: todayYmd(), cost: 0, is_kit: true }); toast.success('Kit created'); setName(null); await changed('items'); } catch (err) { failed(err); }
  });
  const [move] = useAsyncAction(async (item: InventoryItem | undefined, kit: InventoryItem | null) => {
    if (!item) return;
    try { await apiService.update('items', item.id, { kit_parent_id: kit?.id || null }); toast.success(kit ? `${item.name} added` : `${item.name} taken out`); await changed('items'); } catch (err) { failed(err); }
  });
  useOpened(sub, s => { if (s === 'new' && manage) setName(''); }, ready);
  if (!ready) return <PageSkeleton />;
  return (
    <div className="space-y-5">
      {manage && <PageActions><Button icon="fa-plus" onClick={() => setName('')}>New kit</Button></PageActions>}
      {kits.length > 3 && <SearchBox value={search} onChange={setSearch} label="Search kits" placeholder="Kit, person or content…" />}
      {!list.length && <Card><EmptyState icon="fa-cubes-stacked" title={kits.length ? 'Nothing found' : 'No kits yet'} hint={kits.length ? undefined : 'Put things together that one person always gets at once, for example laptop, charger and bag. Assigning the kit assigns everything in it.'} /></Card>}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {list.map(k => {
          const parts = inside(k), step = first(k), value = parts.reduce((s, i) => s + (Number(i.cost) || 0), 0);
          return (
            <Card key={k.id} title={<span><button type="button" onClick={() => go('items', k.id)} className="hover:text-primary-700 text-left">{k.name}</button><span className="block text-xs font-normal text-slate-500">{k.id} · {plural(parts.length, 'item')}{can('inv.costs') && value ? ` · ${money(value)}` : ''}</span></span>}
              actions={<span className="flex items-center gap-2"><StatusBadge status={k.status} />{step && <Button size="sm" tone="secondary" onClick={() => run(step, k)}>{label(step, k)[0]}</Button>}<Menu label={`Actions for ${k.name}`} items={menu(k, step)} /></span>}>
              <div className="space-y-4">
                {k.assignedTo && <p className="text-sm text-slate-600">With <b className="font-semibold text-slate-800">{k.assignedTo}</b></p>}
                {parts.length > 0 && <RowList>{parts.map(i => <Row key={i.id} title={i.name} sub={[i.id, i.serial].filter(Boolean).join(' · ')}>{i.status !== k.status && <StatusBadge status={i.status} />}{manage && <IconButton icon="fa-arrow-right-from-bracket" label={`Take ${i.name} out of the kit`} onClick={() => move(i, null)} />}</Row>)}</RowList>}
                {manage && <AssetPicker label={parts.length ? 'Add something' : 'Put something in'} items={loose} value="" placeholder="Name, tag or serial number of an asset in stock" onChange={v => { if (v) move(items.find(i => i.id === v), k); }} />}
              </div>
            </Card>
          );
        })}
      </div>
      {name !== null && (
        <Modal title="New kit" size="sm" onClose={() => setName(null)}>
          <form onSubmit={create} className="space-y-5"><Field label="Name of the kit" hint="You add the assets afterwards"><input required autoFocus maxLength={255} className={inputCls} value={name} placeholder="e.g. Welcome kit sales" onChange={e => setName(e.target.value)} /></Field><SubmitButton busy={creating} icon="fa-check" disabled={!name.trim()}>Create the kit</SubmitButton></form>
        </Modal>
      )}
      {dialogs}
    </div>
  );
};
export default Kits;

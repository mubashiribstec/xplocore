import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Backup } from '../types.ts';
import { apiService } from '../api.ts';
import { can, isAdmin } from '../lib/permissions.ts';
import { settingsNow } from '../lib/settings.ts';
import { formatDate, formatTime } from '../lib/dates.ts';
import { confirmDialog, promptDialog } from './Confirm.tsx';
import { Button, Card, EmptyRow, Menu, Notice, TableWrap, usePaged } from './ui.tsx';

const bytes = (n: number) => { let i = 0; for (; n >= 1024 && i < 3; i++) n /= 1024; return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${['B', 'KB', 'MB', 'GB'][i]}`; };

/** Backups in the folder next to the software: make one, take a copy, go back to one. */
const Backups: React.FC = () => {
  const [list, setList] = useState<Backup[] | null>(null), [busy, setBusy] = useState(''), paged = usePaged(list || [], 10);
  const load = useCallback(async () => { try { setList(await apiService.getBackups()); } catch (e: any) { setList([]); toast.error(e.message || 'Could not load the backups'); } }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (key: string, fn: () => Promise<string>) => { setBusy(key); try { toast.success(await fn(), { duration: 6000 }); await load(); } catch (e: any) { toast.error(e.message || 'That did not work', { duration: 9000 }); } finally { setBusy(''); } };

  const restore = async (what: string, send: (password: string) => Promise<unknown>) => {
    const password = await promptDialog({
      title: 'Go back to this backup?', tone: 'danger', confirmLabel: 'Restore', input: { label: 'Your password', type: 'password' },
      body: `${what}\n\nAll records and files are replaced by those in the backup; whatever was entered since then is gone. What is there now is saved as a backup first, so you can return to it. Everybody has to sign in again.`
    });
    if (!password) return;
    const wait = toast.loading('Restoring. Please leave this page open.');
    try { await send(password); toast.success('Restored. Please sign in again.', { id: wait }); setTimeout(() => window.location.reload(), 1500); }
    catch (e: any) { toast.error(e.message || 'The backup could not be restored', { id: wait, duration: 12000 }); load(); }
  };
  const remove = async (b: Backup) => { if (await confirmDialog({ title: 'Delete this backup?', body: `${b.label}, ${formatDate(b.made_at)} ${formatTime(b.made_at)}`, tone: 'danger', confirmLabel: 'Delete' })) run(b.name, async () => { await apiService.deleteBackup(b.name); return 'Backup deleted'; }); };

  return (
    <Card title="Backups" icon="fa-box-archive" flush actions={
      <div className="flex flex-wrap gap-2">
        {isAdmin() && (
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer focus-within:ring-2 focus-within:ring-primary-500">
            <i className="fas fa-upload" aria-hidden="true"></i> Restore from a file
            <input type="file" accept=".gz,.json" className="sr-only" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) restore(`${f.name} (${bytes(f.size)})`, password => apiService.uploadBackup(f, password)); }} />
          </label>
        )}
        <Button size="sm" icon="fa-plus" busy={busy === 'new'} onClick={() => run('new', async () => { await apiService.createBackup(); return 'Backup made'; })}>Back up now</Button>
      </div>
    }>
      {can('system.settings') && settingsNow().backup_daily === false && <div className="p-4 border-b border-slate-100"><Notice tone="warning">The daily backup is switched off.</Notice></div>}
      <TableWrap label="Backups">
        <table className="data-table">
          <thead><tr><th>When</th><th>Why</th><th className="num">Size</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {paged.rows.map(b => (
              <tr key={b.name}>
                <td className="font-semibold text-slate-800 whitespace-nowrap">{formatDate(b.made_at)}, {formatTime(b.made_at)}</td><td>{b.label}{b.kind === 'other' && <span className="block text-xs text-slate-500 break-all">{b.name}</span>}</td><td className="num whitespace-nowrap">{bytes(b.size)}</td>
                <td className="text-right"><Menu label={`Actions for the backup of ${formatDate(b.made_at)}, ${formatTime(b.made_at)}`} items={[
                  { label: 'Download', icon: 'fa-download', onClick: () => apiService.downloadBackup(b.name) },
                  { label: 'Go back to this backup', icon: 'fa-clock-rotate-left', hidden: !isAdmin(), onClick: () => restore(`${b.label}, ${formatDate(b.made_at)} ${formatTime(b.made_at)}`, password => apiService.restoreBackup(b.name, password)) },
                  { label: 'Delete', icon: 'fa-trash', tone: 'danger', divider: true, hidden: !isAdmin(), onClick: () => remove(b) }
                ]} /></td>
              </tr>
            ))}
            {list && !list.length && <EmptyRow span={4} icon="fa-box-archive" title="No backups yet" hint="The first one is made tonight, or press “Back up now”." />}
          </tbody>
        </table>
      </TableWrap>
      {paged.pager}
      <p className="px-5 py-3 border-t border-slate-100 text-xs text-slate-500">A backup holds every record and every uploaded file, including personal data and salaries. The files are in the folder “backups” of the installation. Copy them to another computer from time to time: a backup on the same disk does not help when the disk breaks.</p>
    </Card>
  );
};
export default Backups;

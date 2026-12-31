import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FieldDef, SettingsForm, SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import { can, feature } from '../lib/permissions.ts';
import { formatDate, toYmd } from '../lib/dates.ts';
import { onlyChanges } from '../lib/changes.ts';
import { matchesSearch, plural } from '../lib/text.ts';
import { go } from '../lib/route.ts';
import { confirmDialog, promptDialog } from './Confirm.tsx';
import { Control, isGroup } from './FieldControl.tsx';
import { BrandMark } from './Brand.tsx';
import Activation from './Activation.tsx';
import SectionNav from './SectionNav.tsx';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyState, Notice, SearchBox, inputCls } from './ui.tsx';

type Def = SettingsForm['fields'][number];
const LICENCE = { id: 'licence', title: 'Licence', icon: 'fa-key', hint: 'System ID and activation key' };

/** One setting: explanation on the left, control on the right. */
const Row: React.FC<{ def: Def; value: any; error?: string; disabled: boolean; changed: boolean; pointed?: boolean; onChange: (v: any) => void }> = ({ def, value, error, disabled, changed, pointed, onChange }) => {
  const id = `set-${def.key}`, note = `${id}-note`, group = isGroup(def.type), standard = def.default ?? '';
  const differs = !['secret', 'colour', 'icon', 'zone'].includes(def.type) && standard !== '' && String(value ?? '') !== String(standard) && !(def.type === 'text' || def.type === 'area');
  const shown = def.type === 'choice' ? def.options?.find(([v]) => v === String(standard))?.[1] : def.type === 'bool' ? (standard ? 'on' : 'off') : def.type === 'days' ? 'Monday to Friday' : `${standard}${def.unit ? ` ${def.unit}` : ''}`;
  return (
    <div id={`row-${def.key}`} className={`px-5 py-4 grid gap-x-8 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-start scroll-mt-24 ${disabled ? 'opacity-50' : ''} ${pointed ? 'bg-amber-50 ring-2 ring-inset ring-amber-300' : ''}`} role={group ? 'group' : undefined} aria-labelledby={group ? `${id}-l` : undefined}>
      <div className={def.type === 'bool' ? 'flex md:block items-center justify-between gap-4' : ''}>
        <div>
          {group ? <span id={`${id}-l`} className="text-sm font-semibold text-slate-800">{def.label}</span> : <label htmlFor={id} className="text-sm font-semibold text-slate-800">{def.label}</label>}
          {changed && <span className="ml-2 text-xs font-semibold text-amber-700">not saved yet</span>}
          {def.hint && <p id={note} className="text-xs text-slate-500 mt-0.5">{def.hint}</p>}
        </div>
      </div>
      <div className="min-w-0">
        <Control def={def as FieldDef} id={id} value={value} onChange={onChange} disabled={disabled} invalid={!!error} describedBy={def.hint ? note : undefined} />
        {error && <p className="text-xs font-semibold text-rose-700 mt-1.5" role="alert">{error}</p>}
        {differs && !disabled && <button type="button" onClick={() => onChange(def.default)} className="text-xs text-slate-500 hover:text-primary-700 hover:underline mt-1.5">Standard: {shown}. Go back to it</button>}
      </div>
    </div>
  );
};

const Logo: React.FC<{ settings: SystemSettings; onSaved: (s: SystemSettings) => void }> = ({ settings, onSaved }) => {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<SystemSettings>, done: string) => { setBusy(true); try { onSaved(await fn()); toast.success(done); } catch (e: any) { toast.error(e.message || 'That did not work'); } finally { setBusy(false); } };
  return (
    <div className="px-5 py-4 flex flex-wrap items-center gap-4 border-b border-slate-100">
      <BrandMark settings={settings} className="w-16 h-16 text-2xl" />
      <div className="flex-1 min-w-52"><p className="text-sm font-semibold text-slate-800">Logo</p><p className="text-xs text-slate-500 mt-0.5">Shown in the menu, on the sign-in page and on printed papers. PNG, JPEG or WebP, up to 2 MB.</p></div>
      <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer focus-within:ring-2 focus-within:ring-primary-500">
        <i className={`fas ${busy ? 'fa-spinner animate-spin' : 'fa-upload'}`} aria-hidden="true"></i> {settings.company_logo ? 'Replace' : 'Upload'}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={e => { const f = e.target.files?.[0]; if (f) run(() => apiService.uploadLogo(f), 'Logo saved'); e.target.value = ''; }} />
      </label>
      {settings.company_logo && <Button tone="secondary" disabled={busy} onClick={() => run(() => apiService.removeLogo(), 'Logo removed')}>Remove</Button>}
    </div>
  );
};

const MailTest: React.FC<{ unsaved: boolean }> = ({ unsaved }) => {
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await apiService.testSmtp(to); toast.success(`Test e-mail sent to ${to}`); } catch (err: any) { toast.error(err.message || 'Could not send', { duration: 9000 }); } finally { setBusy(false); }
  };
  return (
    <Card title="Try it" icon="fa-paper-plane">
      <form onSubmit={send} className="flex flex-col sm:flex-row gap-3">
        <input type="email" required aria-label="Send a test e-mail to" placeholder="Your e-mail address" className={inputCls} value={to} onChange={e => setTo(e.target.value)} />
        <Button type="submit" tone="secondary" busy={busy} disabled={unsaved}>Send test</Button>
      </form>
      {unsaved && <p className="text-xs text-slate-500 mt-2">Save your changes first.</p>}
    </Card>
  );
};

const DataCards: React.FC = () => {
  const [busy, setBusy] = useState('');
  const run = async (key: string, fn: () => Promise<string>) => { setBusy(key); try { toast.success(await fn(), { duration: 6000 }); } catch (e: any) { toast.error(e.message || 'That did not work', { duration: 9000 }); } finally { setBusy(''); } };
  const restore = async (file: File) => {
    if (!await confirmDialog({ title: 'Replace all data with this backup?', body: `${file.name}\n\nEverything entered since that backup is lost. If anything in the file is invalid, nothing is changed.`, tone: 'danger', confirmLabel: 'Restore' })) return;
    run('restore', async () => {
      let backup: any;
      try { backup = JSON.parse(await file.text()); } catch { throw new Error('This file is not a backup'); }
      await apiService.restoreBackup(backup);
      setTimeout(() => window.location.reload(), 1500);       // accounts and sign-ins now come from the backup
      return 'Backup restored. Please sign in again.';
    });
  };
  const wipe = async () => {
    if (!await promptDialog({
      title: 'Delete all data?', tone: 'danger', confirmLabel: 'Continue', input: { label: 'Type RESET to continue', match: 'RESET' },
      body: 'This deletes all staff, assets, attendance, leave, payroll and every account except yours. Settings, licence, roles, lists, shifts and holidays are kept.\n\nCreate a backup first.'
    })) return;
    const password = await promptDialog({ title: 'Confirm with your password', tone: 'danger', confirmLabel: 'Delete all data', input: { label: 'Your password', type: 'password' } });
    if (password) run('wipe', async () => { await apiService.factoryReset(password); setTimeout(() => window.location.reload(), 1200); return 'All data was deleted'; });
  };
  return (
    <>
      <Card title="Backup" icon="fa-box-archive">
        <p className="text-sm text-slate-600 mb-4">The backup file holds every record, including personal data and salaries. Store it safely.</p>
        <div className="flex flex-wrap gap-3">
          <Button icon="fa-download" busy={busy === 'backup'} onClick={() => run('backup', async () => { await apiService.downloadBackup(); return 'Backup downloaded'; })}>Download backup</Button>
          {can('system.settings') && (
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer focus-within:ring-2 focus-within:ring-primary-500">
              <i className={`fas ${busy === 'restore' ? 'fa-spinner animate-spin' : 'fa-upload'}`} aria-hidden="true"></i> Restore a backup
              <input type="file" accept="application/json,.json" className="sr-only" disabled={!!busy} onChange={e => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = ''; }} />
            </label>
          )}
        </div>
      </Card>
      {can('system.settings') && (
        <Card title="Start again" icon="fa-trash-alt" className="border-rose-200">
          <p className="text-sm text-slate-600 mb-4">Deletes staff, assets, attendance, leave, payroll and all accounts except yours. Useful to clear practice data before going live.</p>
          <Button tone="danger" busy={busy === 'wipe'} onClick={wipe}>Delete all data</Button>
        </Card>
      )}
    </>
  );
};

/** Drawn from the list of settings on the server, so a new setting needs no change here. */
const Settings: React.FC<{ settings: SystemSettings; section: string; onSaved: (s: SystemSettings) => void }> = ({ settings, section, onSaved }) => {
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [edits, setEdits] = useState<Record<string, any>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const admin = can('system.settings');
  useEffect(() => { if (admin) apiService.getSettingsForm().then(setForm).catch(e => toast.error(e.message)); }, [admin]);

  const stored = useMemo(() => ({ ...settings, attendance_start_date: toYmd(settings.attendance_start_date) }) as Record<string, any>, [settings]);
  const changes = useMemo(() => onlyChanges(stored, edits), [stored, edits]);
  const count = Object.keys(changes).length;
  useEffect(() => {
    if (!count) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [count]);

  /** An address such as settings/attendance/grace_minutes points at one setting, as the search does. */
  const [part, point] = section.split('/');
  useEffect(() => { if (form && point) { setSearch(''); requestAnimationFrame(() => document.getElementById(`row-${point}`)?.scrollIntoView({ block: 'center' })); } }, [form, part, point]);

  if (!admin) return <div className="space-y-5 max-w-3xl"><DataCards /></div>;       // may only create backups
  if (!form) return <PageSkeleton />;

  const value = (k: string) => (k in edits ? edits[k] : stored[k]);
  const groups = [...form.groups.filter(g => feature(g.feature)), LICENCE];
  const here = groups.find(g => g.id === part) || groups[0];
  const found = search.trim() ? form.fields.filter(f => matchesSearch(search, [f.label, f.hint, groups.find(g => g.id === f.group)?.title, f.options?.map(o => o[1]).join(' ')]) && groups.some(g => g.id === f.group)) : null;
  const inGroup = (id: string) => form.fields.filter(f => f.group === id);
  const change = (k: string, v: any) => { setEdits(e => ({ ...e, [k]: v })); setErrors(({ [k]: _, ...rest }) => rest); };
  const discard = () => { setEdits({}); setErrors({}); };

  const save = async () => {
    setBusy(true);
    try {
      const fresh = await apiService.updateSettings(changes as Partial<SystemSettings>);
      setEdits({}); setErrors({});
      onSaved(fresh);
      toast.success('Settings saved');
      // Switched parts on or off: the menu and permissions follow.
      if (Object.keys(changes).some(k => k.startsWith('module_') || k === 'two_factor')) window.dispatchEvent(new CustomEvent('xplocore:session-changed'));
    } catch (e: any) {
      toast.error(e.message || 'Could not save', { duration: 7000 });
      const f = e.field && form.fields.find(x => x.key === e.field);
      if (f) { setErrors({ [f.key]: e.message.replace(`${f.label}: `, '') }); setSearch(''); go('settings', f.group); }
    } finally { setBusy(false); }
  };
  const rows = (defs: Def[]) => <div className="divide-y divide-slate-100">{defs.map(f => <Row key={f.key} def={f} value={value(f.key)} error={errors[f.key]} changed={f.key in changes} pointed={f.key === point} disabled={!!f.needs && !value(f.needs)} onChange={v => change(f.key, v)} />)}</div>;

  return (
    <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] gap-6 items-start">
      <div className="lg:sticky lg:top-22 mb-5 lg:mb-0 space-y-3">
        <SearchBox value={search} onChange={setSearch} label="Find a setting" placeholder="Find a setting…" className="w-full" />
        <SectionNav label="Settings sections" value={found ? null : here.id} onChange={id => { setSearch(''); go('settings', id); }} sections={groups.map(g => ({ ...g, mark: inGroup(g.id).some(f => f.key in changes) }))} />
      </div>

      <div className="space-y-5 min-w-0 max-w-4xl">
        {found ? (
          <Card flush title={`${plural(found.length, 'setting')} found`}>
            {found.length ? groups.filter(g => found.some(f => f.group === g.id)).map(g => <section key={g.id}><h3 className="px-5 py-2.5 bg-slate-50 border-y border-slate-100 text-xs font-semibold text-slate-600">{g.title}</h3>{rows(found.filter(f => f.group === g.id))}</section>) : <EmptyState icon="fa-magnifying-glass" title="No setting matches" hint="Holidays, shifts, leave types and other lists are under Lists and fields." />}
          </Card>
        ) : here.id === 'licence' ? (
          <Card title="Licence" icon="fa-key">
            <p className="text-sm text-slate-600 mb-5">Valid until <b className="text-slate-800">{formatDate(settings.license_expiry, 'unknown')}</b>. A new key replaces the current one.</p>
            <Activation settings={settings} onActivated={onSaved} />
          </Card>
        ) : (
          <Card flush title={<span className="flex flex-col"><span>{here.title}</span><span className="text-xs font-normal text-slate-500">{here.hint}</span></span>} icon={here.icon}>
            {here.id === 'company' && <Logo settings={settings} onSaved={onSaved} />}
            {here.id === 'region' && settings.timezone_confirmed === false && <div className="p-4"><Notice tone="warning">Please choose the time zone your company is in and save.</Notice></div>}
            {rows(inGroup(here.id))}
          </Card>
        )}
        {!found && here.id === 'email' && <MailTest unsaved={count > 0} />}
        {!found && here.id === 'data' && <DataCards />}
        {count > 0 && (
          <div className="sticky bottom-4 z-10 bg-white border border-slate-300 rounded-2xl shadow-xl px-5 py-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold text-slate-800">{plural(count, 'change')} not saved yet</p>
            <div className="flex gap-3"><Button tone="secondary" onClick={discard}>Discard</Button><Button icon="fa-save" busy={busy} onClick={save}>Save</Button></div>
          </div>
        )}
      </div>
    </div>
  );
};
export default Settings;

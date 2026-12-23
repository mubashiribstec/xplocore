import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate, toYmd } from '../lib/dates.ts';
import { confirmDialog, promptDialog } from './Confirm.tsx';
import { Button, Card, ColorPicker, DaysPicker, Field, FieldGroup, Tabs, inputCls } from './ui.tsx';
import HolidayManager from './HolidayManager.tsx';
import ShiftManager from './ShiftManager.tsx';
import LookupManager from './LookupManager.tsx';

interface SettingsModuleProps {
  settings: SystemSettings;
  onUpdate: (settings: SystemSettings) => void;
}

const LOGO_ICONS: [string, string][] = [
  ['fa-user-shield', 'Shield with person'], ['fa-warehouse', 'Warehouse'], ['fa-building', 'Building'], ['fa-cube', 'Cube'], ['fa-briefcase', 'Briefcase'],
  ['fa-shield-alt', 'Shield'], ['fa-cogs', 'Gears'], ['fa-rocket', 'Rocket'], ['fa-bolt', 'Bolt']
];
const COMMON_TIMEZONES = [
  'UTC', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Asia/Shanghai',
  'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney'
];

type Tab = 'general' | 'work' | 'email' | 'lists' | 'licence' | 'data';
const TABS: { value: Tab; label: string; icon: string }[] = [
  { value: 'general', label: 'General', icon: 'fa-sliders-h' }, { value: 'work', label: 'Working time & payroll', icon: 'fa-business-time' },
  { value: 'email', label: 'E-mail', icon: 'fa-envelope' }, { value: 'lists', label: 'Lists & calendar', icon: 'fa-list-check' },
  { value: 'licence', label: 'Licence', icon: 'fa-key' }, { value: 'data', label: 'Data', icon: 'fa-database' }
];
// Each tab saves only its own fields.
const FIELDS: Partial<Record<Tab, (keyof SystemSettings)[]>> = {
  general: ['software_name', 'software_description', 'software_logo', 'primary_color', 'currency_symbol', 'timezone', 'id_prefix'],
  work: ['working_days', 'attendance_start_date', 'working_hours_start', 'working_hours_end', 'min_checkout_hours', 'default_leave_days', 'pf_amount', 'pf_percent_of_base', 'pf_eligible_after_months', 'annual_increment_percent', 'default_probation_months'],
  email: ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_password', 'smtp_from', 'public_url'],
  data: ['audit_retention_days', 'notification_retention_days']
};

const SettingsModule: React.FC<SettingsModuleProps> = ({ settings, onUpdate }) => {
  const [tab, setTab] = useState<Tab>('general');
  const [form, setForm] = useState<SystemSettings>({ ...settings });
  const [zoneChosen, setZoneChosen] = useState(false);
  const [busy, setBusy] = useState('');
  const [testTo, setTestTo] = useState('');
  const [newKey, setNewKey] = useState('');
  const [dialog, setDialog] = useState<'' | 'holidays' | 'shifts' | 'lookups'>('');

  const set = (patch: Partial<SystemSettings>) => setForm(prev => ({ ...prev, ...patch }));
  const text = (k: keyof SystemSettings) => ({ value: String(form[k] ?? ''), onChange: (e: React.ChangeEvent<HTMLInputElement>) => set({ [k]: e.target.value }) });
  /** An emptied number stays empty while typing and is not sent, so the server keeps its value. */
  const number = (k: keyof SystemSettings) => ({ type: 'number', min: 0, className: inputCls, ...text(k) });
  const apply = (fresh: SystemSettings) => { onUpdate(fresh); setForm(prev => ({ ...prev, ...fresh })); };

  const run = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    try { const done = await fn(); if (done) toast.success(done, { duration: 6000 }); }
    catch (e: any) { toast.error(e.message || 'That did not work', { duration: 8000 }); }
    finally { setBusy(''); }
  };
  const save = async () => {
    const out: Record<string, unknown> = {};
    for (const k of FIELDS[tab] || []) {
      const v = form[k];
      if (v === undefined || v === null || (v === '' && typeof settings[k] === 'number')) continue;
      // An untouched default zone is not a choice; do not let another setting confirm it.
      if (k === 'timezone' && !settings.timezone_confirmed && !zoneChosen) continue;
      out[k] = v;
    }
    if (tab === 'general' && zoneChosen) out.timezone_confirmed = true;
    apply(await apiService.updateSettings(out as Partial<SystemSettings>));
  };
  const onSave = (e: React.FormEvent) => { e.preventDefault(); run('save', async () => { await save(); return 'Settings saved'; }); };
  const saveBar = <div className="flex justify-end pt-5 mt-5 border-t border-slate-100"><Button type="submit" icon="fa-save" busy={busy === 'save'}>Save</Button></div>;

  const restore = async (file: File) => {
    if (!await confirmDialog({ title: 'Replace all data with this backup?', body: `${file.name}\n\nEverything entered since that backup is lost. If anything in the file is invalid, nothing is changed.`, tone: 'danger', confirmLabel: 'Restore' })) return;
    run('restore', async () => {
      let backup: any;
      try { backup = JSON.parse(await file.text()); } catch { throw new Error('This file is not a backup (not valid JSON)'); }
      await apiService.restoreBackup(backup);
      setTimeout(() => window.location.reload(), 1500);       // accounts and sessions now come from the backup
      return 'Backup restored. Reloading…';
    });
  };
  const wipe = async () => {
    if (!await promptDialog({
      title: 'Delete all data?', tone: 'danger', confirmLabel: 'Continue',
      body: 'This deletes all staff, assets, attendance, leave, payroll and every account except yours. Settings, licence, roles, lists, shifts and holidays are kept.\n\nDownload a backup first.',
      input: { label: 'Type RESET to continue', match: 'RESET' }
    })) return;
    const password = await promptDialog({ title: 'Confirm with your password', tone: 'danger', confirmLabel: 'Delete all data', input: { label: 'Your password', type: 'password' } });
    if (!password) return;
    run('wipe', async () => { await apiService.factoryReset(password); setTimeout(() => window.location.reload(), 1200); return 'All operational data was deleted. Reloading…'; });
  };

  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = Array.from(new Set([form.timezone || 'UTC', browserZone, ...COMMON_TIMEZONES]));
  const grid = 'grid grid-cols-1 sm:grid-cols-2 gap-5';

  return (
    <div className="space-y-5 max-w-4xl">
      <Tabs label="Settings section" value={tab} onChange={(t: Tab) => setTab(t)} options={TABS} />

      {tab === 'general' && (
        <form onSubmit={onSave}>
          <Card>
            <div className="space-y-5">
              <div className={grid}>
                <Field label="Name"><input required maxLength={100} className={inputCls} {...text('software_name')} /></Field>
                <Field label="Tagline" hint="Shown on the sign-in page"><input maxLength={255} className={inputCls} {...text('software_description')} /></Field>
                <ColorPicker label="Colour" value={form.primary_color} onChange={c => set({ primary_color: c })} />
                <FieldGroup label="Icon">
                  <div className="flex flex-wrap gap-2">
                    {LOGO_ICONS.map(([icon, name]) => (
                      <button key={icon} type="button" title={name} aria-label={name} aria-pressed={form.software_logo === icon} onClick={() => set({ software_logo: icon })}
                        className={`w-9 h-9 rounded-xl flex items-center justify-center transition ${form.software_logo === icon ? 'bg-primary-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                        <i className={`fas ${icon}`} aria-hidden="true"></i>
                      </button>
                    ))}
                  </div>
                </FieldGroup>
                <Field label="Time zone" hint={settings.timezone_confirmed ? 'Check-in times use this zone' : 'Not confirmed yet: choose your zone and save'}>
                  <select className={inputCls} value={form.timezone || 'UTC'} onChange={e => { setZoneChosen(true); set({ timezone: e.target.value }); }}>
                    {zones.map(z => <option key={z} value={z}>{z}{z === browserZone ? ' (this device)' : ''}</option>)}
                  </select>
                </Field>
                <Field label="Currency symbol"><input maxLength={6} className={inputCls} {...text('currency_symbol')} /></Field>
                <Field label="Asset tag prefix" hint={`New assets are numbered ${form.id_prefix || 'IBS'}-AST-000001`}><input maxLength={10} pattern="[A-Za-z0-9]{1,10}" title="Letters and digits only" className={inputCls} {...text('id_prefix')} /></Field>
              </div>
            </div>
            {saveBar}
          </Card>
        </form>
      )}

      {tab === 'work' && (
        <form onSubmit={onSave}>
          <Card>
            <h2 className="font-bold text-slate-800 mb-4">Working time and leave</h2>
            <div className={grid}>
              <DaysPicker className="sm:col-span-2" label="Working days" hint="Used for everyone without their own shift" value={form.working_days || '1,2,3,4,5'} onChange={v => set({ working_days: v })} />
              <Field label="Work starts" hint="Used for everyone without their own shift"><input type="time" className={inputCls} {...text('working_hours_start')} /></Field>
              <Field label="Work ends"><input type="time" className={inputCls} {...text('working_hours_end')} /></Field>
              <Field label="Shortest time between check-in and check-out (hours)"><input step="0.25" {...number('min_checkout_hours')} /></Field>
              <Field label="Leave days per year" hint="For leave types without their own number (Lists & calendar → Dropdown options → Leave types)"><input {...number('default_leave_days')} /></Field>
            </div>
            <Field label="Count absences from" className="mt-5 sm:w-1/2 sm:pr-2.5" hint="Earlier days without a record are not absences. Empty = from each person’s first record."><input type="date" className={inputCls} value={toYmd(form.attendance_start_date)} onChange={e => set({ attendance_start_date: e.target.value })} /></Field>
            <h2 className="font-bold text-slate-800 mb-4 mt-8">Payroll</h2>
            <div className={grid}>
              <Field label="Provident fund: fixed amount per month"><input {...number('pf_amount')} /></Field>
              <Field label="Provident fund: percent of salary" hint="When above 0, used instead of the fixed amount"><input step="0.5" max={50} {...number('pf_percent_of_base')} /></Field>
              <Field label="Provident fund starts after (months)"><input {...number('pf_eligible_after_months')} /></Field>
              <Field label="Probation (months)" hint="Default for new staff"><input {...number('default_probation_months')} /></Field>
              <Field label="Yearly increment (percent)"><input step="0.5" max={100} {...number('annual_increment_percent')} /></Field>
            </div>
            {saveBar}
          </Card>
        </form>
      )}

      {tab === 'email' && (
        <form onSubmit={onSave}>
          <Card>
            <p className="text-sm text-slate-600 mb-5">Used for password-reset links and notifications. Without it, an administrator can still create reset links under Accounts.</p>
            <div className={grid}>
              <Field label="Mail server (SMTP host)"><input className={inputCls} placeholder="smtp.example.com" {...text('smtp_host')} /></Field>
              <Field label="Port"><input {...number('smtp_port')} /></Field>
              <Field label="Username"><input autoComplete="off" className={inputCls} {...text('smtp_user')} /></Field>
              <Field label="Password"><input type="password" autoComplete="new-password" className={inputCls} {...text('smtp_password')} /></Field>
              <Field label="Sender address"><input className={inputCls} placeholder="XploCore <no-reply@example.com>" {...text('smtp_from')} /></Field>
              <Field label="Encryption">
                <select className={inputCls} value={form.smtp_secure ? '1' : '0'} onChange={e => set({ smtp_secure: e.target.value === '1' })}><option value="0">STARTTLS (usually port 587)</option><option value="1">TLS (usually port 465)</option></select>
              </Field>
              <Field label="Address of this website" className="sm:col-span-2" hint="Used in the links sent by e-mail"><input type="url" className={inputCls} placeholder="https://hr.example.com" {...text('public_url')} /></Field>
            </div>
            {saveBar}
          </Card>
          <Card title="Test" className="mt-5">
            <div className="flex flex-col sm:flex-row gap-3">
              <input type="email" aria-label="Send the test to" placeholder="you@example.com" className={inputCls} value={testTo} onChange={e => setTestTo(e.target.value)} />
              <Button tone="secondary" icon="fa-paper-plane" disabled={!testTo} busy={busy === 'test'} onClick={() => run('test', async () => { await save(); await apiService.testSmtp(testTo); return 'Settings saved and test e-mail sent'; })}>Save and send test</Button>
            </div>
          </Card>
        </form>
      )}

      {tab === 'lists' && (
        <Card>
          <ul className="divide-y divide-slate-100">
            {([['holidays', 'fa-calendar-day', 'Holidays', 'Not counted as working days in attendance, leave and payroll.'],
              ['shifts', 'fa-business-time', 'Shifts', 'Working hours, working days and grace time. Assign them under Accounts or in the staff record.'],
              ['lookups', 'fa-list-check', 'Dropdown options', 'Leave types, asset categories, document types and other choices in forms.']] as const).map(([id, icon, title, hint]) => (
              <li key={id} className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                <div className="flex gap-3"><i className={`fas ${icon} text-primary-600 mt-1 w-5 text-center`} aria-hidden="true"></i><div><p className="font-semibold text-slate-800">{title}</p><p className="text-sm text-slate-500">{hint}</p></div></div>
                <Button tone="secondary" onClick={() => setDialog(id)}>Manage {title.toLowerCase()}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {tab === 'licence' && (
        <Card>
          <dl className={grid}>
            <div><dt className="text-sm text-slate-500">System ID</dt><dd className="mt-1 flex items-center gap-2 font-mono text-sm text-slate-800 break-all">{settings.system_id}
              <Button size="sm" tone="secondary" icon="fa-copy" onClick={() => run('copy', async () => { await navigator.clipboard.writeText(settings.system_id || ''); return 'System ID copied'; })}>Copy</Button></dd></div>
            <div><dt className="text-sm text-slate-500">Valid until</dt><dd className="mt-1 font-semibold text-slate-800">{formatDate(settings.license_expiry, 'Unknown')}</dd></div>
          </dl>
          <div className="mt-6 space-y-3">
            <Field label="New licence key"><textarea rows={4} className={`${inputCls} font-mono`} value={newKey} onChange={e => setNewKey(e.target.value)} /></Field>
            <Button icon="fa-check" disabled={!newKey.trim()} busy={busy === 'key'} onClick={() => run('key', async () => { apply(await apiService.activateLicense(newKey.trim())); setNewKey(''); return 'Licence activated'; })}>Activate</Button>
          </div>
        </Card>
      )}

      {tab === 'data' && (
        <>
          <Card title="Backup">
            <p className="text-sm text-slate-600 mb-4">The backup file holds every record, including password hashes and the mail password. Store it safely. Uploaded files (documents and photos) are not part of it.</p>
            <div className="flex flex-wrap gap-3">
              <Button icon="fa-download" busy={busy === 'backup'} onClick={() => run('backup', async () => { await apiService.downloadBackup(); return 'Backup downloaded'; })}>Download backup</Button>
              <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer focus-within:ring-2 focus-within:ring-primary-500">
                <i className={`fas ${busy === 'restore' ? 'fa-spinner animate-spin' : 'fa-upload'}`} aria-hidden="true"></i> Restore a backup
                <input type="file" accept="application/json,.json" className="sr-only" disabled={!!busy} onChange={e => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = ''; }} />
              </label>
            </div>
          </Card>
          <form onSubmit={onSave}>
            <Card title="Automatic clean-up">
              <div className={grid}>
                <Field label="Keep the audit log for (days)" hint="0 = keep forever"><input {...number('audit_retention_days')} /></Field>
                <Field label="Keep read alerts for (days)" hint="0 = keep forever"><input {...number('notification_retention_days')} /></Field>
              </div>
              {saveBar}
            </Card>
          </form>
          <Card title="Start again" className="border-rose-200">
            <p className="text-sm text-slate-600 mb-4">Deletes staff, assets, attendance, leave, payroll and all accounts except yours. Useful to clear practice data before going live.</p>
            <Button tone="danger" icon="fa-trash-alt" busy={busy === 'wipe'} onClick={wipe}>Delete all data</Button>
          </Card>
        </>
      )}

      <HolidayManager isOpen={dialog === 'holidays'} onClose={() => setDialog('')} />
      <ShiftManager isOpen={dialog === 'shifts'} onClose={() => setDialog('')} onChanged={() => {}} />
      <LookupManager isOpen={dialog === 'lookups'} onClose={() => setDialog('')} />
    </div>
  );
};

export default SettingsModule;

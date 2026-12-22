
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { SystemSettings, THEME_COLORS } from '../types.ts';
import { apiService } from '../api.ts';
import { formatDate } from '../lib/dates.ts';
import HolidayManager from './HolidayManager.tsx';
import ShiftManager from './ShiftManager.tsx';
import LookupManager from './LookupManager.tsx';

interface SettingsModuleProps {
  settings: SystemSettings;
  onUpdate: (settings: SystemSettings) => void;
  onNavigate?: (tab: string) => void;
}

const LOGO_ICONS = [
  'fa-user-shield', 'fa-warehouse', 'fa-building', 'fa-cube',
  'fa-briefcase', 'fa-shield-alt', 'fa-cogs', 'fa-rocket', 'fa-bolt'
];

const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Dubai',
  'Asia/Singapore', 'Asia/Tokyo', 'Asia/Shanghai',
  'Europe/London', 'Europe/Berlin', 'Europe/Paris',
  'America/New_York', 'America/Chicago', 'America/Los_Angeles',
  'Australia/Sydney'
];

const EDITABLE = [
  'software_name', 'software_description', 'software_logo', 'primary_color', 'min_checkout_hours',
  'working_hours_start', 'working_hours_end', 'currency_symbol', 'timezone', 'default_leave_days', 'id_prefix',
  'smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_password', 'smtp_from', 'public_url',
  'pf_amount', 'pf_percent_of_base', 'pf_eligible_after_months', 'annual_increment_percent', 'default_probation_months'
];
const NUMERIC = ['min_checkout_hours', 'default_leave_days', 'smtp_port', 'pf_amount', 'pf_percent_of_base', 'pf_eligible_after_months', 'annual_increment_percent', 'default_probation_months'];

const SettingsModule: React.FC<SettingsModuleProps> = ({ settings, onUpdate, onNavigate }) => {
  const [formData, setFormData] = useState<SystemSettings>({ ...settings });
  const [newKey, setNewKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpTestTo, setSmtpTestTo] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [holidayOpen, setHolidayOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [zoneChosen, setZoneChosen] = useState(false);


  // Only real settings are sent (not computed fields such as the licence status),
  // and empty numbers are left out so the server keeps its current value.
  const payload = (): Partial<SystemSettings> => {
    const out: Record<string, unknown> = {};
    for (const k of EDITABLE) {
      const v = (formData as any)[k];
      if (v === undefined) continue;
      if (NUMERIC.includes(k) && (v === null || v === '')) continue;
      // An untouched default zone is not a choice; do not let another setting confirm it.
      if (k === 'timezone' && !settings.timezone_confirmed && !zoneChosen) continue;
      out[k] = v;
    }
    if (zoneChosen) out.timezone_confirmed = true;
    return out as Partial<SystemSettings>;
  };
  const apply = (fresh: SystemSettings) => { onUpdate(fresh); setFormData(prev => ({ ...prev, ...fresh })); };

  const handleTestSmtp = async () => {
    if (!smtpTestTo) { toast.error('Enter a recipient first'); return; }
    setSmtpTesting(true);
    try {
      apply(await apiService.updateSettings(payload()));      // test what is in the form
      await apiService.testSmtp(smtpTestTo);
      toast.success('Test email sent');
    } catch (err: any) {
      toast.error(err.message || 'SMTP test failed');
    } finally { setSmtpTesting(false); }
  };

  const handleBackup = async () => {
    setBackupBusy(true);
    try {
      await apiService.downloadBackup();
      toast.success('Backup downloaded. It contains password hashes and the SMTP password — store it safely.', { duration: 7000 });
    } catch (err: any) {
      toast.error(err.message || 'Backup failed');
    } finally { setBackupBusy(false); }
  };

  const handleRestore = async (file: File) => {
    if (!window.confirm(`Restore "${file.name}"?\n\nThis replaces ALL current data with the backup. If anything in the file is invalid, nothing is changed.`)) return;
    setRestoreBusy(true);
    try {
      let backup: any;
      try { backup = JSON.parse(await file.text()); } catch { throw new Error('This file is not valid JSON'); }
      const result = await apiService.restoreBackup(backup);
      const total = Object.values(result.restored || {}).reduce((a: number, n: any) => a + Number(n), 0);
      toast.success(`Restored ${total} rows. Reloading…`);
      // Accounts and sessions come from the backup now, so start clean.
      setTimeout(() => window.location.reload(), 1500);
    } catch (err: any) {
      toast.error(err.message || 'Restore failed', { duration: 10000 });
    } finally { setRestoreBusy(false); }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      apply(await apiService.updateSettings(payload()));
      toast.success('Settings saved');
    } catch (err: any) {
      toast.error(err.message || 'Save failed');
    } finally { setSaving(false); }
  };

  const handleApplyLicense = async () => {
    if (!newKey.trim()) return;
    setActivating(true);
    try {
      apply(await apiService.activateLicense(newKey.trim()));
      setNewKey('');
      toast.success('License activated');
    } catch (err: any) {
      toast.error(err.message || 'Invalid license key');
    } finally { setActivating(false); }
  };

  // Deletes staff, assets, attendance, leave, payroll and every other account.
  // Settings, the licence, roles, lists, shifts and holidays are kept.
  const handleWipeData = async () => {
    if (!window.confirm('Factory reset deletes ALL staff, assets, attendance, leave, payroll and every account except yours.\n\nDownload a backup first. Continue?')) return;
    if (window.prompt("Type RESET to confirm:") !== 'RESET') { toast.error('Reset cancelled'); return; }
    const password = window.prompt('Enter your password to authorise the reset:');
    if (!password) { toast.error('Reset cancelled'); return; }
    setWiping(true);
    try {
      await apiService.factoryReset(password);
      toast.success('All operational data was deleted. Reloading…');
      setTimeout(() => window.location.reload(), 1200);
    } catch (err: any) {
      toast.error(err.message || 'Reset failed');
    } finally { setWiping(false); }
  };

  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = Array.from(new Set([formData.timezone || 'UTC', browserZone, ...COMMON_TIMEZONES]));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 animate-fadeIn max-w-6xl mx-auto pb-20 poppins">
      <div className="lg:col-span-2 space-y-8">
        {/* Branding & identity */}
        <form onSubmit={handleSubmit} className="bg-white rounded-[32px] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-50 flex items-center gap-4">
             <div className={`w-12 h-12 bg-primary-50 rounded-2xl flex items-center justify-center text-primary-600 border border-primary-100`}>
                <i className="fas fa-paint-brush"></i>
             </div>
             <div>
                <h3 className="text-xl font-bold text-slate-800">Software Identity</h3>
                <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">Branding, theme, and copy</p>
             </div>
          </div>
          <div className="p-8 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Platform Name</label>
                  <input type="text" className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.software_name || ''} onChange={e => setFormData({ ...formData, software_name: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Theme Color</label>
                  <div className="grid grid-cols-9 gap-2">
                    {THEME_COLORS.map(c => (
                      <button key={c} type="button"
                        onClick={() => setFormData({ ...formData, primary_color: c })}
                        className={`h-10 rounded-xl border-2 bg-${c}-500 ${formData.primary_color === c ? 'ring-2 ring-offset-2 ring-slate-400 border-white' : 'border-transparent opacity-60 hover:opacity-100'}`}
                        title={c}
                      >
                        {formData.primary_color === c && <i className="fas fa-check text-white text-xs"></i>}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-500">Tagline / Description</label>
                <input type="text" className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl" value={formData.software_description || ''} onChange={e => setFormData({ ...formData, software_description: e.target.value })} placeholder="Enterprise resource planning" />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-500">Logo Icon</label>
                <div className="grid grid-cols-9 gap-2">
                  {LOGO_ICONS.map(icon => (
                    <button key={icon} type="button"
                      onClick={() => setFormData({ ...formData, software_logo: icon })}
                      className={`h-12 rounded-xl border flex items-center justify-center text-lg transition ${formData.software_logo === icon ? `bg-primary-600 text-white border-transparent shadow-lg shadow-primary-100` : 'bg-slate-50 border-slate-100 text-slate-500 hover:bg-slate-100'}`}
                      title={icon}
                    >
                      <i className={`fas ${icon}`}></i>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-6 border-t border-slate-50 grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Currency Symbol</label>
                  <input type="text" maxLength={6} className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.currency_symbol || ''} onChange={e => setFormData({ ...formData, currency_symbol: e.target.value })} placeholder="Rs." />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Timezone</label>
                  <select className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl" value={formData.timezone || 'UTC'} onChange={e => { setZoneChosen(true); setFormData({ ...formData, timezone: e.target.value }); }}>
                    {zones.map(tz => <option key={tz} value={tz}>{tz}{tz === browserZone ? ' (this device)' : ''}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Asset tag prefix</label>
                  <input type="text" maxLength={10} pattern="[A-Za-z0-9]{1,10}" title="Letters and digits only" className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl font-bold uppercase" value={formData.id_prefix || ''} onChange={e => setFormData({ ...formData, id_prefix: e.target.value.toUpperCase() })} placeholder="IBS" />
                  <p className="text-[10px] text-slate-400">New assets are numbered {(formData.id_prefix || 'IBS')}-AST-000001</p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Default Leave Days (per type / year)</label>
                  <input type="number" min={0} className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.default_leave_days ?? 20} onChange={e => setFormData({ ...formData, default_leave_days: Number(e.target.value) })} />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Working Hours Start</label>
                  <input type="time" className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.working_hours_start || '09:00'} onChange={e => setFormData({ ...formData, working_hours_start: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Working Hours End</label>
                  <input type="time" className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.working_hours_end || '17:00'} onChange={e => setFormData({ ...formData, working_hours_end: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-500">Min. Hours between in/out</label>
                  <input type="number" step="0.25" min={0} className="w-full px-5 py-3.5 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.min_checkout_hours ?? 0.5} onChange={e => setFormData({ ...formData, min_checkout_hours: Number(e.target.value) })} />
                </div>
              </div>

              <div className="pt-6 border-t border-slate-50">
                <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-3">Payroll rules</p>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">PF flat amount</label>
                    <input type="number" min={0} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.pf_amount ?? 2000} onChange={e => setFormData({ ...formData, pf_amount: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">PF % of base</label>
                    <input type="number" step="0.5" min={0} max={50} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.pf_percent_of_base ?? 0} onChange={e => setFormData({ ...formData, pf_percent_of_base: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">PF after (months)</label>
                    <input type="number" min={0} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.pf_eligible_after_months ?? 3} onChange={e => setFormData({ ...formData, pf_eligible_after_months: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Annual increment %</label>
                    <input type="number" step="0.5" min={0} max={100} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.annual_increment_percent ?? 10} onChange={e => setFormData({ ...formData, annual_increment_percent: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-500">Probation (months)</label>
                    <input type="number" min={0} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-2xl font-bold" value={formData.default_probation_months ?? 3} onChange={e => setFormData({ ...formData, default_probation_months: Number(e.target.value) })} />
                  </div>
                </div>
                <p className="text-[10px] text-slate-400 font-bold mt-2">
                  Percent-of-base overrides the flat amount when greater than zero.
                </p>
              </div>
          </div>
          <div className="p-8 border-t border-slate-50 flex justify-end">
            <button type="submit" disabled={saving} className={`px-10 py-4 bg-primary-600 text-white rounded-2xl font-bold shadow-lg shadow-primary-100 transition disabled:opacity-50`}>
              {saving ? <i className="fas fa-spinner animate-spin"></i> : 'Save Settings'}
            </button>
          </div>
        </form>

        {/* SMTP / Email */}
        <div className="bg-white rounded-[32px] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-50 flex items-center gap-4">
             <div className="w-12 h-12 bg-blue-50 rounded-2xl flex items-center justify-center text-blue-600 border border-blue-100">
                <i className="fas fa-envelope"></i>
             </div>
             <div>
                <h3 className="text-xl font-bold text-slate-800">Email (SMTP)</h3>
                <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">Password reset & outbound notifications</p>
             </div>
          </div>
          <div className="p-8 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2 space-y-1.5">
                <label className="text-xs font-bold text-slate-500">SMTP Host</label>
                <input type="text" value={formData.smtp_host || ''} onChange={e => setFormData({ ...formData, smtp_host: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" placeholder="smtp.gmail.com" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-500">Port</label>
                <input type="number" value={formData.smtp_port ?? 587} onChange={e => setFormData({ ...formData, smtp_port: Number(e.target.value) })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-bold" />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-500">Username</label>
                <input type="text" value={formData.smtp_user || ''} onChange={e => setFormData({ ...formData, smtp_user: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-500">Password</label>
                <input type="password" value={formData.smtp_password || ''} onChange={e => setFormData({ ...formData, smtp_password: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl font-mono" placeholder="Leave as •••• to keep current" />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2 space-y-1.5">
                <label className="text-xs font-bold text-slate-500">From address</label>
                <input type="text" value={formData.smtp_from || ''} onChange={e => setFormData({ ...formData, smtp_from: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" placeholder='"XploCore" <no-reply@company.com>' />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-500">Secure (TLS)</label>
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, smtp_secure: !formData.smtp_secure })}
                  className={`w-full px-4 py-3 rounded-xl font-bold text-sm ${formData.smtp_secure ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-50 text-slate-500 border border-slate-200'}`}
                >
                  {formData.smtp_secure ? 'ON (465)' : 'OFF (STARTTLS)'}
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-500">Public URL (for password-reset links)</label>
              <input type="text" value={formData.public_url || ''} onChange={e => setFormData({ ...formData, public_url: e.target.value })} className="w-full px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl" placeholder="https://hr.company.com" />
            </div>
            <div className="pt-3 border-t border-slate-50 flex flex-col md:flex-row gap-3">
              <input type="email" value={smtpTestTo} onChange={e => setSmtpTestTo(e.target.value)} className="flex-1 px-4 py-3 bg-slate-50 border border-slate-100 rounded-xl text-sm" placeholder="test-recipient@example.com" />
              <button type="button" onClick={handleTestSmtp} disabled={smtpTesting} className="px-6 py-3 bg-blue-600 text-white rounded-xl font-bold text-sm hover:bg-blue-700 disabled:opacity-50">
                {smtpTesting ? <i className="fas fa-spinner animate-spin"></i> : 'Send test email'}
              </button>
            </div>
          </div>
        </div>

        {/* License */}
        <div className="bg-white rounded-[32px] border border-slate-100 shadow-sm overflow-hidden">
           <div className="p-8 border-b border-slate-100 flex items-center gap-4 bg-primary-50/20">
              <div className="w-12 h-12 bg-white rounded-2xl flex items-center justify-center text-primary-600 shadow-sm border border-primary-100">
                 <i className="fas fa-fingerprint"></i>
              </div>
              <div>
                 <h3 className="text-xl font-bold text-slate-800">Secure Licensing</h3>
                 <p className="text-xs text-slate-400 font-bold uppercase tracking-widest">Yearly Access Verification</p>
              </div>
           </div>
           <div className="p-8 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                 <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">System ID</label>
                    <div className="font-mono font-bold text-slate-700 bg-slate-50 p-4 rounded-2xl border border-slate-100 mt-2 flex items-center justify-between">
                      <span className="select-all">{settings.system_id}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          try { await navigator.clipboard.writeText(settings.system_id || ''); toast.success('System ID copied'); }
                          catch { toast.error('Copy failed'); }
                        }}
                        className="ml-3 text-slate-400 hover:text-primary-600"
                        title="Copy"
                      >
                        <i className="fas fa-copy"></i>
                      </button>
                    </div>
                 </div>
                 <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Active Until</label>
                    <p className="font-bold text-slate-700 bg-emerald-50 p-4 rounded-2xl border border-emerald-100 mt-2">{formatDate(settings.license_expiry, 'Unknown')}</p>
                 </div>
              </div>

              <div className="space-y-4 pt-4 border-t border-slate-50">
                 <label className="text-xs font-bold text-slate-500">Apply New Signed License Key</label>
                 <textarea
                   rows={4}
                   className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl outline-none focus:ring-2 focus:ring-primary-500 font-mono text-xs"
                   placeholder="Paste new signed key here..."
                   value={newKey}
                   onChange={e => setNewKey(e.target.value)}
                 />
                 <button
                   onClick={handleApplyLicense}
                   disabled={activating || !newKey}
                   className="w-full py-4 bg-primary-600 text-white rounded-2xl font-bold hover:bg-primary-700 transition disabled:opacity-50"
                 >
                   {activating ? <i className="fas fa-spinner animate-spin"></i> : 'Verify & Activate Key'}
                 </button>
              </div>
           </div>
        </div>
      </div>

      <div className="space-y-8">
        <div className="bg-white p-8 rounded-[32px] border border-slate-100 shadow-sm">
            <div className="flex items-center gap-4 mb-6">
                <div className={`w-10 h-10 bg-primary-50 text-primary-600 rounded-xl flex items-center justify-center`}>
                    <i className="fas fa-user-tag"></i>
                </div>
                <div>
                    <h4 className="font-bold text-slate-800">Access Control</h4>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Permissions Hub</p>
                </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-4">
                Manage organizational roles and custom permission levels.
            </p>
            <button
                onClick={() => onNavigate?.('roles')}
                className="w-full py-3 bg-slate-50 text-primary-600 rounded-2xl font-bold text-xs hover:bg-primary-50 transition border border-primary-100"
            >
                Configure Global Roles
            </button>
        </div>

        <div className="bg-white p-8 rounded-[32px] border border-slate-100 shadow-sm">
            <div className="flex items-center gap-4 mb-6">
                <div className="w-10 h-10 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center">
                    <i className="fas fa-clipboard-list"></i>
                </div>
                <div>
                    <h4 className="font-bold text-slate-800">Audit Log</h4>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Compliance trail</p>
                </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-4">
                Review every create / update / delete action across the system, filtered by user or table.
            </p>
            <button
                onClick={() => onNavigate?.('audit-logs')}
                className="w-full py-3 bg-slate-50 text-amber-600 rounded-2xl font-bold text-xs hover:bg-amber-50 transition border border-amber-100"
            >
                Open Audit Log Viewer
            </button>
        </div>

        <div className="bg-white p-8 rounded-[32px] border border-slate-100 shadow-sm">
            <div className="flex items-center gap-4 mb-6">
                <div className="w-10 h-10 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center">
                    <i className="fas fa-database"></i>
                </div>
                <div>
                    <h4 className="font-bold text-slate-800">Backup & Restore</h4>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Full JSON snapshot</p>
                </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-4">
                Download a complete snapshot of every table, or upload a previous backup to restore.
            </p>
            <div className="space-y-3">
              <button
                  onClick={handleBackup}
                  disabled={backupBusy}
                  className="w-full py-3 bg-blue-50 text-blue-600 rounded-2xl font-bold text-xs hover:bg-blue-100 transition border border-blue-100 disabled:opacity-50"
              >
                  {backupBusy ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-download mr-2"></i> Download backup (.json)</>}
              </button>
              <label className="block w-full py-3 bg-amber-50 text-amber-700 rounded-2xl font-bold text-xs hover:bg-amber-100 transition border border-amber-100 text-center cursor-pointer disabled:opacity-50">
                {restoreBusy ? <i className="fas fa-spinner animate-spin"></i> : <><i className="fas fa-upload mr-2"></i> Restore from backup</>}
                <input
                  type="file"
                  accept="application/json"
                  className="hidden"
                  disabled={restoreBusy}
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleRestore(f); e.target.value = ''; }}
                />
              </label>
            </div>
        </div>

        <div className="bg-white p-8 rounded-[32px] border border-slate-100 shadow-sm">
            <div className="flex items-center gap-4 mb-6">
                <div className="w-10 h-10 bg-violet-50 text-violet-600 rounded-xl flex items-center justify-center">
                    <i className="fas fa-list-check"></i>
                </div>
                <div>
                    <h4 className="font-bold text-slate-800">Dropdown options</h4>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Leave types, categories, document types…</p>
                </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-4">
                Add, hide, or rename any dropdown value used across HR and inventory
                forms — no code changes needed.
            </p>
            <button
                onClick={() => setLookupOpen(true)}
                className="w-full py-3 bg-slate-50 text-violet-600 rounded-2xl font-bold text-xs hover:bg-violet-50 transition border border-violet-100"
            >
                Manage dropdown options
            </button>
        </div>

        <div className="bg-white p-8 rounded-[32px] border border-slate-100 shadow-sm">
            <div className="flex items-center gap-4 mb-6">
                <div className="w-10 h-10 bg-cyan-50 text-cyan-600 rounded-xl flex items-center justify-center">
                    <i className="fas fa-business-time"></i>
                </div>
                <div>
                    <h4 className="font-bold text-slate-800">Shift profiles</h4>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Working hours per shift</p>
                </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-4">
                Define named shifts (morning, evening, night) with start/end times
                and grace periods. Assign per employee in Accounts.
            </p>
            <button
                onClick={() => setShiftOpen(true)}
                className="w-full py-3 bg-slate-50 text-cyan-600 rounded-2xl font-bold text-xs hover:bg-cyan-50 transition border border-cyan-100"
            >
                Manage shifts
            </button>
        </div>

        <div className="bg-white p-8 rounded-[32px] border border-slate-100 shadow-sm">
            <div className="flex items-center gap-4 mb-6">
                <div className="w-10 h-10 bg-rose-50 text-rose-600 rounded-xl flex items-center justify-center">
                    <i className="fas fa-calendar-day"></i>
                </div>
                <div>
                    <h4 className="font-bold text-slate-800">Holiday calendar</h4>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Public & company holidays</p>
                </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-4">
                Days marked here are highlighted on the attendance matrix and
                excluded from absence counts.
            </p>
            <button
                onClick={() => setHolidayOpen(true)}
                className="w-full py-3 bg-slate-50 text-rose-600 rounded-2xl font-bold text-xs hover:bg-rose-50 transition border border-rose-100"
            >
                Manage holidays
            </button>
        </div>

        <div className="bg-white p-8 rounded-[32px] border border-slate-100 shadow-sm">
            <div className="flex items-center gap-4 mb-6">
                <div className="w-10 h-10 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center">
                    <i className="fas fa-heartbeat"></i>
                </div>
                <div>
                    <h4 className="font-bold text-slate-800">System Health</h4>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">DB, runtime & SMTP</p>
                </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-4">
                Live row counts, DB size, process uptime, SMTP status.
            </p>
            <button
                onClick={() => onNavigate?.('system-health')}
                className="w-full py-3 bg-slate-50 text-emerald-600 rounded-2xl font-bold text-xs hover:bg-emerald-50 transition border border-emerald-100"
            >
                Open System Health
            </button>
        </div>

        <div className="bg-rose-50/30 p-8 rounded-[32px] border border-rose-100 shadow-sm">
            <div className="flex items-center gap-4 mb-6">
                <div className="w-10 h-10 bg-rose-50 text-rose-600 rounded-xl flex items-center justify-center border border-rose-100">
                    <i className="fas fa-exclamation-triangle"></i>
                </div>
                <div>
                    <h4 className="font-bold text-slate-800">System Operations</h4>
                    <p className="text-[10px] text-rose-500 font-bold uppercase tracking-widest">Danger Zone</p>
                </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-6">
                Perform a factory reset to wipe all existing data. Useful for clearing practice data before going live.
            </p>
            <button
                onClick={handleWipeData}
                disabled={wiping}
                className="w-full py-3 bg-white text-rose-600 rounded-2xl font-bold text-xs hover:bg-rose-500 hover:text-white transition border border-rose-200 shadow-sm disabled:opacity-50"
            >
                {wiping ? <i className="fas fa-spinner animate-spin"></i> : 'Factory reset (delete all data)'}
            </button>
        </div>
      </div>

      <HolidayManager
        isOpen={holidayOpen}
        onClose={() => setHolidayOpen(false)}
        onChanged={() => { /* could trigger an app-wide refresh if needed */ }}
      />
      <ShiftManager
        isOpen={shiftOpen}
        onClose={() => setShiftOpen(false)}
        onChanged={() => { /* shifts read on demand */ }}
      />
      <LookupManager
        isOpen={lookupOpen}
        onClose={() => setLookupOpen(false)}
      />
    </div>
  );
};

export default SettingsModule;

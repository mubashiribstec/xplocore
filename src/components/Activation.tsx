import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { SystemSettings } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { Button, Field, inputCls } from './ui.tsx';

/** System ID and licence key. Used before the first start and in Settings. */
const Activation: React.FC<{ settings: SystemSettings; onActivated: (s: SystemSettings) => void }> = ({ settings, onActivated }) => {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const activate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { onActivated(await apiService.activateLicense(key.trim())); setKey(''); toast.success('Licence activated'); }
    catch (err: any) { toast.error(err.message || 'Activation failed', { duration: 7000 }); }
    finally { setBusy(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(settings.system_id || ''); toast.success('Copied'); } catch { toast.error('Select the ID and copy it yourself'); } };
  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm font-semibold text-slate-700 mb-1.5">System ID</p>
        <div className="flex gap-2"><p className="flex-1 min-w-0 px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-sm break-all select-all">{settings.system_id || '—'}</p><Button tone="secondary" icon="fa-copy" onClick={copy}>Copy</Button></div>
        <p className="text-xs text-slate-500 mt-1.5">Send this to your vendor to receive a key.</p>
      </div>
      {can('system.settings') ? (
        <form onSubmit={activate} className="space-y-4">
          <Field label="Activation key"><textarea rows={4} required className={`${inputCls} font-mono text-xs`} value={key} onChange={e => setKey(e.target.value)} /></Field>
          <Button type="submit" icon="fa-check" busy={busy} disabled={!key.trim()}>Activate</Button>
        </form>
      ) : <p className="text-sm text-slate-600">Please ask your administrator to enter the key.</p>}
    </div>
  );
};
export default Activation;

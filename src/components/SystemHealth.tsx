import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { HealthCheck, SystemInfo } from '../types.ts';
import { apiService } from '../api.ts';
import { can } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { plural } from '../lib/text.ts';
import PageSkeleton from './Skeleton.tsx';
import { Button, Card, EmptyState, Facts, Notice, PageActions } from './ui.tsx';

const LOOK: Record<HealthCheck['state'], [string, string]> = {
  problem: ['fa-circle-exclamation text-rose-700', 'Problem'], advice: ['fa-triangle-exclamation text-amber-700', 'Worth improving'], ok: ['fa-circle-check text-emerald-700', 'In order']
};
const ORDER: HealthCheck['state'][] = ['problem', 'advice', 'ok'];
const lasted = (s: number) => (s >= 172800 ? plural(Math.floor(s / 86400), 'day') : s >= 7200 ? plural(Math.floor(s / 3600), 'hour') : plural(Math.floor(s / 60), 'minute'));

/** Is everything all right with the installation, and what should somebody look at? */
const SystemHealth: React.FC = () => {
  const [info, setInfo] = useState<SystemInfo | null>(null), [apart, setApart] = useState(0), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    try { const d = await apiService.getSystemInfo(); setInfo(d); setApart(Math.round((Date.parse(d.server_time) - Date.now()) / 60000)); setError(''); }
    catch (e: any) { setError(e.message || 'Could not load this page'); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error) return <Card><EmptyState icon="fa-plug" title={error} action={<Button onClick={load}>Try again</Button>} /></Card>;
  if (!info) return <PageSkeleton />;

  const clock: HealthCheck = Math.abs(apart) < 3 ? { id: 'clock', state: 'ok', title: 'Clock', text: 'The server and this computer agree.' }
    : { id: 'clock', state: 'advice', title: 'Clock', text: `The clock of the server is ${plural(Math.abs(apart), 'minute')} ${apart > 0 ? 'ahead of' : 'behind'} this computer. Check-in times follow the server.` };
  const checks = [...info.checks, clock].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)), n = (s: HealthCheck['state']) => checks.filter(c => c.state === s).length;
  const details: [string, string][] = [...info.details, ['Running for', lasted(info.uptime_seconds)]];
  const copy = async () => {
    const text = [...details.map(([k, v]) => `${k}: ${v}`), ...checks.map(c => `${LOOK[c.state][1]}: ${c.title}: ${c.text}`)].join('\n');
    try { await navigator.clipboard.writeText(text); toast.success('Copied'); } catch { toast.error('This browser does not allow copying here'); }
  };
  return (
    <div className="space-y-5">
      <PageActions><Button tone="secondary" icon="fa-rotate" busy={busy} onClick={load}>Check again</Button></PageActions>
      {n('problem') ? <Notice tone="danger">{plural(n('problem'), 'thing')} should be solved now.</Notice> : n('advice') ? <Notice tone="warning">The software works. {plural(n('advice'), 'thing')} could be better.</Notice> : <Notice tone="success">Everything is in order.</Notice>}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        <Card title="Checks" icon="fa-list-check">
          <ul className="divide-y divide-slate-100">
            {checks.map(c => (
              <li key={c.id} className="py-3 first:pt-0 last:pb-0 flex items-start gap-3">
                <i className={`fas ${LOOK[c.state][0]} mt-0.5`} role="img" aria-label={LOOK[c.state][1]}></i>
                <div className="flex-1 min-w-0"><p className="text-sm font-semibold text-slate-800">{c.title}</p><p className="text-sm text-slate-600 mt-0.5 break-words">{c.text}</p></div>
                {c.to && can('system.settings') && <Button size="sm" tone="secondary" onClick={() => go(...c.to!)}>Open</Button>}
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-5">
          <Card title="What is stored" icon="fa-database"><Facts rows={info.stored.map(s => [s.label, `${s.n.toLocaleString()}${s.size && s.n ? ` (${s.size})` : ''}`])} /></Card>
          <Card title="For support" icon="fa-screwdriver-wrench" actions={<Button size="sm" tone="secondary" icon="fa-copy" onClick={copy}>Copy</Button>}><Facts rows={details} /></Card>
        </div>
      </div>
    </div>
  );
};
export default SystemHealth;

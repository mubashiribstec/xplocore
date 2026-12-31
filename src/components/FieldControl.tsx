import React, { useId, useMemo } from 'react';
import { FieldDef, THEME_COLORS } from '../types.ts';
import { settingsNow } from '../lib/settings.ts';
import { Switch, inputCls, labelCls } from './ui.tsx';

const ICONS: [string, string][] = [
  ['fa-user-shield', 'Shield with person'], ['fa-warehouse', 'Warehouse'], ['fa-building', 'Building'], ['fa-cube', 'Cube'], ['fa-briefcase', 'Briefcase'], ['fa-shield-alt', 'Shield'],
  ['fa-cogs', 'Gears'], ['fa-rocket', 'Rocket'], ['fa-bolt', 'Bolt'], ['fa-industry', 'Factory'], ['fa-store', 'Shop'], ['fa-hospital', 'Hospital'], ['fa-graduation-cap', 'School'], ['fa-truck', 'Truck'], ['fa-leaf', 'Leaf']
];
/** Day numbers as the server uses them: 0 = Sunday … 6 = Saturday. */
const WEEK: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const daysOf = (csv?: string | null) => new Set(String(csv || '').split(',').filter(Boolean).map(n => Number(n) % 7));
export const dayNames = (csv?: string | null) => WEEK.filter(([n]) => daysOf(csv).has(n)).map(([, l]) => l).join(' ');
const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const Swatches: React.FC<{ value: any; onChange: (v: string) => void }> = ({ value, onChange }) => (
  <div className="flex flex-wrap gap-2">
    {THEME_COLORS.map(c => (
      <button key={c} type="button" title={c} aria-label={c} aria-pressed={value === c} onClick={() => onChange(c)} className={`w-9 h-9 rounded-xl bg-${c}-500 flex items-center justify-center transition ${value === c ? 'ring-2 ring-offset-2 ring-slate-500' : 'opacity-70 hover:opacity-100'}`}>
        {value === c && <i className="fas fa-check text-white text-xs" aria-hidden="true"></i>}
      </button>
    ))}
  </div>
);

interface ControlProps { def: FieldDef; id: string; value: any; onChange: (v: any) => void; disabled?: boolean; invalid?: boolean; describedBy?: string }
/** Draws the right input for a field description. */
export const Control: React.FC<ControlProps> = ({ def, id, value, onChange, disabled, invalid, describedBy }) => {
  const cls = `${inputCls} ${invalid ? '!border-rose-500' : ''}`;
  const common = { id, disabled, className: cls, 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy, required: def.required, placeholder: def.placeholder };
  const text = { ...common, value: value ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onChange(e.target.value) };
  const zones = useMemo(() => (def.type === 'zone' ? Array.from(new Set([deviceZone, 'UTC', ...((Intl as any).supportedValuesOf?.('timeZone') || [])])) as string[] : []), [def.type]);
  switch (def.type) {
    case 'bool': return <Switch id={id} checked={!!value} onChange={onChange} disabled={disabled} />;
    case 'area': return <textarea rows={def.rows ?? 3} maxLength={def.max} {...text} />;
    case 'choice': return (
      <select {...text}>
        {!def.options?.some(([v]) => v === String(value ?? '')) && <option value={value ?? ''}>{value || 'Choose…'}</option>}
        {def.options?.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    );
    case 'zone': return <select {...text}>{value && !zones.includes(value) && <option value={value}>{value}</option>}{zones.map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}{z === deviceZone ? ' (this device)' : ''}</option>)}</select>;
    case 'number': return (
      <div className="flex items-center gap-2">
        {def.money && <span className="text-sm text-slate-500 shrink-0">{settingsNow().currency_symbol}</span>}
        <input type="number" inputMode="decimal" min={def.min ?? 0} max={def.max} step={def.step ?? (def.money ? '0.01' : 1)} {...text} className={`${cls} ${def.wide ? '' : 'max-w-40'}`} onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
        {def.unit && <span className="text-sm text-slate-500 shrink-0">{def.unit}</span>}
      </div>
    );
    case 'time': return <input type="time" {...text} className={`${cls} max-w-40`} />;
    case 'date': return <input type="date" {...text} value={String(value ?? '').slice(0, 10)} className={`${cls} max-w-52`} />;
    case 'secret': return <input type="password" autoComplete="new-password" {...text} />;
    case 'email': return <input type="email" maxLength={def.max} {...text} />;
    case 'url': return <input type="url" maxLength={def.max} {...text} />;
    case 'colour': return <Swatches value={value} onChange={onChange} />;
    case 'icon': return (
      <div className="flex flex-wrap gap-2">
        {ICONS.map(([icon, name]) => (
          <button key={icon} type="button" title={name} aria-label={name} aria-pressed={value === icon} onClick={() => onChange(icon)} className={`w-9 h-9 rounded-xl flex items-center justify-center transition ${value === icon ? 'bg-primary-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}><i className={`fas ${icon}`} aria-hidden="true"></i></button>
        ))}
      </div>
    );
    case 'days': {
      const on = daysOf(value);
      const toggle = (n: number) => { const next = new Set(on); if (next.has(n)) next.delete(n); else next.add(n); if (next.size) onChange(Array.from(next).sort().join(',')); };
      return <div className="flex flex-wrap gap-1.5">{WEEK.map(([n, l]) => <button key={n} type="button" aria-pressed={on.has(n)} onClick={() => toggle(n)} className={`px-2.5 py-2 rounded-lg text-sm font-semibold border transition ${on.has(n) ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}>{l}</button>)}</div>;
    }
    default: return <input type="text" maxLength={def.max} {...text} />;
  }
};
/** Controls made of several buttons are named by a group instead of a label. */
export const isGroup = (t: FieldDef['type']) => ['colour', 'icon', 'days'].includes(t);

/** Label above, control below: for forms in dialogs. */
export const FormField: React.FC<{ def: FieldDef; value: any; onChange: (v: any) => void; error?: string; disabled?: boolean }> = ({ def, value, onChange, error, disabled }) => {
  const id = useId(), note = `${id}-note`;
  const control = <Control def={def} id={id} value={value} onChange={onChange} disabled={disabled} invalid={!!error} describedBy={def.hint || error ? note : undefined} />;
  const hint = (def.hint || error) && <p id={note} className={`text-xs ${error ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>{error || def.hint}</p>;
  if (def.type === 'bool') return (
    <div className={def.wide ? 'sm:col-span-2' : ''}><div className="flex items-start gap-3">{control}<div><label htmlFor={id} className={labelCls}>{def.label}</label>{hint}</div></div></div>
  );
  return (
    <div className={`space-y-1.5 ${def.wide || def.type === 'area' ? 'sm:col-span-2' : ''}`} role={isGroup(def.type) ? 'group' : undefined} aria-labelledby={isGroup(def.type) ? `${id}-l` : undefined}>
      {isGroup(def.type) ? <span id={`${id}-l`} className={labelCls}>{def.label}</span> : <label htmlFor={id} className={labelCls}>{def.label}{def.required && <span className="text-rose-700" aria-hidden="true"> *</span>}</label>}
      {control}{hint}
    </div>
  );
};

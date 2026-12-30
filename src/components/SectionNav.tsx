import React from 'react';
import { inputCls } from './ui.tsx';

export interface Section { id: string; title: string; icon: string; group?: string; mark?: boolean }

/** Sections of a screen: a list on the left on wide screens, a dropdown on phones. */
const SectionNav: React.FC<{ label: string; sections: Section[]; value: string | null; onChange: (id: string) => void }> = ({ label, sections, value, onChange }) => {
  const groups = Array.from(new Set(sections.map(s => s.group || '')));
  return (
    <>
      <select aria-label={label} className={`${inputCls} lg:hidden`} value={value ?? ''} onChange={e => onChange(e.target.value)}>
        {value === null && <option value="">Choose…</option>}
        {groups.map(g => {
          const options = sections.filter(s => (s.group || '') === g).map(s => <option key={s.id} value={s.id}>{s.title}</option>);
          return g ? <optgroup key={g} label={g}>{options}</optgroup> : options;
        })}
      </select>
      <nav aria-label={label} className="hidden lg:block bg-white border border-slate-200 rounded-2xl p-2 shadow-sm">
        {groups.map(g => (
          <div key={g} className={g ? 'mb-2 last:mb-0' : ''}>
            {g && <p className="px-3 pt-2 pb-1 text-xs font-semibold text-slate-500">{g}</p>}
            {sections.filter(s => (s.group || '') === g).map(s => (
              <button key={s.id} type="button" aria-current={s.id === value ? 'true' : undefined} onClick={() => onChange(s.id)} className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-sm text-left transition ${s.id === value ? 'bg-primary-50 text-primary-700 font-semibold' : 'text-slate-600 hover:bg-slate-50'}`}>
                <i className={`fas ${s.icon} w-5 text-center`} aria-hidden="true"></i><span className="flex-1">{s.title}</span>{s.mark && <span className="w-2 h-2 rounded-full bg-amber-500" role="img" aria-label="Has unsaved changes"></span>}
              </button>
            ))}
          </div>
        ))}
      </nav>
    </>
  );
};
export default SectionNav;

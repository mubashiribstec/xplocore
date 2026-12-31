import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SearchGroup, SearchHit } from '../types.ts';
import { apiService } from '../api.ts';
import { can, feature } from '../lib/permissions.ts';
import { go } from '../lib/route.ts';
import { beginsWords } from '../lib/text.ts';
import { ACTIONS, ALL_TABS, LIST_PAGES, NAV_GROUPS, mayOpen } from '../nav.ts';
import Modal from './Modal.tsx';
import { StatusBadge } from './ui.tsx';

type Hit = SearchHit & { icon: string };
interface Group { id: string; label: string; rows: Hit[]; more?: boolean }

/** Screens, the lists and quick actions: known here, so they appear while typing. */
const places = (): (Hit & { words?: string; action?: boolean })[] => [
  ...ACTIONS.filter(a => can(a.permission) && feature(a.feature)).map(a => ({ to: a.to, title: a.label, icon: a.icon, words: a.words, action: true })),
  ...ALL_TABS.filter(mayOpen).map(t => ({ to: [t.id, ''] as [string, string], title: t.label, sub: NAV_GROUPS.find(g => g.items.includes(t))?.title, icon: t.icon, words: t.words })),
  ...(mayOpen(ALL_TABS.find(t => t.id === 'lists')) ? Object.entries(LIST_PAGES).filter(([, p]) => mayOpen(p)).map(([id, p]) => ({ to: ['lists', id] as [string, string], title: p.title, sub: 'Lists and fields', icon: p.icon, words: p.words })) : [])
];
/** The words that were typed stand out in the title. */
const Marked: React.FC<{ text: string; search: string }> = ({ text, search }) => {
  const words = search.trim().split(/\s+/).filter(w => w.length > 1).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return <>{text}</>;
  return <>{text.split(new RegExp(`(${words.join('|')})`, 'gi')).map((part, i) => (i % 2 ? <mark key={i} className="bg-transparent text-primary-700 font-bold">{part}</mark> : part))}</>;
};

const Dialog: React.FC<{ recent: Hit[]; onOpen: (h: Hit) => void; onClose: () => void }> = ({ recent, onOpen, onClose }) => {
  const [text, setText] = useState(''), [active, setActive] = useState(0), [found, setFound] = useState<{ text: string; groups: SearchGroup[]; error?: string }>({ text: '', groups: [] });
  const input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), enter = useRef(false);
  const all = useMemo(places, []), q = text.trim(), waiting = q.length > 1 && found.text !== q;

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (q.length < 2) return;
    let current = true;
    const t = setTimeout(() => apiService.search(q)
      .then(groups => { if (current) setFound({ text: q, groups }); })
      .catch(e => { if (current) setFound({ text: q, groups: [], error: e.message || 'The search did not work' }); }), 160);
    return () => { current = false; clearTimeout(t); };
  }, [q]);

  const groups = useMemo((): Group[] => {
    if (!q) return [{ id: 'recent', label: 'Opened before', rows: recent }, { id: 'actions', label: 'What do you want to do?', rows: all.filter(p => p.action).slice(0, 8) }].filter(g => g.rows.length);
    const named = all.filter(p => beginsWords(q, [p.title])), related = all.filter(p => !named.includes(p) && beginsWords(q, [p.title, p.sub, p.words]));
    return [
      { id: 'places', label: 'Go to', rows: named.slice(0, 6) },
      ...(q.length > 1 ? found.groups.map(g => ({ ...g, rows: g.rows.map(r => ({ ...r, icon: g.icon })) })) : []),
      { id: 'related', label: 'Related', rows: related.slice(0, 5) }
    ].filter(g => g.rows.length);
  }, [q, all, recent, found]);
  const rows = groups.flatMap(g => g.rows), at = Math.min(active, rows.length - 1);
  // A scanner types and presses Enter before the answer is there: then the first hit opens as soon as it arrives.
  useEffect(() => { if (enter.current && !waiting) { enter.current = false; const first = found.groups[0]?.rows[0]; if (first) onOpen({ ...first, icon: found.groups[0].icon }); } }, [waiting, found, onOpen]);
  useEffect(() => { box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [at, groups]);

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) { e.preventDefault(); setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length); }
    else if (e.key === 'Enter') { e.preventDefault(); if (waiting && active === 0) enter.current = true; else if (rows[at]) onOpen(rows[at]); }
  };
  let n = -1;
  return (
    <Modal title="Search" bare onClose={onClose}>
      <div className="flex items-center gap-3 px-4 sm:px-5 border-b border-slate-200">
        <i className={`fas ${waiting ? 'fa-spinner animate-spin' : 'fa-magnifying-glass'} text-slate-500 w-4`} aria-hidden="true"></i>
        <input ref={input} type="text" role="combobox" aria-label="Search" aria-expanded={rows.length > 0} aria-controls="search-hits" aria-autocomplete="list" aria-activedescendant={rows.length ? `hit-${at}` : undefined} autoComplete="off" spellCheck={false} enterKeyHint="go"
          placeholder="Name, asset tag, page, setting…" value={text} onChange={e => { setText(e.target.value.slice(0, 100)); setActive(0); enter.current = false; }} onKeyDown={onKey} className="flex-1 min-w-0 h-14 bg-transparent outline-none text-base text-slate-800 placeholder:text-slate-500" />
        <button type="button" onClick={onClose} className="shrink-0 h-9 px-3 rounded-lg text-xs font-semibold text-slate-600 border border-slate-300 hover:bg-slate-50">Close</button>
      </div>
      <div ref={box} id="search-hits" role="listbox" aria-label="Results" className="overflow-y-auto custom-scrollbar p-2 sm:max-h-[60dvh]">
        {groups.map(g => (
          <div key={g.id} role="group" aria-labelledby={`sg-${g.id}`} className="pb-1.5">
            <p id={`sg-${g.id}`} className="px-3 pt-2.5 pb-1 text-xs font-semibold text-slate-500">{g.label}</p>
            {g.rows.map(r => { const i = ++n; return (
              <div key={`${r.to.join('/')}-${r.title}`} id={`hit-${i}`} role="option" aria-selected={i === at} onClick={() => onOpen(r)} onMouseMove={() => { if (i !== at) setActive(i); }}
                className={`flex items-center gap-3 px-3 py-2 min-h-12 rounded-xl cursor-pointer ${i === at ? 'bg-primary-50' : ''}`}>
                <span className={`w-9 h-9 shrink-0 rounded-lg flex items-center justify-center ${i === at ? 'bg-primary-600 text-white' : 'bg-slate-100 text-slate-600'}`}><i className={`fas ${r.icon} text-sm`} aria-hidden="true"></i></span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-slate-800 truncate"><Marked text={r.title} search={q} /></span>{r.sub && <span className="block text-xs text-slate-500 truncate">{r.sub}</span>}</span>
                {r.status && <StatusBadge status={r.status} />}{r.note && <span className="text-xs text-slate-500">{r.note}</span>}
              </div>); })}
            {g.more && <p className="px-3 py-1 text-xs text-slate-500">There are more. Add a word to narrow it down.</p>}
          </div>
        ))}
        {q && !rows.length && !waiting && <p className="px-3 py-10 text-center text-sm text-slate-500">{found.error || (q.length < 2 ? 'Type at least two letters' : `Nothing found for “${q}”`)}</p>}
      </div>
      <p className="hidden sm:flex gap-4 px-5 py-2.5 border-t border-slate-200 text-xs text-slate-500" aria-hidden="true"><span><Key>↑</Key> <Key>↓</Key> choose</span><span><Key>Enter</Key> open</span><span><Key>Esc</Key> close</span></p>
      <p className="sr-only" role="status">{q && !waiting ? `${rows.length} results` : ''}</p>
    </Modal>
  );
};
const Key: React.FC<{ children: React.ReactNode }> = ({ children }) => <kbd className="px-1.5 py-0.5 rounded border border-slate-300 bg-slate-50 font-sans text-[11px] font-semibold text-slate-600">{children}</kbd>;

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
/** The search in the top bar. Opens with Ctrl+K, or with "/" while no field is in use. */
const Search: React.FC = () => {
  const [open, setOpen] = useState(false), [recent, setRecent] = useState<Hit[]>([]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) || (e.target as HTMLElement)?.isContentEditable;
      if (((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector('[role=dialog]'))) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const show = (h: Hit) => {
    setOpen(false);
    if (h.to[1] && !['new', 'scan', 'ask', 'problem'].includes(h.to[1])) setRecent(r => [h, ...r.filter(x => x.to.join() !== h.to.join())].slice(0, 5));
    setTimeout(() => go(h.to[0], h.to[1]));                 // after the dialog has left the page
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'} aria-label="Search" className="flex items-center gap-2.5 h-10 rounded-xl text-sm text-slate-600 w-10 justify-center hover:bg-slate-100 ml-auto sm:ml-0 sm:w-full sm:max-w-md sm:justify-start sm:px-3.5 sm:border sm:border-slate-300 sm:hover:bg-slate-50">
        <i className="fas fa-magnifying-glass" aria-hidden="true"></i><span className="hidden sm:block flex-1 text-left">Search…</span><kbd className="hidden lg:block px-1.5 py-0.5 rounded border border-slate-300 bg-slate-50 font-sans text-[11px] font-semibold text-slate-600">{mac ? '⌘ K' : 'Ctrl K'}</kbd>
      </button>
      {open && <Dialog recent={recent} onOpen={show} onClose={() => setOpen(false)} />}
    </>
  );
};
export default Search;

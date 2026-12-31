import React, { useEffect, useRef, useState } from 'react';
import { SystemSettings } from '../types.ts';
import { NAV_GROUPS, mayOpen } from '../nav.ts';
import { BrandMark } from './Brand.tsx';

interface Look { narrow: boolean; closed: string[] }
const KEY = 'xplocore_menu';
const readLook = (): Look => { try { return { narrow: false, closed: [], ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { narrow: false, closed: [] }; } };

interface SidebarProps {
  settings: SystemSettings;
  tab: string;
  /** The pointer or the keyboard has reached a menu entry. */
  onPoint: (tab: string) => void;
  /** Small numbers next to an entry. */
  badges: Record<string, number>;
  /** Phones: the menu slides in. */
  open: boolean;
  onClose: () => void;
  onWidth: (narrow: boolean) => void;
}

const Sidebar: React.FC<SidebarProps> = ({ settings, tab, onPoint, badges, open, onClose, onWidth }) => {
  const [look, setLook] = useState(readLook);
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(look)); onWidth(look.narrow); }, [look, onWidth]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open, onClose]);
  const narrow = look.narrow && !open, list = useRef<HTMLDivElement>(null);
  // The menu is long: keep the open screen visible in it.
  useEffect(() => { list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [tab, open]);
  const toggleGroup = (title: string) => setLook(l => ({ ...l, closed: l.closed.includes(title) ? l.closed.filter(t => t !== title) : [...l.closed, title] }));
  const groups = NAV_GROUPS.map(g => ({ ...g, items: g.items.filter(mayOpen) })).filter(g => g.items.length);

  return (
    <>
      {open && <div className="fixed inset-0 bg-slate-900/60 z-30 lg:hidden" onClick={onClose} aria-hidden="true" />}
      <nav aria-label="Main menu" className={`no-print fixed inset-y-0 left-0 z-40 bg-white border-r border-slate-200 flex-col transition-[transform,width] duration-200 w-72 ${narrow ? 'lg:w-[4.5rem]' : 'lg:w-64'} ${open ? 'flex translate-x-0 shadow-2xl' : '-translate-x-full hidden lg:flex lg:translate-x-0'}`}>
        <div className={`h-16 shrink-0 flex items-center gap-3 border-b border-slate-200 ${narrow ? 'justify-center' : 'px-5'}`}>
          <BrandMark settings={settings} className="w-9 h-9 text-base" />
          {!narrow && <p className="font-bold text-slate-800 poppins truncate flex-1">{settings.software_name}</p>}
          {open && <button type="button" aria-label="Close menu" onClick={onClose} className="lg:hidden w-10 h-10 rounded-xl text-slate-500 hover:bg-slate-100"><i className="fas fa-xmark" aria-hidden="true"></i></button>}
        </div>
        <div ref={list} className={`flex-1 overflow-y-auto custom-scrollbar py-4 space-y-4 ${narrow ? 'px-2' : 'px-3'}`}>
          {groups.map(g => {
            const shut = !narrow && look.closed.includes(g.title) && !g.items.some(i => i.id === tab);
            return (
              <div key={g.title}>
                {narrow ? <div className="border-t border-slate-200 mb-3 first:hidden" aria-hidden="true"></div> : (
                  <button type="button" aria-expanded={!shut} onClick={() => toggleGroup(g.title)} className="w-full px-3 py-1 mb-1 flex items-center justify-between text-xs font-semibold text-slate-500 hover:text-slate-800">
                    {g.title}<i className={`fas fa-chevron-down text-[9px] transition-transform ${shut ? '-rotate-90' : ''}`} aria-hidden="true"></i>
                  </button>
                )}
                {!shut && (
                  <ul className="space-y-0.5">
                    {g.items.map(i => {
                      const here = tab === i.id, n = badges[i.id];
                      return (
                        <li key={i.id}>
                          <a href={`#/${i.id}`} title={narrow ? i.label : undefined} aria-label={narrow ? i.label : undefined} aria-current={here ? 'page' : undefined} onClick={onClose} onPointerEnter={() => onPoint(i.id)} onFocus={() => onPoint(i.id)}
                            className={`relative w-full flex items-center gap-3 rounded-xl text-sm font-medium transition ${narrow ? 'justify-center h-11' : 'px-3 py-2.5'} ${here ? 'bg-primary-600 text-white font-semibold' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}>
                            <i className={`fas ${i.icon} w-5 text-center ${here ? '' : 'text-slate-500'}`} aria-hidden="true"></i>
                            {!narrow && <span className="flex-1 text-left truncate">{i.label}</span>}
                            {!!n && <span className={`${narrow ? 'absolute top-1 right-1 px-1.5 text-[10px]' : 'px-2 py-0.5 text-xs'} rounded-full font-bold ${here ? 'bg-[#fff] text-primary-700' : 'bg-amber-100 text-amber-800'}`}>{n > 99 ? '99+' : n}</span>}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
        <button type="button" onClick={() => setLook(l => ({ ...l, narrow: !l.narrow }))} aria-label={narrow ? 'Widen the menu' : 'Narrow the menu'} title={narrow ? 'Widen the menu' : undefined}
          className={`hidden lg:flex shrink-0 h-12 items-center gap-3 border-t border-slate-200 text-sm text-slate-500 hover:bg-slate-50 hover:text-slate-800 ${narrow ? 'justify-center' : 'px-6'}`}>
          <i className={`fas ${narrow ? 'fa-angles-right' : 'fa-angles-left'}`} aria-hidden="true"></i>{!narrow && 'Narrow menu'}
        </button>
      </nav>
    </>
  );
};
export default Sidebar;

import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { InventoryItem, PersonRef } from '../types.ts';
import { matchesSearch } from '../lib/text.ts';
import { inputCls, labelCls } from './ui.tsx';

export interface PickerOption { value: string; label: string; hint?: string; /** More words to find it by. */ words?: string }
interface PickerProps {
  label: string; options: PickerOption[]; value: string;
  /** `text` is what was typed when `free` allows something that is not in the list. */
  onChange: (value: string, text: string) => void;
  text?: string; free?: boolean; hint?: React.ReactNode; required?: boolean; disabled?: boolean; placeholder?: string; className?: string; autoFocus?: boolean;
}
const SHOWN = 60;

/** Choose one of many by typing a part of it. Works with the keyboard and on phones. */
const Picker: React.FC<PickerProps> = ({ label, options, value, onChange, text = '', free, hint, required, disabled, placeholder = 'Type to search…', className = '', autoFocus }) => {
  const id = useId(), input = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null);
  const [typed, setTyped] = useState<string | null>(null);     // null = not typing: shows what was chosen
  const [open, setOpen] = useState(false), [active, setActive] = useState(0);
  const [box, setBox] = useState<React.CSSProperties>({});
  const chosen = options.find(o => o.value === value), shown = typed ?? (value ? chosen?.label || value : text);
  const found = useMemo(() => options.filter(o => !typed || matchesSearch(typed, [o.label, o.hint, o.words, o.value])), [options, typed]);
  const own = free && typed?.trim() && !options.some(o => o.label.toLowerCase() === typed.trim().toLowerCase()) ? typed.trim() : '';
  const rows: PickerOption[] = [...found.slice(0, SHOWN), ...(own ? [{ value: '', label: own, hint: 'Not in the list' }] : [])];

  const place = () => {
    const r = input.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12, up = below < 180 && r.top > below;
    setBox({ left: r.left, width: r.width, maxHeight: Math.min(320, up ? r.top - 12 : below), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const move = (e: Event) => { if (!list.current?.contains(e.target as Node)) place(); };
    window.addEventListener('scroll', move, true); window.addEventListener('resize', move);
    return () => { window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move); };
  }, [open]);
  useEffect(() => { document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, id]);
  // The browser then says why the form cannot be sent.
  useEffect(() => { input.current?.setCustomValidity(required && !value && !(free && shown.trim()) && shown ? 'Choose one from the list' : ''); });

  const choose = (o?: PickerOption) => { if (o) onChange(o.value, o.value ? '' : o.label); setTyped(null); setOpen(false); };
  const start = () => { if (!disabled) { setOpen(true); setActive(Math.max(0, value && typed === null ? found.findIndex(o => o.value === value) : 0)); } };
  const leave = () => {
    if (typed !== null) {
      const exact = options.find(o => o.label.toLowerCase() === typed.trim().toLowerCase());
      if (!typed.trim()) onChange('', ''); else if (exact) onChange(exact.value, ''); else if (free) onChange('', typed.trim());
    }
    setTyped(null); setOpen(false);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) start(); else if (rows.length) setActive(a => (a + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter' && open && typed !== null && rows.length) { e.preventDefault(); choose(rows[Math.min(active, rows.length - 1)]); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); choose(rows[active]); }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); setTyped(null); setOpen(false); }
  };
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label htmlFor={id} className={labelCls}>{label}</label>
      <div className="relative">
        <input ref={input} id={id} type="text" role="combobox" autoComplete="off" autoFocus={autoFocus} aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && rows.length ? `${id}-${active}` : undefined}
          aria-describedby={hint ? `${id}-hint` : undefined} required={required} disabled={disabled} placeholder={placeholder} className={`${inputCls} pr-10`} value={shown}
          onFocus={e => e.target.select()} onClick={start} onChange={e => { setTyped(e.target.value); setActive(0); setOpen(true); }} onKeyDown={onKey} onBlur={leave} />
        {(value || text) && !disabled && !open
          ? <button type="button" aria-label={`Clear ${label}`} onClick={() => { onChange('', ''); input.current?.focus(); }} className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 text-slate-500 hover:text-slate-800"><i className="fas fa-xmark" aria-hidden="true"></i></button>
          : <i className="fas fa-chevron-down absolute right-4 top-1/2 -translate-y-1/2 text-xs text-slate-500 pointer-events-none" aria-hidden="true"></i>}
      </div>
      {hint && <p id={`${id}-hint`} className="text-xs text-slate-500">{hint}</p>}
      {open && createPortal(
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} style={box} onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()}
          className="fixed z-[60] overflow-y-auto custom-scrollbar py-1.5 bg-white border border-slate-200 rounded-xl shadow-xl">
          {rows.map((o, i) => (
            <li key={`${o.value}-${i}`} id={`${id}-${i}`} role="option" aria-selected={o.value === value && !!value} onClick={() => choose(o)} onMouseMove={() => setActive(i)}
              className={`px-4 py-2 cursor-pointer ${i === active ? 'bg-slate-100' : ''}`}>
              <span className={`block text-sm ${o.value === value && value ? 'font-semibold text-primary-700' : 'text-slate-800'}`}>{o.label}</span>
              {o.hint && <span className="block text-xs text-slate-500">{o.hint}</span>}
            </li>
          ))}
          {!rows.length && <li className="px-4 py-3 text-sm text-slate-500">Nothing found</li>}
          {found.length > SHOWN && <li className="px-4 py-2 text-xs text-slate-500">{found.length - SHOWN} more. Type to narrow the list.</li>}
        </ul>, document.body)}
    </div>
  );
};
export default Picker;

type Rest = Omit<PickerProps, 'options'>;
/** Choose a staff member. */
export const PersonPicker: React.FC<Rest & { people: PersonRef[] }> = ({ people, ...rest }) => {
  const options = useMemo(() => people.map(p => ({ value: p.id, label: p.name, hint: p.department || undefined })), [people]);
  return <Picker {...rest} options={options} />;
};
/** Choose an asset by its name, tag, serial number or holder. */
export const AssetPicker: React.FC<Rest & { items: InventoryItem[] }> = ({ items, ...rest }) => {
  const options = useMemo(() => items.map(i => ({ value: i.id, label: i.name, hint: [i.id, i.serial, i.assignedTo && `with ${i.assignedTo}`].filter(Boolean).join(' · '), words: `${i.category || ''} ${i.model || ''} ${i.location || ''}` })), [items]);
  return <Picker {...rest} options={options} />;
};

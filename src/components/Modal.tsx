import React, { useEffect, useId, useRef } from 'react';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** When false, Escape does nothing (forced flows). Default true. */
  dismissable?: boolean;
  /** Accessible label for the close button. */
  closeLabel?: string;
  size?: 'sm' | 'md' | 'lg';
}

const WIDTH = { sm: 'sm:max-w-md', md: 'sm:max-w-2xl', lg: 'sm:max-w-4xl' };
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]';
const stack: symbol[] = [];            // only the topmost dialog reacts to keys

/**
 * Dialog shell: full height on phones, keeps keyboard focus inside, Escape
 * closes it. Clicking the backdrop does not, so a slip of the mouse cannot
 * throw away a half-filled form.
 */
const Modal: React.FC<ModalProps> = ({ title, onClose, children, dismissable = true, closeLabel = 'Close', size = 'md' }) => {
  const panel = useRef<HTMLDivElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const titleId = useId();

  useEffect(() => {
    const me = Symbol('modal');
    stack.push(me);
    const previous = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me) return;
      if (e.key === 'Escape' && dismissable) { e.stopPropagation(); latestClose.current(); return; }
      if (e.key !== 'Tab' || !panel.current) return;
      const els = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.offsetParent !== null);
      if (!els.length) return;
      const first = els[0], last = els[els.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || at === panel.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      stack.splice(stack.indexOf(me), 1);
      if (!stack.length) document.body.style.overflow = '';
      previous?.focus?.();
    };
  }, [dismissable]);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
      <div className="absolute inset-0 bg-slate-900/60" aria-hidden="true"></div>
      <div
        ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className={`relative bg-white w-full ${WIDTH[size]} rounded-t-2xl sm:rounded-2xl shadow-2xl animate-modalSlideIn ${size === 'sm' ? 'max-h-[92dvh]' : 'h-[94dvh] sm:h-auto sm:max-h-[90dvh]'} flex flex-col overflow-hidden outline-none`}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id={titleId} className="text-lg font-bold text-slate-800 poppins">{title}</h2>
          <button type="button" onClick={onClose} aria-label={closeLabel} title={closeLabel} className="w-10 h-10 shrink-0 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition flex items-center justify-center">
            <i className={`fas ${closeLabel === 'Close' ? 'fa-times' : 'fa-sign-out-alt'}`} aria-hidden="true"></i>
          </button>
        </div>
        <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar">{children}</div>
      </div>
    </div>
  );
};

export default Modal;

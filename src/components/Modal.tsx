import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** When false, Escape does nothing (forced flows). Default true. */
  dismissable?: boolean;
  /** Accessible label for the close button. */
  closeLabel?: string;
  size?: 'sm' | 'md' | 'lg';
  /** Without the line at the top and near the top of the page; the title is only read out. The content needs its own way to close. */
  bare?: boolean;
}

const WIDTH = { sm: 'sm:max-w-md', md: 'sm:max-w-2xl', lg: 'sm:max-w-4xl' };
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]';
const stack: symbol[] = [];            // only the topmost dialog reacts to keys
const closers = new Map<symbol, () => void>();

/*
 * The Back button (on phones: the gesture) closes the open dialog instead of
 * leaving the page. An open dialog adds one history entry for the same address;
 * going back from it closes the dialog. The entry stays when a dialog is closed
 * normally, and is skipped without the user noticing.
 */
const marked = () => !!window.history.state?.dialog;
let onMark = false, page = '';
const mark = () => { if (!marked()) window.history.pushState({ dialog: true }, ''); onMark = true; page = window.location.href; };
window.addEventListener('popstate', () => {
  const left = onMark;
  onMark = marked();
  if (window.location.href !== page && !onMark) return;          // a real move to another screen
  const top = stack[stack.length - 1];
  if (top) {
    if (stack.length > 1 || !closers.has(top)) mark();        // more dialogs below, or one that must be answered
    closers.get(top)?.();
  } else if (onMark || (left && !marked())) window.history.back();
});
window.addEventListener('hashchange', () => { onMark = marked(); });

/**
 * Dialog shell: full height on phones, keeps keyboard focus inside, Escape
 * closes it. Clicking the backdrop does not, so a slip of the mouse cannot
 * throw away a half-filled form.
 */
const Modal: React.FC<ModalProps> = ({ title, onClose, children, dismissable = true, closeLabel = 'Close', size = 'md', bare }) => {
  const panel = useRef<HTMLDivElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const titleId = useId();

  useEffect(() => {
    const me = Symbol('modal');
    stack.push(me);
    if (dismissable) closers.set(me, () => latestClose.current());
    mark();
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
      closers.delete(me);
      if (!stack.length) document.body.style.overflow = '';
      previous?.focus?.();
    };
  }, [dismissable]);

  // Drawn on top of the whole page, so no parent can clip it or cover it with the menu.
  return createPortal(
    <div className={`fixed inset-0 z-50 flex items-end justify-center sm:p-4 ${bare ? 'sm:items-start sm:pt-[10dvh]' : 'sm:items-center'}`}>
      <div className="absolute inset-0 bg-slate-900/60" aria-hidden="true"></div>
      <div
        ref={panel} role="dialog" aria-modal="true" aria-labelledby={bare ? undefined : titleId} aria-label={bare ? title : undefined} tabIndex={-1}
        className={`relative bg-white w-full ${WIDTH[size]} rounded-t-2xl sm:rounded-2xl shadow-2xl animate-modalSlideIn ${size === 'sm' ? 'max-h-[92dvh]' : 'h-[94dvh] sm:h-auto sm:max-h-[90dvh]'} flex flex-col overflow-hidden outline-none`}
      >
        {bare ? children : <>
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 id={titleId} className="text-lg font-bold text-slate-800 poppins">{title}</h2>
          <button type="button" onClick={onClose} aria-label={closeLabel} title={closeLabel} className="w-10 h-10 shrink-0 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition flex items-center justify-center">
            <i className={`fas ${closeLabel === 'Close' ? 'fa-times' : 'fa-sign-out-alt'}`} aria-hidden="true"></i>
          </button>
        </div>
        <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar">{children}</div>
        </>}
      </div>
    </div>,
    document.body
  );
};

export default Modal;

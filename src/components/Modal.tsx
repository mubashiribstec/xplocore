import React, { useEffect, useRef } from 'react';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** When false, Escape and the backdrop do nothing (forced flows). Default true. */
  dismissable?: boolean;
  /** Accessible label for the close button. */
  closeLabel?: string;
}

/**
 * Dialog shell. Escape closes it; clicking the backdrop does not, so a slip of
 * the mouse cannot throw away a half-filled form.
 */
const Modal: React.FC<ModalProps> = ({ title, onClose, children, dismissable = true, closeLabel = 'Close' }) => {
  const panel = useRef<HTMLDivElement>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && dismissable) { e.stopPropagation(); latestClose.current(); } };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      previous?.focus?.();
    };
  }, [dismissable]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" aria-hidden="true"></div>
      <div
        ref={panel} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className="relative bg-white w-full max-w-2xl rounded-3xl shadow-2xl animate-modalSlideIn max-h-[90vh] flex flex-col overflow-hidden outline-none"
      >
        <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-white sticky top-0">
          <h3 className="text-xl font-bold text-slate-800 poppins">{title}</h3>
          <button
            type="button" onClick={onClose} aria-label={closeLabel} title={closeLabel}
            className="w-10 h-10 rounded-full bg-slate-50 text-slate-400 hover:bg-rose-50 hover:text-rose-500 transition flex items-center justify-center"
          >
            <i className={`fas ${closeLabel === 'Close' ? 'fa-times' : 'fa-sign-out-alt'}`}></i>
          </button>
        </div>
        <div className="p-5 sm:p-8 overflow-y-auto custom-scrollbar">{children}</div>
      </div>
    </div>
  );
};

export default Modal;

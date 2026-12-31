import React, { useEffect, useState } from 'react';
import Modal from './Modal.tsx';
import { Button, Field, inputCls } from './ui.tsx';

interface Options {
  title: string;
  body?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  /** Ask for text as well; the promise then resolves to the text. */
  input?: { label: string; type?: 'text' | 'password'; /** Text that must be typed exactly. */ match?: string; placeholder?: string; optional?: boolean; /** More than one line. */ long?: boolean; /** What stands there to begin with. */ value?: string };
}
type Pending = Options & { resolve: (v: string | null) => void };

let show: ((p: Pending) => void) | null = null;
const open = (o: Options) => new Promise<string | null>(resolve => { if (show) show({ ...o, resolve }); else resolve(null); });

/** Ask for confirmation. Resolves to true or false. */
export const confirmDialog = async (o: Options): Promise<boolean> => (await open(o)) !== null;
/** Ask for a line of text. Resolves to the text, or null when cancelled. */
export const promptDialog = (o: Options & { input: NonNullable<Options['input']> }): Promise<string | null> => open(o);

/** Declining leave: the reason goes to the person. Null = cancelled. */
export const askRejectReason = (name: string) => promptDialog({
  title: `Decline the leave of ${name}?`, tone: 'danger', confirmLabel: 'Decline', input: { label: 'Reason (the person sees this)', optional: true }
});

/** Rendered once, next to the app. */
export const ConfirmHost: React.FC = () => {
  const [p, setP] = useState<Pending | null>(null);
  const [text, setText] = useState('');
  useEffect(() => { show = (next) => { setText(next.input?.value || ''); setP(prev => { prev?.resolve(null); return next; }); }; return () => { show = null; }; }, []);
  if (!p) return null;
  const done = (v: string | null) => { p.resolve(v); setP(null); };
  const ready = !p.input || (p.input.match ? text === p.input.match : p.input.optional || text.trim().length > 0);
  return (
    <Modal title={p.title} size="sm" onClose={() => done(null)}>
      <form onSubmit={e => { e.preventDefault(); if (ready) done(p.input ? text : ''); }} className="space-y-5">
        {p.body && <div className="text-sm text-slate-600 leading-relaxed whitespace-pre-line">{p.body}</div>}
        {p.input && (
          <Field label={p.input.label}>
            {p.input.long ? <textarea autoFocus rows={4} maxLength={2000} className={inputCls} value={text} onChange={e => setText(e.target.value)} />
              : <input autoFocus type={p.input.type || 'text'} autoComplete={p.input.type === 'password' ? 'current-password' : 'off'} placeholder={p.input.placeholder} className={inputCls} value={text} onChange={e => setText(e.target.value)} />}
          </Field>
        )}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <Button tone="secondary" onClick={() => done(null)}>{p.cancelLabel || 'Cancel'}</Button>
          <Button type="submit" tone={p.tone || 'primary'} disabled={!ready} autoFocus={!p.input}>{p.confirmLabel || 'Confirm'}</Button>
        </div>
      </form>
    </Modal>
  );
};

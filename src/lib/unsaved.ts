import { useEffect } from 'react';
import { confirmDialog } from '../components/Confirm.tsx';

/** Screens and dialogs report here while something is typed in and not saved, so that a slip does not throw it away. */
const open = new Set<symbol>();
export const unsaved = { add: (key: symbol) => { open.add(key); }, drop: (key: symbol) => { open.delete(key); }, any: () => open.size > 0 };
window.addEventListener('beforeunload', e => { if (open.size) e.preventDefault(); });

export const useUnsaved = (on: boolean) => useEffect(() => {
  if (!on) return;
  const key = Symbol('screen');
  open.add(key);
  return () => { open.delete(key); };
}, [on]);

/** True when nothing would be lost, or when the person agrees to that. `key` asks for one dialog only. */
export const mayLeave = async (key?: symbol): Promise<boolean> => {
  if (key ? !open.has(key) : !open.size) return true;
  if (!(await confirmDialog({ title: 'Leave without saving?', body: 'What you have entered here will be lost.', confirmLabel: 'Leave without saving', cancelLabel: 'Stay here', tone: 'danger' }))) return false;
  if (key) open.delete(key); else open.clear();
  return true;
};

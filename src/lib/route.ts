import { useEffect, useRef } from 'react';

/** Addresses look like #/items or, for one record or section, #/items/IBS-AST-000012. */
export interface Route { tab: string; sub: string }
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export const readRoute = (): Route => {
  const [tab = '', ...rest] = window.location.hash.replace(/^#\/?/, '').split('/');
  return { tab: decode(tab), sub: decode(rest.join('/')) };
};
const write = (tab: string, sub = '') => `#/${[tab, ...(sub ? sub.split('/') : [])].map(encodeURIComponent).join('/')}`;
/** Open a screen, and optionally one record or section on it. */
export const go = (tab: string, sub = '') => { const h = write(tab, sub); if (window.location.hash !== h) window.location.hash = h; };
/** Forget the record in the address, for example after its window was closed. */
export const dropSub = () => { const r = readRoute(); if (r.sub) { window.history.replaceState(window.history.state, '', write(r.tab)); window.dispatchEvent(new Event('xplocore:address')); } };
/**
 * Does once what the address asks for, as soon as the screen is ready: `new` opens the
 * form, anything else is a record. `open` returns false for what the screen shows itself.
 */
export const useOpened = (sub: string | undefined, open: (sub: string) => void | false, ready = true) => {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => { if (sub && ready && latest.current(sub) !== false) dropSub(); }, [sub, ready]);
};

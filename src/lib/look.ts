/**
 * Light or dark background. The company sets what applies at first (Settings,
 * Look); everyone can choose their own for the computer they sit at. What
 * applies is also kept for public/look.js, which runs before the page is drawn.
 */
export type Look = 'LIGHT' | 'DARK' | 'SYSTEM';
const NOW = 'xplocore_look', OWN = 'xplocore_look_own';
const LOOKS: Look[] = ['LIGHT', 'DARK', 'SYSTEM'];
const read = (key: string): Look | null => { try { const v = localStorage.getItem(key) as Look; return LOOKS.includes(v) ? v : null; } catch { return null; } };
const keep = (key: string, v: Look) => { try { localStorage.setItem(key, v); } catch { /* storage switched off */ } };

const system = window.matchMedia('(prefers-color-scheme: dark)');
let now: Look = read(NOW) || 'LIGHT';

const show = () => {
  const dark = now === 'DARK' || (now === 'SYSTEM' && system.matches), root = document.documentElement;
  if (dark) root.dataset.mode = 'dark'; else delete root.dataset.mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#16202f' : '#ffffff');
};
const set = (v: Look) => { now = v; keep(NOW, v); show(); };

/** The company's setting has arrived: it counts unless this person has chosen. */
export const companyLook = (v?: string) => set(read(OWN) || (LOOKS.includes(v as Look) ? v as Look : 'LIGHT'));
export const chooseLook = (v: Look) => { keep(OWN, v); set(v); };
export const lookNow = () => now;

system.addEventListener('change', show);

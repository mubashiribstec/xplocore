import type { SystemSettings } from '../types.ts';
import { setDateStyle } from './dates.ts';

/** Values shown until the server has answered. */
export const DEFAULT_SETTINGS: SystemSettings = { id: 'GLOBAL', software_name: 'XploCore', primary_color: 'indigo', currency_symbol: 'Rs.' };

let current: SystemSettings = DEFAULT_SETTINGS;
/** The settings as last received; App re-renders everything when they change. */
export const settingsNow = () => current;
export const keepSettings = (s: SystemSettings) => { current = s; setDateStyle(s as Parameters<typeof setDateStyle>[0]); };
/** Name to print on papers. */
export const companyName = () => current.company_name || current.software_name || 'XploCore';

import type { CustomField, FieldDef, LookupCategory, LookupOption } from '../types.ts';
import { statusText } from './text.ts';

/** The dropdown lists and own fields, as received at the start. App re-renders everything when they change. */
let lookups: LookupOption[] = [], fields: CustomField[] = [];
export const keepLists = (l?: LookupOption[], f?: CustomField[]) => { lookups = l || []; fields = f || []; };
/** Tell the app that a list was edited. */
export const listsChanged = () => window.dispatchEvent(new CustomEvent('xplocore:session-changed'));

/** Entries offered in forms. `keep` is a value already stored, which stays selectable even when it was switched off. */
export const optionsOf = (category: LookupCategory, keep?: string | null): [string, string][] => {
  const out = lookups.filter(o => o.category === category && (o.active !== false || o.value === keep)).map(o => [o.value, o.label] as [string, string]);
  return keep && !out.some(([v]) => v === keep) ? [...out, [keep, statusText(keep)]] : out;
};
export const lookupsOf = (category: LookupCategory) => lookups.filter(o => o.category === category && o.active !== false);
/** The name to show for a stored value. Text that somebody typed is shown as it is. */
export const labelOf = (category: LookupCategory, value?: string | null): string =>
  lookups.find(o => o.category === category && o.value === value)?.label || (/\p{Ll}/u.test(value || '') ? value! : statusText(value));

const TYPES: Record<CustomField['type'], FieldDef['type']> = { TEXT: 'text', NUMBER: 'number', DATE: 'date', CHOICE: 'choice', YESNO: 'bool' };
export const customFieldsOf = (entity: CustomField['entity']) => fields.filter(f => f.entity === entity);
/** Own fields as form fields. */
export const customFormFields = (entity: CustomField['entity']): FieldDef[] => customFieldsOf(entity).map(f => ({
  key: f.id, label: f.label, type: TYPES[f.type] || 'text', required: f.required, max: f.type === 'NUMBER' ? undefined : 500, min: f.type === 'NUMBER' ? -1e12 : undefined, step: f.type === 'NUMBER' ? 'any' : undefined,
  options: f.type === 'CHOICE' ? [['', '—'], ...String(f.options || '').split('\n').map(o => o.trim()).filter(Boolean).map(o => [o, o] as [string, string])] : undefined
}));

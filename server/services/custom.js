'use strict';
const { query } = require('../db');
const { bad } = require('../http');
const { can } = require('../authz/permissions');

/**
 * Fields an administrator adds to staff records and assets. Their values are
 * kept together in the `custom` column as { fieldId: value }.
 */
const ENTITIES = ['employees', 'items'];
const TYPES = ['TEXT', 'NUMBER', 'DATE', 'CHOICE', 'YESNO'];
let cache = null;
const bump = () => { cache = null; };
const fieldsOf = async (entity) => {
  if (!cache) cache = Array.from(await query('SELECT * FROM custom_fields ORDER BY sort_order, label'));
  return cache.filter(f => f.entity === entity && f.active);
};
const optionsOf = (f) => String(f.options || '').split('\n').map(s => s.trim()).filter(Boolean);
const parse = (v) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v || '{}') || {}; } catch (_) { return {}; } };
const hidden = (f, user) => !!f.private && !can(user, f.entity === 'items' ? 'inv.manage' : 'hr.private');

const check = (f, value) => {
  const v = typeof value === 'string' ? value.trim() : value;
  if (v === null || v === undefined || v === '') return null;
  if (f.type === 'NUMBER') { const n = Number(v); if (!Number.isFinite(n)) throw bad(`${f.label} must be a number`); return n; }
  if (f.type === 'DATE') { const d = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw bad(`${f.label} must be a date`); return d; }
  if (f.type === 'YESNO') return v === true || /^(1|true|yes|y|on)$/i.test(String(v));
  if (f.type === 'CHOICE') { const hit = optionsOf(f).find(o => o.toLowerCase() === String(v).toLowerCase()); if (!hit) throw bad(`${f.label} must be one of: ${optionsOf(f).join(', ')}`); return hit; }
  return String(v).slice(0, 500);
};

/** Check the values of a form. Fields the caller may not see keep their old value. */
const apply = async (entity, data, current, user, { importing = false } = {}) => {
  const fields = await fieldsOf(entity);
  if (!('custom' in data) && (current || importing)) return;
  const given = parse(data.custom), old = parse(current?.custom), out = { ...old };
  for (const f of fields) {
    if (hidden(f, user)) continue;
    if (f.id in given) out[f.id] = check(f, given[f.id]);
    if (f.required && !importing && (out[f.id] === null || out[f.id] === undefined)) throw bad(`${f.label} is required`);
  }
  for (const k of Object.keys(out)) if (out[k] === null || out[k] === undefined) delete out[k];
  data.custom = Object.keys(out).length ? out : null;
};

/** Turn the stored text into an object, without what the reader may not see. */
const shape = async (entity, rows, user) => {
  const drop = (await fieldsOf(entity)).filter(f => hidden(f, user)).map(f => f.id);
  for (const r of rows) {
    r.custom = parse(r.custom);
    if (r.user_id !== user.id || !user.id) for (const k of drop) delete r.custom[k];
  }
  return rows;
};

module.exports = { ENTITIES, TYPES, fieldsOf, optionsOf, parse, apply, shape, hidden, bump };

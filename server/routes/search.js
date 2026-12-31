'use strict';
const express = require('express');
const { query } = require('../db');
const { h } = require('../http');
const { can, MODULES } = require('../authz/permissions');
const { isOn } = require('../authz/features');
const { employeeScope } = require('../authz/scope');
const { rowsOut } = require('../schema');
const { longDate, orgDay } = require('../time');
const { words, like, searchWhere, matchesWords } = require('../search');
const { listQuery, mayUse } = require('./crud');
const { reportsFor } = require('./reports');
const { GROUPS, FIELDS } = require('../settings-fields');

/**
 * One search over everything the caller may see. Every source follows the rules
 * of its own list: permission, whose records, switched-off parts, private fields.
 * To make something else findable, add an entry to TABLES or FOUND.
 */
const EACH = 6;
const day = (v) => (v ? longDate(v) : null), dayOf = (instant) => day(orgDay(instant));
const ABOUT = { ITEM: 'Needs', PROBLEM: 'Problem with', RETURN: 'Gives back', LOST: 'Cannot find' };

/** Tables with a list of their own. `exact`: columns where the whole text counts as a hit; `last`: shown after the others. */
const TABLES = {
  employees: { label: 'Staff', icon: 'fa-user', perm: 'hr.view', name: 'name', exact: ['id'], last: 'is_active = 0',
    row: r => ({ to: ['employees', r.id], title: r.name, sub: [r.role, r.department, r.id], note: r.is_active ? null : 'Left' }) },
  items: { label: 'Assets', icon: 'fa-cube', perm: 'inv.view', name: 'name', exact: ['id', 'serial'], last: "status IN ('SOLD', 'SCRAPPED', 'LOST')",
    row: r => ({ to: ['items', r.id], title: r.name, sub: [r.id, r.serial, r.assignedTo || r.location], status: r.status }) },
  requests: { label: 'Staff requests', icon: 'fa-hand', name: null, exact: ['id'], order: 'created_at DESC',
    row: r => ({ to: ['requests', r.id], title: `${ABOUT[r.kind] || 'Request:'} ${r.item_name || r.category || 'something'}`, sub: [r.person_name, dayOf(r.created_at)], status: r.status }) },
  maintenance_logs: { label: 'Repairs', icon: 'fa-tools', perm: 'inv.maintenance', name: null, exact: ['id'], order: 'startDate DESC', more: ', (SELECT i.name FROM items i WHERE i.id = t.itemId) AS item_name',
    row: r => ({ to: ['maintenance', r.id], title: r.item_name || r.itemId, sub: [r.id, r.description, day(r.startDate)], status: r.status }) },
  gate_passes: { label: 'Gate passes', icon: 'fa-ticket-alt', name: null, exact: ['id'], order: 'date DESC',
    row: r => ({ to: ['gate_pass', r.id], title: r.itemName, sub: [r.id, r.personName, day(r.date)], status: r.status }) },
  suppliers: { label: 'Suppliers', icon: 'fa-truck-loading', perm: 'sys.suppliers', name: 'name', exact: [], row: r => ({ to: ['suppliers', r.id], title: r.name, sub: [r.contact_person, r.phone] }) },
  licenses: { label: 'Software licences', icon: 'fa-key', name: 'softwareName', exact: [], row: r => ({ to: ['licenses', r.id], title: r.softwareName, sub: [r.supplier, r.expiryDate && `until ${day(r.expiryDate)}`] }) },
  departments: { label: 'Departments', icon: 'fa-building', perm: 'hr.departments', name: 'name', exact: [], row: r => ({ to: ['departments', r.id], title: r.name, sub: [r.manager || r.head] }) },
  stock_checks: { label: 'Stock checks', icon: 'fa-clipboard-check', name: null, exact: ['id'], order: 'started_at DESC', row: r => ({ to: ['stock-checks', r.id], title: r.title, sub: [dayOf(r.started_at)] }) },
  announcements: { label: 'Announcements', icon: 'fa-bullhorn', name: null, exact: [], order: 'posted_at DESC', row: r => ({ to: ['announcements', r.id], title: r.title, sub: [dayOf(r.posted_at)] }) }
};
const fromTable = (m) => async (user, q) => {
  const t = TABLES[m];
  if (!mayUse(m, user, MODULES[m].read) || !can(user, t.perm)) return null;
  const { whereSql, params } = await listQuery(m, { user, query: { search: q } }), whole = q.trim();
  const hit = t.exact.map(c => `\`${c}\` = ?`).join(' OR ') || '0';
  const order = ['exact_hit DESC', t.last, ...(t.name ? [`\`${t.name}\` LIKE ? DESC`, `\`${t.name}\``] : [t.order])].filter(Boolean).join(', ');
  const rows = await query(
    `SELECT t.*${t.more || ''} FROM (SELECT *, (${hit}) AS exact_hit FROM \`${m}\` ${whereSql} ORDER BY ${order} LIMIT ${EACH + 1}) t ORDER BY ${order}`,
    [...t.exact.map(() => whole), ...params, ...(t.name ? [like(whole).slice(1), like(whole).slice(1)] : [])]
  );
  return rowsOut(m, rows).map((r, i) => ({ ...t.row(r), exact: !!Number(rows[i].exact_hit) }));
};

/** Papers of staff and assets. At least one word must be about the paper itself, not only about whose it is. */
const papers = (sql, own, all, row) => async (scope, q) => {
  const every = searchWhere(all, q), some = words(q).flatMap(w => own.map(c => [`\`${c}\` LIKE ?`, like(w)]));
  if (!every) return null;
  const rows = await query(`SELECT * FROM (${sql} ${scope ? `WHERE ${scope.sql}` : ''}) d WHERE ${every.sql} AND (${some.map(s => s[0]).join(' OR ')}) ORDER BY uploaded_at DESC LIMIT ${EACH + 1}`,
    [...(scope?.params || []), ...every.params, ...some.map(s => s[1])]);
  return rows.map(row);
};
const staffPapers = papers(
  `SELECT d.id, d.uploaded_at, COALESCE(NULLIF(d.title, ''), d.original_filename) AS title, d.original_filename, COALESCE(o.label, d.type) AS kind, e.id AS employee_id, e.name FROM employee_documents d
     JOIN employees e ON e.id = d.employee_id LEFT JOIN lookup_options o ON o.category = 'DOC_TYPE' AND o.value = d.type`,
  ['title', 'original_filename', 'kind'], ['title', 'original_filename', 'kind', 'name'], r => ({ to: ['employees', r.employee_id], title: r.title, sub: [r.name, r.kind] }));

/** Everything else: [id, label, icon, who may, how]. */
const FOUND = [
  ['documents', 'Staff documents', 'fa-file-lines', u => can(u, 'hr.documents'), (u, q) => staffPapers(employeeScope(u, 'e'), q)],
  ['accounts', 'Accounts', 'fa-user-shield', u => can(u, 'hr.users'), async (u, q) => {
    const s = searchWhere(['username', 'full_name', 'email'], q);
    return s && (await query(`SELECT id, username, full_name, is_active, username = ? AS exact_hit FROM users WHERE ${s.sql} ORDER BY exact_hit DESC, is_active DESC, full_name LIMIT ${EACH + 1}`, [q.trim(), ...s.params]))
      .map(r => ({ to: ['user-mgmt', r.id], title: r.full_name, sub: [`@${r.username}`], note: r.is_active ? null : 'Switched off', exact: !!Number(r.exact_hit) }));
  }],
  ['reports', 'Reports', 'fa-chart-column', u => can(u, 'reports.view'), (u, q) => reportsFor(u).filter(r => matchesWords(q, [r.title, r.hint, r.group, 'report'])).map(r => ({ to: ['reports', r.id], title: r.title, sub: [r.hint] }))],
  ['settings', 'Settings', 'fa-gear', u => can(u, 'system.settings'), (_u, q) => {
    const groups = new Map(GROUPS.filter(g => !g.feature || isOn(g.feature)).map(g => [g.id, g]));
    const found = Object.entries(FIELDS).filter(([k, f]) => groups.has(f.group) && matchesWords(q, [f.label, f.hint, groups.get(f.group).title, k.replaceAll('_', ' ')]));
    const named = ([, f]) => Number(matchesWords(q, [f.label]));
    return [
      ...[...groups.values()].filter(g => matchesWords(q, [g.title])).map(g => ({ to: ['settings', g.id], title: g.title, sub: [g.hint] })),
      ...found.sort((a, b) => named(b) - named(a)).map(([k, f]) => ({ to: ['settings', `${f.group}/${k}`], title: f.label, sub: [groups.get(f.group).title] }))
    ];
  }]
];

const router = express.Router();
router.get('/search', h(async (req, res) => {
  const q = String(req.query.q || '').slice(0, 100);
  if (q.trim().length < 2) return res.json([]);
  const sources = [
    ...Object.entries(TABLES).map(([m, t]) => [m, t.label, t.icon, () => true, fromTable(m)]),
    ...FOUND.filter(f => f[3](req.user))
  ];
  const groups = await Promise.all(sources.map(async ([id, label, icon, , find]) => {
    const rows = (await find(req.user, q)) || [];
    return { id, label, icon, more: rows.length > EACH, rows: rows.slice(0, EACH).map(r => ({ ...r, sub: (r.sub || []).filter(Boolean).join(' · ').slice(0, 160) })) };
  }));
  // Whoever types a whole tag or number means exactly that one.
  const hit = (g) => Number(g.rows.some(r => r.exact));
  res.json(groups.filter(g => g.rows.length).sort((a, b) => hit(b) - hit(a)));
}));

module.exports = { router };

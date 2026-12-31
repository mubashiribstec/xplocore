'use strict';
const settings = require('../settings');
const { sendMail, isConfigured } = require('../mailer');
const { escapeHtml } = require('../http');
const { fetchRole, effectivePerms, departmentsOf } = require('../auth/middleware');
const { switchedOff } = require('../authz/features');
const { personInScope } = require('../authz/scope');

// E-mails go out one after the other, so an announcement to everyone does not
// open hundreds of connections to the mail server.
const queue = [];
let sending = false;
const pump = async () => {
  if (sending) return;
  sending = true;
  while (queue.length) await sendMail(queue.shift()).catch(e => console.warn('[mail]', e.message));
  sending = false;
};
const post = (mail) => { queue.push(mail); pump(); };

const TITLES = {
  LEAVE: 'Leave', ATTENDANCE: 'Attendance', PAYROLL: 'Payslip', LOAN: 'Advance or loan', REQUEST: 'Request',
  ANNOUNCEMENT: 'Announcement', DOCUMENT: 'Staff document', PROBATION: 'Probation', ASSET: 'Assets', INFO: 'Message'
};

/**
 * Tell one person something. `event` names the setting (notify_<event>) that
 * decides between alert and e-mail, alert only, and nothing. `link` is the page
 * it is about ("leaves", "items/AST-000001"). Inside withTx the e-mail waits for
 * the commit.
 */
const notify = async (conn, recipientId, { sender = 'System', message, type = 'INFO', event = null, link = null }) => {
  if (!recipientId || !message) return;
  const channel = event ? settings.get()[`notify_${event}`] || 'BOTH' : 'BOTH';
  if (channel === 'OFF') return;
  await conn.query(
    'INSERT INTO notifications (recipient_id, sender_name, message, type, link, is_read, timestamp) VALUES (?, ?, ?, ?, ?, 0, UTC_TIMESTAMP())',
    [recipientId, String(sender).slice(0, 100), String(message), String(type).slice(0, 50), link ? String(link).slice(0, 120) : null]
  );
  if (channel !== 'BOTH' || !isConfigured()) return;
  const u = (await conn.query('SELECT email FROM users WHERE id = ? AND is_active = TRUE', [recipientId]))[0];
  if (!u?.email) return;
  const site = String(settings.get().public_url || '').replace(/\/$/, ''), base = site && link ? `${site}/#/${link}` : site;
  const mail = {
    to: u.email, subject: `${settings.get().software_name || 'XploCore'}: ${TITLES[type] || type}`,
    text: `${message}\n\n— ${sender}${base ? `\n${base}` : ''}`,
    html: `<p>${escapeHtml(message).replace(/\n/g, '<br>')}</p><p style="color:#64748b">— ${escapeHtml(sender)}</p>${base ? `<p><a href="${escapeHtml(base)}">Open ${escapeHtml(settings.get().software_name || 'XploCore')}</a></p>` : ''}`
  };
  if (conn.afterCommit) conn.afterCommit.push(() => post(mail)); else post(mail);
};

/** Active accounts that hold a permission and may see the given person. Admins are marked, so callers can prefer others. */
const holders = async (conn, perm, person = null) => {
  if (switchedOff().has(perm)) return [];
  const out = [];
  for (const u of await conn.query(`SELECT u.id, u.role, u.department, u.permission_overrides, u.scope_departments,
      (SELECT e.id FROM employees e WHERE e.user_id = u.id LIMIT 1) AS employee_id FROM users u WHERE u.is_active = TRUE`)) {
    const role = await fetchRole(u.role), isAdmin = u.role === 'ADMIN';
    if (!effectivePerms(role, u).has(perm)) continue;
    const who = { id: u.id, employee_id: u.employee_id, isAdmin, scope: role.scope, assetScope: isAdmin ? 'ALL' : role.assetScope, departments: departmentsOf(u) };
    if (person && !(await personInScope(conn, who, person))) continue;
    out.push(who);
  }
  return out;
};

/**
 * Who should hear about something a person asks for: their team lead and manager
 * when those may decide, else everyone else who may, else the administrators.
 */
const decidersFor = async (conn, perm, person, exceptId = null) => {
  const all = (await holders(conn, perm, person)).filter(u => u.id !== exceptId && u.id !== person.user_id);
  const boss = person.employee_id
    ? (await conn.query('SELECT COALESCE(e.team_lead_id, u.team_lead_id) AS a, COALESCE(e.manager_id, u.manager_id) AS b FROM employees e LEFT JOIN users u ON u.id = e.user_id WHERE e.id = ?', [person.employee_id]))[0]
    : (await conn.query('SELECT team_lead_id AS a, manager_id AS b FROM users WHERE id = ?', [person.user_id]))[0];
  const direct = all.filter(u => u.id === boss?.a || u.id === boss?.b);
  const others = all.filter(u => !u.isAdmin);
  return (direct.length ? direct : others.length ? others : all).map(u => u.id);
};
const notifyAll = async (conn, ids, what) => { for (const id of new Set(ids)) await notify(conn, id, what); };

/** Everyone an announcement is meant for, except its author. */
const notifyAudience = async (conn, a, author) => {
  if (settings.get().notify_announcement === 'OFF') return;
  const rows = await conn.query('SELECT id, role, department, scope_departments FROM users WHERE is_active = TRUE AND id <> ?', [author.id]);
  const meant = rows.filter(u => !a.audience || a.audience === 'ALL' || (a.audience === 'ROLE' ? u.role === a.audience_value : departmentsOf(u).includes(a.audience_value)));
  await notifyAll(conn, meant.map(u => u.id), {
    sender: author.full_name, type: 'ANNOUNCEMENT', event: 'announcement', link: `announcements/${a.id}`, message: `${a.title}${a.needs_ack ? ' (please confirm that you have read it)' : ''}`
  });
};

module.exports = { notify, notifyAll, holders, decidersFor, notifyAudience };

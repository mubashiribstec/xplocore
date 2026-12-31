'use strict';
const { query, withTx } = require('./db');
const settings = require('./settings');
const { orgToday } = require('./time');
const { logAudit } = require('./audit');
const { bumpUserCache } = require('./auth/middleware');
const sessions = require('./auth/sessions');
const { isOn } = require('./authz/features');
const attendance = require('./services/attendance');
const salaries = require('./services/salaries');
const reminders = require('./services/reminders');
const backup = require('./backup');

/** Staff whose last day has passed become inactive, together with their login. Safe to repeat. */
const closeLeavers = () => withTx(async (conn) => {
  const rows = await conn.query(
    `SELECT e.id, e.user_id FROM employees e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.is_active = TRUE AND e.leaving_date < ? AND (u.id IS NULL OR u.role <> 'ADMIN') FOR UPDATE`, [orgToday()]
  );
  for (const r of rows) {
    await conn.query('UPDATE employees SET is_active = 0 WHERE id = ?', [r.id]);
    if (!r.user_id) continue;
    await conn.query('UPDATE users SET is_active = 0 WHERE id = ?', [r.user_id]);
    await sessions.endAll(conn, r.user_id);
  }
  return rows;
});

const cleanUp = async () => {
  const s = settings.get();
  if (Number(s.audit_retention_days) > 0) await query('DELETE FROM audit_logs WHERE timestamp < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)', [Number(s.audit_retention_days)]);
  if (Number(s.notification_retention_days) > 0) await query('DELETE FROM notifications WHERE is_read = 1 AND timestamp < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)', [Number(s.notification_retention_days)]);
  await query('UPDATE users SET password_reset_hash = NULL, password_reset_expires = NULL WHERE password_reset_expires < UTC_TIMESTAMP()');
  await query('DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP()');
  await query('DELETE FROM login_attempts WHERE last_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 DAY) AND (locked_until IS NULL OR locked_until < UTC_TIMESTAMP())');
};

const runDaily = async () => {
  const left = await closeLeavers();
  for (const r of left) { bumpUserCache(r.user_id); await logAudit('SYSTEM', 'UPDATE', 'employees', r.id, 'leaving date passed'); }
  await withTx(salaries.applyDue);                                             // rises agreed for this month
  if (isOn('attendance')) await withTx(conn => attendance.closeForgotten(conn, reminders.remindOnce));
  await withTx(reminders.run);
  await cleanUp();
};

/** The backup of the day. When it fails, those who look after backups hear about it once a day. */
const dailyBackup = async () => {
  try {
    const made = await backup.daily();
    if (made) await logAudit('SYSTEM', 'CREATE', 'backup', made.name);
  } catch (e) {
    console.error('[backup]', e.message);
    await withTx(conn => reminders.tellAll(conn, [{ key: `backup:${orgToday()}`, text: e.message }], 'system.backup', { type: 'SYSTEM', page: 'settings/data', title: () => 'The daily backup could not be made.' }));
  }
};

/** Hourly, so the change of day is picked up soon after midnight in any time zone. */
const startJobs = () => {
  const run = () => !backup.isRestoring() && runDaily().catch(e => console.error('[jobs]', e.message)).then(dailyBackup).catch(e => console.error('[backup]', e.message));
  run();
  setInterval(run, 60 * 60 * 1000).unref();
  setInterval(() => settings.load().catch(() => {}), 10 * 1000).unref();
};

module.exports = { startJobs, runDaily, dailyBackup };

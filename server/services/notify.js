'use strict';
const settings = require('../settings');
const { sendMail, isConfigured } = require('../mailer');
const { escapeHtml } = require('../http');

/** In-app notification (+ best-effort e-mail). Call after the transaction commits or inside it with its conn. */
const notify = async (conn, recipientId, { sender = 'System', message, type = 'INFO' }) => {
  if (!recipientId || !message) return;
  await conn.query(
    'INSERT INTO notifications (recipient_id, sender_name, message, type, is_read, timestamp) VALUES (?, ?, ?, ?, 0, UTC_TIMESTAMP())',
    [recipientId, String(sender).slice(0, 100), String(message), String(type).slice(0, 50)]
  );
  if (!isConfigured()) return;
  try {
    const u = await conn.query('SELECT email FROM users WHERE id = ? AND is_active = TRUE', [recipientId]);
    if (u.length && u[0].email) {
      sendMail({
        to: u[0].email,
        subject: `${settings.get().software_name || 'SmartStock'}: ${type}`,
        text: `${message}\n\n— ${sender}`,
        html: `<p>${escapeHtml(message)}</p><p style="color:#94a3b8">— ${escapeHtml(sender)}</p>`
      }).catch(() => {});
    }
  } catch (_) { /* e-mail is best-effort */ }
};

module.exports = { notify };

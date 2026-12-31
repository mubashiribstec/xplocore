'use strict';
const nodemailer = require('nodemailer');
const settings = require('./settings');

let transport = null;
let signature = '';

const getMailer = () => {
  const s = settings.get();
  const key = `${s.smtp_host || ''}|${s.smtp_port || ''}|${s.smtp_user || ''}|${s.smtp_secure ? 1 : 0}|${s.smtp_password || ''}`;
  if (!s.smtp_host) { transport = null; signature = key; return null; }
  if (transport && signature === key) return transport;
  transport = nodemailer.createTransport({
    host: s.smtp_host,
    port: Number(s.smtp_port) || 587,
    secure: !!s.smtp_secure,
    auth: s.smtp_user ? { user: s.smtp_user, pass: s.smtp_password || '' } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 60000          // a wrong address must not keep anybody waiting
  });
  signature = key;
  return transport;
};

const isConfigured = () => !!settings.get().smtp_host;

/** What became of the messages since the software was started; shown on the System health page. */
const state = { sent: null, failed: null, error: '' };

const sendMail = async ({ to, subject, html, text }) => {
  const m = getMailer();
  if (!m) throw new Error('SMTP not configured');
  const s = settings.get();
  try {
    const r = await m.sendMail({ from: s.smtp_from || s.smtp_user || 'no-reply@localhost', to, subject, html, text });
    state.sent = new Date();
    return r;
  } catch (e) { state.failed = new Date(); state.error = String(e.message).slice(0, 200); throw e; }
};

module.exports = { sendMail, isConfigured, state };

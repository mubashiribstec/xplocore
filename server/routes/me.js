'use strict';
const express = require('express');
const { query } = require('../db');
const { h } = require('../http');
const { requireFeature } = require('../authz/features');
const { home } = require('../services/home');
const { slipsOut } = require('../services/payroll');

/** What belongs to the signed-in person. No permission is needed for these. */
const router = express.Router();

router.get('/home', h(async (req, res) => res.json(await home(req.user))));

// The person's own contact details, for the profile form.
router.get('/my/contact', h(async (req, res) => {
  const r = await query('SELECT phone, address, emergency_contact FROM employees WHERE user_id = ? LIMIT 1', [req.user.id]);
  res.json(r[0] || {});
}));

router.get('/my/payslips', requireFeature('payroll'), h(async (req, res) => {
  if (!req.user.employee_id) return res.json([]);
  const rows = slipsOut(await query('SELECT * FROM salary_history WHERE employee_id = ? ORDER BY payment_date DESC, id DESC', [req.user.employee_id]));
  res.json(rows.map(({ paid_by: _p, ...r }) => r));
}));

module.exports = { router };

'use strict';
const express = require('express');
const { h, forbidden } = require('../http');
const { requirePerm } = require('../authz/permissions');
const { requireFeature } = require('../authz/features');
const { seesAll } = require('../authz/scope');
const overview = require('../services/overview');

const router = express.Router();
router.get('/overview/assets', requireFeature('assets'), requirePerm('inv.view'), h(async (req, res) => res.json(await overview.assets(req.user))));
router.get('/overview/staff', requirePerm('hr.view'), h(async (req, res) => {
  if (!seesAll(req.user) && req.user.scope === 'SELF') throw forbidden('The overview is for people who look after others');
  res.json(await overview.staff(req.user));
}));
module.exports = { router };

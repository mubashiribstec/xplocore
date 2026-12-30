'use strict';
const isValidZone = (tz) => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (_) { return false; }
};
module.exports = { isValidZone };

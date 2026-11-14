#!/usr/bin/env node
// Vendor tool: create an activation key for one installation.
//
//   LICENSE_SECRET=<same secret as the server> node generate_license.js <SYSTEM_ID> [YYYY-MM-DD | years]
//
// The System ID is shown on the activation screen and in Settings. The key only
// works on that installation and only while LICENSE_SECRET matches the server's.
const { generateLicense, verifyLicense } = require('./server/license');

const [systemId, when] = process.argv.slice(2);
if (!systemId) {
  console.error('Usage: node generate_license.js <SYSTEM_ID> [YYYY-MM-DD | years (default 5)]');
  process.exit(1);
}
if (!process.env.LICENSE_SECRET) {
  console.warn('[WARN] LICENSE_SECRET is not set — using the development default. A production server will reject this key.');
}

let expiry;
if (/^\d{4}-\d{2}-\d{2}$/.test(when || '')) {
  expiry = when;
} else {
  const years = Number(when) > 0 ? Number(when) : 5;
  const d = new Date();
  d.setFullYear(d.getFullYear() + years);
  expiry = d.toISOString().slice(0, 10);
}

const key = generateLicense(systemId.trim(), expiry);
if (!verifyLicense(key, systemId.trim()).valid) {
  console.error(`Expiry ${expiry} is in the past.`);
  process.exit(1);
}

console.log('\n--- License Generated Successfully ---');
console.log(`System ID: ${systemId.trim()}`);
console.log(`Expiry:    ${expiry}`);
console.log(`\nLicense Key:\n${key}\n`);
console.log('Paste the key into the activation screen (or Settings → License).');

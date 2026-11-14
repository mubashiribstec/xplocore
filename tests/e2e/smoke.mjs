// Browser smoke test: drives the built app through the main flows as an
// administrator and as a staff member, and fails on any page error, failed
// screen or Content-Security-Policy violation.
//
//   BASE_URL=http://127.0.0.1:3000 node tests/e2e/smoke.mjs
//
// Needs a fresh database (admin / admin) and LICENSE_SECRET matching the server.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { generateLicense } = require('../../server/license.js');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SHOTS = process.env.SHOT_DIR || path.join(process.cwd(), 'tests/e2e/screenshots');
const ADMIN_PW = 'Admin#12345';
const STAFF_PW = 'Staff#12345';
fs.mkdirSync(SHOTS, { recursive: true });

const problems = [];
const step = (msg) => console.log(`  • ${msg}`);
const check = (cond, msg) => { if (!cond) { problems.push(msg); console.log(`  ✗ ${msg}`); } else console.log(`  ✓ ${msg}`); };

const watch = (page, who) => {
  page.on('pageerror', e => problems.push(`[${who}] page error: ${e.message}`));
  page.on('console', m => {
    const t = m.text();
    if (m.type() === 'error' && !/Failed to load resource/.test(t)) problems.push(`[${who}] console: ${t.slice(0, 200)}`);
    if (/Content Security Policy|Content-Security-Policy/i.test(t)) problems.push(`[${who}] CSP: ${t.slice(0, 200)}`);
  });
};
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
const api = (page, method, url, body) => page.evaluate(async ([method, url, body]) => {
  const r = await fetch(`/api${url}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('smartstock_token')}` },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [method, url, body]);
const openTab = async (page, id) => {
  await page.evaluate(t => { window.location.hash = `/${t}`; }, id);
  await page.waitForTimeout(700);
};
const toast = (page, text) => page.getByText(text, { exact: false }).first().waitFor({ timeout: 8000 });

const browser = await chromium.launch();
try {
  // ------------------------------------------------------------ administrator
  console.log('Administrator');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  watch(page, 'admin');
  await page.goto(BASE);
  await page.locator('input').first().fill('admin');
  await page.locator('input[type=password]').fill('admin');
  await shot(page, '01-login');
  await page.getByRole('button', { name: /sign in|login|log in/i }).click();

  step('forced password change');
  await page.getByText('Set a new password to continue').waitFor();
  const pw = page.locator('input[type=password]');
  await pw.nth(0).fill('admin'); await pw.nth(1).fill(ADMIN_PW); await pw.nth(2).fill(ADMIN_PW);
  await page.getByRole('button', { name: /update|change|save/i }).last().click();

  step('licence activation');
  await page.getByText('Software Activation').waitFor();
  const systemId = (await page.locator('.select-all').first().innerText()).trim();
  await page.getByLabel('Activation key').fill(generateLicense(systemId, '2099-12-31'));
  await page.getByRole('button', { name: 'Activate' }).click();
  await page.getByText('Signed in as').waitFor({ timeout: 10000 });
  check(true, 'signed in, password changed, licence active');

  step('theme colour is applied');
  const accent = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.className = 'bg-primary-600';
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  });
  check(accent !== 'rgba(0, 0, 0, 0)' && accent !== 'transparent', `accent colour resolves (${accent})`);

  step('confirm time zone');
  await page.getByRole('button', { name: 'Use this zone' }).click();
  await toast(page, 'Time zone set');

  step('seed data through the API');
  const dep = await api(page, 'POST', '/departments', { name: 'IT' });
  const staff = await api(page, 'POST', '/users', { username: 'sara', password: STAFF_PW, full_name: 'Sara <b>Khan</b>', role: 'STAFF', department: 'IT', joining_date: '2024-01-15', base_salary: 80000, force_password_change: false });
  const budget = await api(page, 'POST', '/budgets', { person_name: 'IT Budget', total_limit: 500000, category: 'Operational Expense' });
  check(dep.status === 201 && staff.status === 201 && budget.status === 201, 'department, staff account and budget created');
  await page.reload();
  await page.getByText('Signed in as').waitFor();

  step('every screen renders');
  const tabs = ['announcements', 'employees', 'org-chart', 'attendance', 'notifications', 'leaves', 'salaries', 'dashboard', 'items', 'kits',
    'purchases', 'reorder', 'budgets', 'gate_pass', 'movements', 'maintenance', 'sales', 'departments', 'suppliers', 'licenses',
    'user-mgmt', 'roles', 'audit-logs', 'system-health', 'settings'];
  for (const t of tabs) {
    await openTab(page, t);
    const broken = await page.getByText('Something went wrong on this screen').count();
    const denied = await page.getByText('Access restricted').count();
    if (broken || denied) problems.push(`screen "${t}" ${broken ? 'crashed' : 'was denied to the administrator'}`);
  }
  check(!problems.some(p => p.startsWith('screen')), `${tabs.length} screens opened without errors`);

  step('add an asset, assign it, return it');
  await openTab(page, 'items');
  await page.getByRole('button', { name: /New Asset/ }).click();
  await page.getByText('Direct Stock Entry').click();
  await page.getByPlaceholder('e.g. ThinkPad T14').fill('<img src=x onerror=alert(1)> Laptop');
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, 'Saved successfully');
  await page.getByTitle('Assign').first().click();
  await page.getByRole('dialog').locator('select').nth(1).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Assign asset' }).click();
  await toast(page, 'Asset assigned');
  check(await page.getByText('ASSIGNED').count() > 0, 'asset shows as ASSIGNED');
  await shot(page, '02-asset-register');
  page.once('dialog', d => d.accept());
  await page.getByTitle('Return to stock').first().click();
  await toast(page, 'Returned to stock');

  step('print label is safe');
  await page.getByTitle('View Details').first().click();
  const [popup] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('button', { name: /label/i }).first().click()]);
  await popup.waitForLoadState();
  const labelHtml = await popup.content();
  check(!/<script/i.test(labelHtml) && !/<img src="?x/i.test(labelHtml) && labelHtml.includes('&lt;img'), 'label print window escapes the asset name and has no script');
  check(/src="data:image\/png/.test(labelHtml), 'QR code is generated locally');
  await popup.close();
  await page.keyboard.press('Escape');

  step('attendance');
  await openTab(page, 'attendance');
  await page.getByRole('button', { name: 'Check In' }).click();
  await toast(page, 'Checked in at');
  await shot(page, '03-attendance');

  step('payroll preview');
  await openTab(page, 'salaries');
  await page.getByText('Sara').first().waitFor();
  check(await page.getByText('Not set').count() > 0, 'staff without a salary are flagged, not defaulted');
  await shot(page, '04-payroll');

  step('roles show the new permissions and data scope');
  await openTab(page, 'roles');
  await page.getByText('Data scope:').first().waitFor();
  await shot(page, '05-roles');
  await openTab(page, 'dashboard');
  await shot(page, '06-dashboard');
  await ctx.close();

  // ------------------------------------------------------------ staff member
  console.log('Staff member');
  const sctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const sp = await sctx.newPage();
  watch(sp, 'staff');
  await sp.goto(BASE);
  await sp.locator('input').first().fill('sara');
  await sp.locator('input[type=password]').fill(STAFF_PW);
  await sp.getByRole('button', { name: /sign in|login|log in/i }).click();
  await sp.getByText('Signed in as').waitFor({ timeout: 10000 });
  const menu = await sp.locator('.fixed.inset-y-0').innerText();
  check(!/Asset Registry|Payroll|Accounts|Audit Log|Settings/.test(menu), 'staff menu hides inventory, payroll, accounts and system screens');
  check(/Attendance/.test(menu) && /Leaves/.test(menu), 'staff menu shows attendance and leave');
  await openTab(sp, 'items');
  check(await sp.getByText('Access restricted').count() === 1, 'a staff member cannot open the asset register by URL');
  for (const url of ['/users', '/salary_history', '/items', '/audit-logs', '/backup']) {
    const r = await api(sp, 'GET', url);
    if (r.status !== 403) problems.push(`staff GET ${url} returned ${r.status}`);
  }
  check(!problems.some(p => p.startsWith('staff GET')), 'the API refuses staff access to accounts, payroll, assets, audit log and backup');
  check(await sp.evaluate(() => document.body.innerHTML.includes('Sara &lt;b&gt;Khan')), 'a name containing HTML is shown as text');

  step('leave request');
  await openTab(sp, 'leaves');
  await sp.getByRole('button', { name: 'Apply for leave' }).click();
  const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  const monday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dates = sp.getByRole('dialog').locator('input[type=date]');
  await dates.nth(0).fill(monday); await dates.nth(1).fill(monday);
  await sp.getByRole('dialog').locator('textarea').fill('Family event');
  await sp.getByRole('button', { name: 'Submit request' }).click();
  await toast(sp, 'Request submitted');
  await shot(sp, '07-staff-leave');
  await sctx.close();

  // ------------------------------------------------------------ phone layout
  const mctx = await browser.newContext({ ...require('playwright').devices['iPhone 13'] });
  const mp = await mctx.newPage();
  watch(mp, 'mobile');
  await mp.goto(BASE);
  await mp.locator('input').first().fill('admin');
  await mp.locator('input[type=password]').fill(ADMIN_PW);
  await mp.getByRole('button', { name: /sign in|login|log in/i }).click();
  await mp.getByRole('button', { name: 'Open menu' }).waitFor({ timeout: 10000 });
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 1, 'no horizontal overflow on a phone');
  await shot(mp, '08-mobile');
  await mctx.close();
} catch (e) {
  problems.push(`smoke test stopped: ${e.message.split('\n')[0]}`);
} finally {
  await browser.close();
}

if (problems.length) {
  console.log(`\nFAILED (${problems.length}):`);
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(1);
}
console.log('\nAll smoke checks passed.');

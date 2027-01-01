// Browser smoke test: drives the built app through the main flows as an
// administrator and as a staff member, and fails on any page error, failed
// screen or Content-Security-Policy violation.
//
//   BASE_URL=http://127.0.0.1:3000 node tests/e2e/smoke.mjs
//   ONLY=staff,phone …      run only these parts (screens, search, work, settings, staff, phone, look, abroad, licence)
//
// After the first start (password, licence, sample data) the parts run side by side.
// Needs a fresh database (admin / admin), the LICENSE_SECRET of the server, and no
// key in server/owner-key.txt: the installation activates itself.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const keys = require('../../server/license.js');
const totp = require('../../server/auth/totp.js');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SHOTS = process.env.SHOT_DIR || path.join(process.cwd(), 'tests/e2e/screenshots');
const ADMIN_PW = 'Harbour#12345';
const STAFF_PW = 'Meadow#12345';
fs.mkdirSync(SHOTS, { recursive: true });

const problems = [];
const step = (msg) => console.log(`  • ${msg}`);
const check = (cond, msg) => { if (!cond) { problems.push(msg); console.log(`  ✗ ${msg}`); } else console.log(`  ✓ ${msg}`); };
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);

// Refused on purpose: a wrong password. Questions the test itself asks carry their own header.
const PROVOKED = /^(400 POST \/users\/change-password|400 POST \/license\/activate|401 POST \/login)$/;
const watch = (page, who) => {
  track(page);
  page.on('response', r => {
    const path = r.url().split('/api')[1]?.split('?')[0], said = `${r.status()} ${r.request().method()} ${path}`;
    if (path !== undefined && r.status() >= 400 && !PROVOKED.test(said) && !r.request().headers()['x-test']) problems.push(`[${who}] refused: ${said}`);
  });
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
    method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XploCore', 'X-Test': '1' },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [method, url, body]);
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
/** Automated accessibility check (WCAG 2 A/AA). Every violation counts as a problem. */
const a11y = async (page, where) => {
  // evaluate() runs through the debugger, so the page's strict CSP stays in force.
  const found = await page.evaluate(async (src) => {
    if (!window.axe) (0, eval)(src);
    // A button that is still fading in has not reached its real colours yet.
    const running = document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}));
    await Promise.race([Promise.all(running), new Promise(r => setTimeout(r, 1000))]);
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'], resultTypes: ['violations'] });
    return r.violations.map(v => `${v.id} x${v.nodes.length}: ${v.nodes[0].target.join(' ')} | ${v.nodes[0].html.slice(0, 160)}`);
  }, AXE);
  for (const f of found) problems.push(`[a11y ${where}] ${f}`);
};
const noOverflow = async (page, where) => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (over > 1) problems.push(`screen "${where}" is ${over}px wider than the window`);
};
const signIn = async (page, user, pw) => {
  await page.goto(BASE);
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password', { exact: true }).fill(pw);
  await page.getByRole('button', { name: 'Sign in' }).click();
};
const HOME = /^Good (morning|afternoon|evening)/;
/** Wait until requests are answered and the screen has stopped changing. ('networkidle' only works for the first load.) */
const inFlight = new WeakMap();
const track = (page) => {
  inFlight.set(page, 0);
  const add = n => () => inFlight.set(page, inFlight.get(page) + n);
  page.on('request', add(1)); page.on('requestfinished', add(-1)); page.on('requestfailed', add(-1));
};
const settled = async (page) => {
  let last = '', calm = 0;
  for (let i = 0; i < 100 && calm < 3; i++) {
    await page.waitForTimeout(100);
    const now = await page.evaluate(() => `${document.querySelectorAll('*').length}|${document.querySelectorAll('button:disabled').length}|${document.querySelectorAll('main .animate-pulse, main .animate-spin').length}`);
    calm = now === last && now.endsWith('|0') && inFlight.get(page) <= 0 ? calm + 1 : 0;
    last = now;
  }
};
const openTab = async (page, id) => {
  await page.evaluate(t => { window.location.hash = `/${t}`; }, id);
  await settled(page);
};
const toast = (page, text) => page.getByText(text, { exact: false }).first().waitFor({ timeout: 8000 });

const browser = await chromium.launch();
// Reduced motion: checks and screenshots must not catch a half-finished fade-in.
const newContext = async (opts) => { const c = await browser.newContext({ reducedMotion: 'reduce', ...opts }); c.setDefaultTimeout(10000); return c; };
try {
  // ------------------------------------------------------------ first start
  console.log('First start');
  const ctx = await newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  watch(page, 'admin');
  await page.goto(BASE);
  await page.getByLabel('Username').waitFor();
  await a11y(page, 'login');
  await shot(page, 'login');
  await signIn(page, 'admin', 'admin');

  step('forced password change');
  await page.getByRole('heading', { name: 'Choose a new password' }).waitFor();
  await a11y(page, 'new password');
  const pw = page.locator('input[type=password]');
  await pw.nth(0).fill('admin'); await pw.nth(1).fill(ADMIN_PW); await pw.nth(2).fill(ADMIN_PW);
  await page.getByRole('button', { name: 'Save and continue' }).click();

  step('licence activation');
  await page.getByRole('heading', { name: 'Software activation' }).waitFor();
  await a11y(page, 'activation');
  const systemId = (await page.locator('.select-all').first().innerText()).trim();
  await page.getByLabel('Activation key').fill('XPC1.abc');
  await page.getByRole('button', { name: 'Activate' }).click();
  await page.getByText('This key is not genuine').waitFor();
  await page.getByLabel('Activation key').fill(keys.createOwnKey(systemId, '2099-12-31'));
  await page.getByRole('button', { name: 'Activate' }).click();
  await page.getByText(HOME).waitFor({ timeout: 10000 });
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
  const month = new Date().toISOString().slice(0, 7);
  const paid = await api(page, 'POST', '/salary_history', { employee_id: staff.body.employee_id, month });
  check(paid.status === 201, 'salary paid');
  // Assets of every kind, so that no screen is tested empty.
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const made = async (url, body, method = 'POST') => { const r = await api(page, method, url, body); if (r.status >= 300) problems.push(`sample data ${url}: ${r.status} ${r.body?.error || ''}`); return r.body; };
  const laptops = (await made('/lookup_options?category=ASSET_CATEGORY', undefined, 'GET')).find(c => c.value === 'Computers');
  await made(`/lookup_options/${laptops.id}`, { min_stock: 6 }, 'PUT');
  await made('/suppliers', { name: 'TechHub', contact_person: 'Bilal Ahmed', phone: '+92 300 1234567', email: 'sales@techhub.example', rating: 4 });
  const notebooks = (await made('/items/batch', { item: { name: 'Latitude 5540', model: 'Dell', category: 'Computers', cost: 210000, supplier: 'TechHub', purchaseDate: day(-200), warranty: day(20), location: 'Store', budget_id: budget.body.id, service_months: 12, next_maintenance: day(9) }, quantity: 4, serials: ['LAT-0001', 'LAT-0002', 'LAT-0003', 'LAT-0004'] })).ids;
  await made(`/items/${notebooks[0]}/assign`, { employee_id: staff.body.employee_id });
  await made('/items/batch', { item: { name: 'Monitor 24"', category: 'Peripherals', status: 'PURCHASED', cost: 38000, supplier: 'TechHub', purchaseDate: day(-3), budget_id: budget.body.id }, quantity: 3 });
  const kit = (await made('/items', { name: 'Welcome kit', category: 'Kit', status: 'AVAILABLE', cost: 0, is_kit: true })).id;
  await made(`/items/${notebooks[1]}`, { kit_parent_id: kit }, 'PUT');
  await made('/maintenance_logs', { itemId: notebooks[2], issueType: 'Hardware', description: 'Does not start', status: 'OPEN', vendor: 'FixIt', due_on: day(-2), startDate: day(-9) });
  await made('/gate_passes', { itemId: notebooks[3], type: 'OUT', personName: 'Bilal Ahmed', date: day(-6), time: '10:00', expectedReturn: day(-1), reason: 'Demo at a customer' });
  const licence = (await made('/licenses', { softwareName: 'Design Suite', keyString: 'AAAA-BBBB-CCCC', seatsTotal: 5, expiryDate: day(12), supplier: 'TechHub', cost: 90000 })).id;
  await made(`/licenses/${licence}/seats`, { employee_id: staff.body.employee_id });
  const old = (await made('/items', { name: 'Old printer', category: 'Peripherals', cost: 30000, purchaseDate: day(-900) })).id;
  await made(`/items/${old}/dispose`, { mode: 'SOLD', salePrice: 4000, buyerName: 'Corner shop' });
  check(!problems.some(p => p.startsWith('sample data')), 'assets, orders, repairs, licences and a sale recorded');
  await page.reload();
  await page.getByText(HOME).waitFor();
  const cookies = await ctx.cookies();
  const adminPage = async (who) => {
    const c = await newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    await c.addCookies(cookies);
    const p = await c.newPage();
    watch(p, who);
    await p.goto(BASE); await p.getByText(HOME).waitFor();
    return p;
  };
  await ctx.close();

  const tabs = ['home', 'my-assets', 'my-payslips', 'reports', 'announcements', 'employees', 'staff-overview', 'org-chart', 'attendance', 'notifications', 'leaves', 'salaries', 'dashboard', 'items', 'kits',
    'purchases', 'purchases/reorder', 'requests', 'stock-checks', 'budgets', 'gate_pass', 'movements', 'maintenance', 'sales', 'departments', 'suppliers', 'licenses',
    'user-mgmt', 'roles', 'lists', 'audit-logs', 'system-health', 'settings', 'account'];
  // ------------------------------------------------------------ every screen, on two pages at once
  const screensPart = async () => {
  const half = Math.ceil(tabs.length / 2);
  await Promise.all([tabs.slice(0, half), tabs.slice(half)].map(async (list) => {
  const page = await adminPage('admin');
  for (const t of list) {
    await openTab(page, t);
    const broken = await page.getByText('Something went wrong on this screen').count();
    const denied = await page.getByText('You do not have access to this page').count();
    await a11y(page, t); await noOverflow(page, t); await shot(page, `d-${t.replace('/', '-')}`);
    if (broken || denied) problems.push(`screen "${t}" ${broken ? 'crashed' : 'was denied to the administrator'}`);
  }
  await page.context().close();
  }));
  check(!problems.some(p => p.startsWith('screen')), `${tabs.length} screens opened without errors`);
  };

  // ------------------------------------------------------------ the search in the top bar
  const searchPart = async () => {
  const page = await adminPage('search');
  const field = page.getByRole('combobox', { name: 'Search' }), hit = (name) => page.getByRole('option', { name }).first();
  const find = async (text) => { await page.keyboard.press('Control+k'); await field.fill(text); };
  step('search: the keyboard is enough');
  await find('latitude 5540'); await hit(/Latitude 5540/).waitFor();
  await a11y(page, 'search'); await shot(page, 'x-search');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
  const asset = page.getByRole('dialog', { name: 'Asset' });
  await asset.getByText('Latitude 5540').first().waitFor();
  check(/#\/items\/.+/.test(page.url()), 'Enter opened the asset');
  await page.keyboard.press('Escape'); await asset.waitFor({ state: 'detached' });
  const tag = (await api(page, 'GET', '/items?search=Welcome%20kit')).body[0].id;
  await page.keyboard.press('Control+k'); await field.pressSequentially(tag.toLowerCase()); await page.keyboard.press('Enter');
  await asset.getByText('Welcome kit').first().waitFor();
  check(page.url().endsWith(tag), 'a scanned tag opens its asset, also when Enter comes before the answer');
  await page.keyboard.press('Escape');

  step('search: every quick action opens its form');
  const failed = [];
  for (const [text, name] of [['apply leave', 'Apply for leave'], ['ask equipment', 'Ask for equipment'], ['broken', 'Report a problem'], ['hire', 'Add a staff member'], ['tell everyone', 'Post an announcement'], ['add asset', 'Add an asset'],
    ['barcode', 'Scan a label'], ['buy', 'Order something'], ['ticket', 'Open a repair ticket'], ['gate pass', 'Write a gate pass'], ['count', 'Start a stock check'], ['new login', 'Create an account'], ['vendor', 'Add a supplier']]) {
    await find(text); await hit(name).click();
    const opened = await page.getByRole('dialog').first().waitFor({ timeout: 4000 }).then(() => settled(page)).then(() => page.getByRole('dialog').first().getByRole('heading').count()).catch(() => 0);
    if (!opened) failed.push(name); else { await page.keyboard.press('Escape'); await page.getByRole('dialog').first().waitFor({ state: 'detached' }); }
  }
  check(!failed.length, `quick actions work${failed.length ? `, except: ${failed.join(', ')}` : ''}`);

  step('search: records open where they belong');
  for (const [text, name, title] of [['techhub', /^TechHub/, /TechHub|supplier/i], ['design suite', /^Design Suite/, /licence/i], ['@sara', /@sara/, /Sara/]]) {
    await find(text.replace('@', '')); await hit(name).click();
    if (!await page.getByRole('dialog', { name: title }).waitFor({ timeout: 5000 }).then(() => true).catch(() => false)) problems.push(`search: "${text}" did not open`);
    await page.keyboard.press('Escape'); await page.getByRole('dialog').first().waitFor({ state: 'detached' });
  }
  await find('late after'); await hit(/^Late after/).click(); await page.getByLabel('Late after').waitFor(); await settled(page);
  check(await page.getByLabel('Late after').isVisible() && page.url().endsWith('settings/attendance/grace_minutes'), 'a setting is found and shown');
  await shot(page, 'x-search-setting');
  await find('qqqq'); await page.getByText('Nothing found for').waitFor(); await page.keyboard.press('Escape');
  await page.context().close();
  };

  // ------------------------------------------------------------ daily work of an administrator
  const workPart = async () => {
  const page = await adminPage('work'), ctx = page.context();
  step('add an asset, assign it, return it');
  await openTab(page, 'items');
  await page.getByRole('button', { name: 'New asset' }).click();
  await page.getByPlaceholder('e.g. ThinkPad T14').fill('<img src=x onerror=alert(1)> Laptop');
  await a11y(page, 'asset form'); await shot(page, 'x-asset-form');
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await toast(page, 'Asset added');
  const row = page.getByRole('row', { name: /onerror/ });
  await row.getByRole('button', { name: 'Assign' }).click();
  await page.getByRole('dialog').getByRole('combobox').first().fill('sar');
  await page.getByRole('option', { name: /Khan/ }).click();
  await a11y(page, 'assign'); await shot(page, 'x-assign');
  await page.getByRole('button', { name: 'Assign asset' }).click();
  await page.getByText('Print the handover form?').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await settled(page);
  check(await row.getByText('Assigned', { exact: true }).count() > 0, 'asset shows as assigned');
  await shot(page, 'x-asset-register');
  await row.getByRole('button', { name: 'Take back' }).click();
  await a11y(page, 'take back'); await shot(page, 'x-take-back');
  await page.getByRole('dialog').getByRole('button', { name: 'Take back' }).click();
  await toast(page, 'Returned to stock');

  step('print label is safe');
  await row.getByRole('button', { name: /onerror/ }).first().click();
  await page.getByRole('dialog').getByText('Bought on').waitFor();
  await a11y(page, 'asset window'); await shot(page, 'x-asset-window');
  await page.getByRole('dialog').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Print label' }).click();
  await a11y(page, 'labels'); await shot(page, 'x-labels');
  const [popup] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('dialog').last().getByRole('button', { name: 'Print', exact: true }).click()]);
  await popup.waitForLoadState();
  const labelHtml = await popup.content();
  check(!/<script/i.test(labelHtml) && !/<img src="?x/i.test(labelHtml) && labelHtml.includes('&lt;img'), 'label print window escapes the asset name and has no script');
  check(/src="data:image\/png/.test(labelHtml), 'QR code is generated locally');
  await popup.close();
  await openTab(page, 'items');

  step('a delivery that is not complete');
  await openTab(page, 'purchases');
  await page.getByRole('row', { name: /Monitor 24/ }).getByRole('button', { name: 'It arrived' }).click();
  await page.getByRole('dialog').getByRole('checkbox').first().uncheck();
  await page.getByRole('dialog').getByLabel(/^Serial number of/).nth(1).fill('MON-7781');
  await a11y(page, 'delivery'); await shot(page, 'x-delivery');
  await page.getByRole('button', { name: 'Receive 2 into stock' }).click();
  await toast(page, '2 assets received');
  await settled(page);
  const monitors = (await api(page, 'GET', '/items?search=Monitor')).body;
  check(monitors.filter(m => m.status === 'PURCHASED').length === 1 && monitors.some(m => m.serial === 'MON-7781' && m.status === 'AVAILABLE'), 'two monitors are in stock, one stays on order');

  step('many assets are changed at once');
  await openTab(page, 'items');
  await page.getByRole('row', { name: /MON-7781/ }).getByRole('checkbox').check();
  await page.getByRole('row', { name: /LAT-0001/ }).getByRole('checkbox').check();
  await settled(page); await a11y(page, 'selection'); await shot(page, 'x-selection');

  step('a stock check: scan, tick off, finish');
  await openTab(page, 'stock-checks');
  await page.getByRole('button', { name: 'Start a stock check' }).click();
  await a11y(page, 'start stock check'); await shot(page, 'x-stock-check-start');
  await page.getByRole('button', { name: 'Make the list' }).click();
  await page.getByLabel('Scan or type an asset tag or serial number').fill('lat-0001'); await page.keyboard.press('Enter');
  await page.getByText('Latitude 5540 found').waitFor();
  await page.getByRole('row').getByRole('button', { name: 'Found' }).first().click();
  await settled(page); await a11y(page, 'stock check'); await shot(page, 'x-stock-check');
  await page.getByRole('button', { name: 'Finish' }).click();
  await a11y(page, 'finish stock check'); await shot(page, 'x-stock-check-finish');
  await page.getByRole('dialog').getByRole('button', { name: 'Finish' }).click();
  await toast(page, 'Stock check finished');
  await settled(page);
  check(/Missing \((?!0)\d+\)/.test(await page.locator('main').innerText()), 'what was not found is listed as missing');
  await shot(page, 'x-stock-check-done');

  step('attendance');
  await openTab(page, 'attendance');
  await page.getByRole('button', { name: 'Check In' }).click();
  await toast(page, 'Checked in at');
  await shot(page, 'x-attendance');

  step('each attendance view has an address; Back asks before marks are lost');
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await page.getByRole('button', { name: 'Month before' }).waitFor();
  check(page.url().endsWith('attendance/month'), 'the address says which view it is');
  await page.goBack();
  await page.getByRole('button', { name: 'Day before' }).click();
  await settled(page);
  await page.locator('select[aria-label^="Attendance of"]:enabled').first().selectOption({ label: 'Late' });
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await page.getByRole('button', { name: 'Stay here' }).click();
  check(page.url().endsWith('attendance') && await page.getByRole('button', { name: /^Save \(1\)/ }).count() === 1, 'the mark is still there');
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await page.getByRole('button', { name: 'Leave without saving' }).click();
  await page.getByRole('button', { name: 'Month before' }).waitFor();
  await page.goBack();
  await page.getByRole('button', { name: 'Day before' }).waitFor();

  step('a whole team is recorded in one go');
  await page.getByRole('button', { name: 'Day before' }).click();
  await page.getByRole('button', { name: /Mark the rest present \(/ }).click().catch(() => {});       // nobody left on a day off
  if (await page.getByRole('button', { name: /^Save \(/ }).count()) { await page.getByRole('button', { name: /^Save \(/ }).click(); await toast(page, 'Attendance saved for'); }
  await settled(page);
  await a11y(page, 'day sheet');

  step('an office spreadsheet is understood');
  await openTab(page, 'employees');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: /Import/ }).click();
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles({ name: 'staff.csv', mimeType: 'text/csv', buffer: Buffer.from('Employee Name,Dept,Salary,Date of Joining\nImported Person,it,"42,000",17/06/2023\nWrong,IT,1,31/02/2024\n') });
  await page.getByText('These rows cannot be imported').waitFor();
  check(!(await api(page, 'GET', '/employees?search=Imported')).body.length, 'the check saves nothing');
  await page.getByRole('button', { name: 'Import 1 row' }).click();
  await toast(page, '1 row imported');
  check((await api(page, 'GET', '/employees?search=Imported')).body.length === 1, 'one row imported, the wrong date is explained');
  await a11y(page, 'import'); await shot(page, 'x-import');

  step('Back closes a dialog and stays on the page');
  await page.goBack();
  await page.waitForTimeout(300);
  check(await page.getByRole('dialog').count() === 0 && page.url().endsWith('employees'), 'Back closed the dialog only');

  step('payroll preview');
  await openTab(page, 'salaries');
  await page.getByText('Sara').first().waitFor();
  check(await page.getByText('Not set').count() > 0, 'staff without a salary are flagged, not defaulted');
  await shot(page, 'x-payroll');

  await openTab(page, 'reports');
  await page.getByRole('button', { name: 'Payroll' }).last().click();
  await page.getByText('Net paid').first().waitFor();
  check(await page.getByText('Sara <b>Khan</b>').count() > 0, 'the payroll report lists the payment');
  await shot(page, 'x-report');

  step('offboarding shows the assets to collect');
  const guard = await api(page, 'POST', '/employees', { name: 'Gul Guard', department: 'IT', joining_date: '2024-01-01' });
  const phone = await api(page, 'POST', '/items', { name: 'Radio', category: 'Peripherals' });
  await api(page, 'POST', `/items/${phone.body.id}/assign`, { employee_id: guard.body.id });
  await api(page, 'PUT', `/employees/${guard.body.id}`, { leaving_date: '2099-01-31' });
  await page.reload(); await openTab(page, 'employees');
  await page.getByRole('row', { name: /Gul Guard/ }).getByTitle('Details').click();
  await page.getByText('Collect these assets').waitFor();
  check(true, 'assets to collect are listed for a leaver');
  await a11y(page, 'staff details'); await shot(page, 'x-staff-details');
  for (const t of ['Documents', 'Leave', 'Pay']) { await page.getByRole('dialog').getByRole('button', { name: t, exact: true }).click(); await settled(page); await a11y(page, `staff ${t}`); await shot(page, `x-staff-${t.toLowerCase()}`); }

  step('a letter is filled from the staff record');
  await page.getByRole('dialog').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem').first().click();
  await page.getByText('Changes here count for this print only').waitFor();
  check(/Gul Guard/.test(await page.getByRole('dialog').last().locator('textarea').inputValue()), 'the letter names the person');
  await a11y(page, 'letter'); await shot(page, 'x-letter');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');

  step('a message to one person');
  await openTab(page, `employees/${(await api(page, 'GET', '/employees?search=Sara')).body[0].id}`);
  await page.getByRole('dialog').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Send a message' }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Please bring your badge tomorrow.');
  await a11y(page, 'message');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await toast(page, 'Sent to Sara');
  await page.keyboard.press('Escape');

  step('a raise is recorded with its first month');
  await page.getByRole('button', { name: /Actions for Sara/ }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByLabel('Monthly salary').fill('90000');
  await page.getByLabel('Reason for the change').fill('Yearly review');
  await a11y(page, 'staff form'); await shot(page, 'x-staff-form');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Saved');
  const sara = (await api(page, 'GET', '/employees?search=Khan')).body[0];
  check((await api(page, 'GET', `/employees/${sara.id}/salary`)).body.rates.some(r => r.reason === 'Yearly review'), 'the raise is in the salary history');

  step('an announcement that must be confirmed');
  await openTab(page, 'announcements');
  await page.getByRole('button', { name: 'New announcement' }).click();
  await page.getByLabel('Title').fill('Fire drill on Friday'); await page.getByLabel('Text').fill('Please read the plan.');
  await page.getByLabel('Ask for a confirmation').click();
  await a11y(page, 'announcement form'); await shot(page, 'x-announcement-form');
  await page.getByRole('button', { name: 'Post announcement' }).click();
  await toast(page, 'Announcement posted');
  await page.getByRole('button', { name: 'Who has read it?' }).click();
  await page.getByText('not yet').first().waitFor();
  await a11y(page, 'who has read it'); await shot(page, 'x-announcement-readers');
  await page.keyboard.press('Escape');

  await openTab(page, 'dashboard');
  await shot(page, 'x-dashboard');
  await page.locator('main').getByRole('button', { name: /^Computers/ }).first().click();
  await page.getByLabel('Category').waitFor();
  check(await page.getByLabel('Category').inputValue() === 'Computers', 'a bar in the overview opens the list behind it');
  await ctx.close();
  };

  // ------------------------------------------------------------ settings, lists, roles, accounts
  const settingsPart = async () => {
  const page = await adminPage('settings');
  step('settings: every section, search and a saved change');
  const sections = ['company', 'look', 'region', 'modules', 'attendance', 'leave', 'payroll', 'assets', 'notify', 'security', 'email', 'data', 'licence'];
  for (const id of sections) { await openTab(page, `settings/${id}`); await a11y(page, `settings/${id}`); await noOverflow(page, `settings/${id}`); await shot(page, `x-settings-${id}`); }
  await openTab(page, 'settings/company');
  await page.getByLabel('Company name').fill('Acme (Pvt) Ltd');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(page, 'Settings saved');
  await page.getByLabel('Find a setting').fill('late');
  await page.getByText(/settings? found/).waitFor();
  await a11y(page, 'settings search'); await shot(page, 'x-settings-search');

  step('lists: add a leave type and an own field');
  await openTab(page, 'lists/leave-types');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Name').fill('Hajj leave'); await page.getByLabel('Days a year').fill('30');
  await a11y(page, 'list entry');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('30 days a year').waitFor();
  for (const id of ['holidays', 'shifts', 'letters', 'staff-fields', 'salary-parts', 'asset-categories']) { await openTab(page, `lists/${id}`); await a11y(page, `lists/${id}`); await shot(page, `x-lists-${id}`); }

  step('roles: a new role, one tick brings what it needs');
  await openTab(page, 'roles');
  await page.getByText('Whole organisation').first().waitFor();
  await page.getByRole('button', { name: 'New role' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Store keeper');
  await page.getByRole('checkbox', { name: /^Assign and return/ }).check();
  await a11y(page, 'role'); await shot(page, 'x-role');
  await page.getByRole('button', { name: 'Save role' }).click();
  await toast(page, 'Role created');
  await page.getByRole('heading', { name: 'Store keeper' }).waitFor();

  step('accounts: exceptions for one person');
  await openTab(page, 'user-mgmt');
  await page.getByRole('button', { name: /Actions for Sara/ }).click();
  await shot(page, 'x-accounts');
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByRole('button', { name: /Exceptions for this person/ }).click();
  await a11y(page, 'account'); await shot(page, 'x-account');
  await page.keyboard.press('Escape');

  step('the audit log shows what changed');
  await openTab(page, 'audit-logs');
  await page.getByText('Acme (Pvt) Ltd').first().waitFor();
  await shot(page, 'x-audit');
  await page.context().close();
  };

  // ------------------------------------------------------------ staff member
  const staffPart = async () => {
  const sctx = await newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const sp = await sctx.newPage();
  watch(sp, 'staff');
  await signIn(sp, 'sara', STAFF_PW);
  await sp.getByText(HOME).waitFor({ timeout: 10000 });
  await a11y(sp, 'staff home');
  await shot(sp, 'x-staff-home');
  const menu = await sp.getByRole('navigation', { name: 'Main menu' }).innerText();
  check(!/Asset register|Staff requests|Payroll|Accounts|Audit log|Settings/.test(menu), 'staff menu hides inventory, payroll, accounts and system screens');
  check(/Attendance/.test(menu) && /Leave/.test(menu), 'staff menu shows attendance and leave');
  await openTab(sp, 'items');
  check(await sp.getByText('You do not have access to this page').count() === 1, 'a staff member cannot open the asset register by URL');
  for (const url of ['/users', '/salary_history', '/items', '/audit-logs', '/backups']) {
    const r = await api(sp, 'GET', url);
    if (r.status !== 403) problems.push(`staff GET ${url} returned ${r.status}`);
  }
  check(!problems.some(p => p.startsWith('staff GET')), 'the API refuses staff access to accounts, payroll, assets, audit log and backup');
  check(await sp.evaluate(() => document.body.innerHTML.includes('Sara &lt;b&gt;Khan')), 'a name containing HTML is shown as text');

  await sp.keyboard.press('Control+k'); await sp.getByRole('combobox', { name: 'Search' }).fill('latitude'); await sp.getByText('Nothing found for').waitFor();
  check(await sp.getByRole('option').count() === 0, 'the search shows staff no assets of the company');
  await sp.keyboard.press('Escape');

  step('report a broken asset and ask for something');
  await openTab(sp, 'my-assets');
  await a11y(sp, 'my assets');
  await sp.getByRole('button', { name: /Actions for Latitude/ }).click();
  await sp.getByRole('menuitem', { name: 'Report a problem' }).click();
  await sp.getByLabel('What is wrong?').fill('The screen flickers');
  await a11y(sp, 'report a problem'); await shot(sp, 'x-staff-problem');
  await sp.getByRole('button', { name: 'Send' }).click();
  await toast(sp, 'You are told as soon as something happens');
  await sp.getByRole('button', { name: 'I need something' }).click();
  await sp.getByLabel('What do you need?').selectOption({ label: 'Peripherals' });
  await shot(sp, 'x-staff-ask');
  await sp.getByRole('button', { name: 'Send' }).click();
  await sp.getByText('I need Peripherals').waitFor();
  await settled(sp); await shot(sp, 'x-staff-assets');

  step('the asset team handles both');
  const team = await adminPage('asset team');
  await openTab(team, 'requests');
  await a11y(team, 'requests'); await shot(team, 'x-requests');
  await team.getByRole('row', { name: /Problem with/ }).getByRole('button', { name: 'Handle' }).click();
  await team.getByLabel('What do you do?').waitFor();
  await a11y(team, 'handle a request'); await shot(team, 'x-request');
  await team.getByRole('dialog').getByRole('button', { name: 'Open a repair ticket' }).click();
  await toast(team, 'The person was told');
  await team.getByRole('row', { name: /Needs Peripherals/ }).getByRole('button', { name: 'Handle' }).click();
  await team.getByLabel('What do you do?').selectOption({ label: 'Decline' });
  await team.getByLabel('Why?').fill('New ones arrive next month');
  await team.getByRole('dialog').getByRole('button', { name: 'Decline' }).click();
  await settled(team);
  check((await api(team, 'GET', '/maintenance_logs')).body.some(t => /flickers/.test(t.description)), 'the problem became a repair ticket');
  await team.context().close();
  await sp.reload(); await openTab(sp, 'my-assets');
  check(await sp.getByText('New ones arrive next month').count() === 1, 'the person sees the answer');

  step('an alert opens the page it is about');
  await openTab(sp, 'notifications');
  await a11y(sp, 'alerts'); await shot(sp, 'x-staff-alerts');
  await sp.getByRole('link', { name: /Your payslip for/ }).click();
  await sp.getByRole('heading', { name: 'My pay', exact: true }).waitFor();
  await settled(sp); await shot(sp, 'x-staff-pay-own');
  check(await sp.getByRole('button', { name: 'Print' }).count() === 1, 'staff see their own payslip');

  step('a wrong current password does not sign the user out');
  await openTab(sp, 'account');
  const cp = sp.locator('input[type=password]');
  await cp.nth(0).fill('not-my-password'); await cp.nth(1).fill('Another#123'); await cp.nth(2).fill('Another#123');
  await sp.getByRole('button', { name: 'Change password' }).click();
  await toast(sp, 'Your current password is not correct');
  check(await sp.getByRole('heading', { name: 'My account', exact: true }).count() === 1, 'still signed in after a wrong password');

  step('two-step sign-in');
  await sp.getByRole('button', { name: 'Set up' }).click();
  await sp.getByLabel('Your password', { exact: true }).fill(STAFF_PW);
  await sp.getByRole('button', { name: 'Continue' }).click();
  const secret = (await sp.locator('.select-all').first().innerText()).replace(/\s/g, '');
  await sp.getByLabel('Code from the app').fill(totp.codeAt(secret, totp.currentStep()));
  await settled(sp); await a11y(sp, 'two-step set-up'); await shot(sp, 'x-two-step');
  await sp.getByRole('button', { name: 'Switch on' }).click();
  await sp.getByText('Keep these recovery codes somewhere safe').waitFor();
  const recovery = await sp.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem').first().innerText();
  await shot(sp, 'x-recovery-codes');
  await sp.getByLabel('I have saved them').check();
  await sp.getByRole('button', { name: 'Finish' }).click();
  await sp.getByRole('button', { name: 'Your account' }).click();
  await sp.getByRole('menuitem', { name: 'Sign out' }).click();
  await sp.getByLabel('Username').waitFor();
  await signIn(sp, 'sara', STAFF_PW);
  await sp.getByLabel(/code/i).first().fill(recovery);
  await a11y(sp, 'sign-in code'); await shot(sp, 'x-sign-in-code');
  await sp.getByRole('button', { name: 'Continue' }).click();
  await sp.getByText(HOME).waitFor();
  check(true, 'signing in needs the second step; a recovery code works');

  step('leave request');
  await openTab(sp, 'leaves');
  await sp.getByRole('button', { name: 'Apply for leave' }).click();
  const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  const monday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dates = sp.getByRole('dialog').locator('input[type=date]');
  await dates.nth(0).fill(monday);
  await sp.getByLabel('Only half of the day').check();
  await sp.getByRole('dialog').locator('textarea').fill('Family event');
  await sp.getByRole('button', { name: 'Submit request' }).click();
  await toast(sp, 'half a day');
  await shot(sp, 'x-staff-leave');
  await sctx.close();
  };

  // ------------------------------------------------------------ phone layout
  const phonePart = async () => {
  const mctx = await newContext({ ...require('playwright').devices['iPhone 13'] });
  const mp = await mctx.newPage();
  watch(mp, 'mobile');
  await signIn(mp, 'admin', ADMIN_PW);
  await mp.getByRole('button', { name: 'Open menu' }).waitFor({ timeout: 10000 });
  await mp.getByText(HOME).waitFor();
  await mp.getByRole('button', { name: 'Open menu' }).click(); await settled(mp); await shot(mp, 'm-menu'); await mp.keyboard.press('Escape');
  for (const t of tabs) { await openTab(mp, t); await noOverflow(mp, `phone ${t}`); await shot(mp, `m-${t.replace('/', '-')}`); }
  check(!problems.some(p => p.includes('phone ')), 'every screen fits on a phone');
  await mctx.close();
  };
  // ------------------------------------------------------------ dark background, and forms that ask before they are lost
  const lookPart = async () => {
  const p = await adminPage('dark');
  await p.getByRole('button', { name: 'Your account' }).click();
  await p.getByRole('menuitemradio', { name: 'Dark background' }).or(p.getByRole('menuitem', { name: 'Dark background' })).first().click();
  check(await p.evaluate(() => document.documentElement.dataset.mode) === 'dark', 'the background turns dark');
  for (const t of tabs) { await openTab(p, t); await a11y(p, `dark ${t}`); await shot(p, `d-${t.replace('/', '-')}`); }
  await p.reload(); await p.getByText(/./).first().waitFor();
  check(await p.evaluate(() => document.documentElement.dataset.mode) === 'dark', 'and stays dark after a reload');
  check(!problems.some(x => x.includes('a11y dark ')), 'every screen is readable on a dark background');

  step('a half-filled form is not lost by a slip');
  await openTab(p, 'suppliers');
  await p.getByRole('button', { name: /supplier/i }).first().click();
  const form = p.getByRole('dialog').first(), question = p.getByRole('dialog', { name: 'Leave without saving?' });
  await form.getByRole('textbox').first().fill('Half a name');
  await p.keyboard.press('Escape'); await question.waitFor();
  await a11y(p, 'leave without saving');
  await question.getByRole('button', { name: 'Stay here' }).click(); await question.waitFor({ state: 'detached' });
  check(await form.getByRole('textbox').first().inputValue() === 'Half a name', 'Escape asks first, and staying keeps the text');
  await p.goBack(); await question.waitFor();
  await question.getByRole('button', { name: 'Leave without saving' }).click(); await form.waitFor({ state: 'detached' });
  check(true, 'so does the Back button, and leaving closes the form');
  await p.context().close();
  };
  // ------------------------------------------------------------ a device in another time zone, where it is another day
  const abroadPart = async () => {
  // These two are 25 hours apart, so at any time one of them has another day than the company.
  const dayIn = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  const timezoneId = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'].find(z => dayIn(z) !== dayIn());
  const actx = await newContext({ viewport: { width: 1440, height: 900 }, timezoneId });
  const p = await actx.newPage();
  watch(p, 'abroad');
  await signIn(p, 'admin', ADMIN_PW);
  await p.getByText(HOME).waitFor();
  await openTab(p, 'attendance');
  const shown = await p.getByLabel('Day', { exact: true }).inputValue();
  check(shown === dayIn(), `a device abroad (${dayIn(timezoneId)}) works with the day of the company (${shown})`);
  await actx.close();
  };
  // ------------------------------------------------------------ the page that makes licence keys, opened as a file
  const licencePart = async () => {
  const lctx = await newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true }), url = pathToFileURL(path.resolve('tools/licence-maker.html')).href;
  const p = await lctx.newPage(), secret = 'a long password', customer = 'Çelik & Sons';
  watch(p, 'licence maker');
  p.on('request', r => { if (!/^(file|blob|data):/.test(r.url())) problems.push(`[licence maker] asked for ${r.url()}`); });
  await p.goto(url); await a11y(p, 'licence maker'); await shot(p, 'licence-maker-start');
  await p.getByLabel('New password').fill(secret); await p.getByLabel('The same again').fill('something else');
  await p.getByRole('button', { name: 'Make my key file' }).click(); await p.getByText('not the same').waitFor();
  await p.getByLabel('The same again').fill(secret);
  const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Make my key file' }).click()]);
  const saved = await file.path(), forProgram = await p.locator('#public').inputValue(), kept = fs.readFileSync(saved, 'utf8');
  check(file.suggestedFilename() === 'xplocore-owner-key.json' && !/"d"/.test(kept), 'the owner key is saved, locked with the password');
  await a11y(p, 'licence maker, for the program');
  // The next day: open the file again and make a licence.
  await p.goto(url); await p.getByLabel('Key file').setInputFiles({ name: 'xplocore-owner-key.json', mimeType: 'application/json', buffer: Buffer.from(kept) });
  await p.getByLabel('Its password').fill('not the password'); await p.getByRole('button', { name: 'Open' }).click(); await p.getByText('does not fit').waitFor();
  await p.getByLabel('Its password').fill(secret); await p.getByRole('button', { name: 'Open' }).click();
  await p.locator('#sid').fill(' 12ab34cd '); await p.locator('#name').fill(customer); await p.locator('#expiry').fill('2098-03-05');
  await p.getByRole('button', { name: 'Make the licence key' }).click();
  await p.getByRole('heading', { name: `${customer}, until 5 March 2098` }).waitFor();
  await a11y(p, 'licence made'); await shot(p, 'licence-maker');
  const key = await p.locator('#key').inputValue();
  keys.owner.keys = keys.readOwner(forProgram).keys;
  const v = keys.verifyLicense(key, '12AB34CD');
  check(v.valid && v.payload.name === customer && v.payload.expiry === '2098-03-05', `the program accepts the licence made there ${v.error || ''}`);
  check(!keys.verifyLicense(key, '12AB34CE').valid, 'but not on another installation');
  // What an administrator sees during a trial. (This installation activates itself, so the answer is changed on its way.)
  const t = await lctx.newPage(), inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  let left = 20;
  await t.route('**/api/start*', async r => { const a = await r.fetch(), b = await a.json(); if (b.settings) Object.assign(b.settings, { license_trial: true, license_expiry: inDays(left) }); await r.fulfill({ response: a, json: b }); });
  watch(t, 'trial'); await signIn(t, 'admin', ADMIN_PW);
  await t.getByText(/Trial: (19|20|21) days left/).waitFor(); await a11y(t, 'trial'); await shot(t, 'trial');
  left = 3; await t.reload(); await t.getByText(/Trial: [234] days left/).waitFor(); await a11y(t, 'end of the trial');
  await t.getByRole('button', { name: 'Enter a key' }).click(); await t.getByText('Trial until').waitFor(); await shot(t, 'trial-settings');
  check(true, 'administrators see how long the trial lasts, and where to enter a key');
  await p.getByRole('button', { name: 'No end' }).click();
  check(await p.locator('#expiry').inputValue() === '2099-12-31' && await p.locator('#result').isHidden(), 'after a change the earlier key is gone');
  await lctx.close();
  };
  const parts = { licence: licencePart, abroad: abroadPart, screens: screensPart, look: lookPart, search: searchPart, work: workPart, settings: settingsPart, staff: staffPart, phone: phonePart };
  await Promise.all(Object.entries(parts).filter(([k]) => !ONLY.length || ONLY.includes(k)).map(([k, run]) => run().catch(e => problems.push(`${k} stopped: ${e.message.split('\n').slice(0, 3).join(' ')}`))));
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

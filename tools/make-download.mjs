#!/usr/bin/env node
/**
 * Makes the ZIP a customer gets:   npm run download      (or: node tools/make-download.mjs [FOLDER])
 *
 * It holds the program as it is in this folder, without tests, tools and notes for the
 * owner, and it installs and updates without this repository. Its name ends in "-test" as
 * long as something is missing that it needs to be sold.
 *
 * In the *.md files, what stands between <!-- repository only --> and <!-- /repository only -->,
 * every line with the first mark in it, and lines that begin with tests/ or tools/, are left out; <!-- download only … --> is shown.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
const read = (name) => fs.readFileSync(path.join(ROOT, name));
const stop = (text) => { console.error(text); process.exit(1); };

const LEFT_OUT = /^(tests|tools|\.github|\.claude)\/|^(\.gitignore|\.gitattributes|eslint\.config\.mjs|vitest\.config\.mjs)$/;
const NEEDED = ['install.sh', 'install.ps1', 'install.cmd', 'update.sh', 'update.cmd', 'docker-compose.yml', 'Dockerfile', '.env.example', 'package.json', 'package-lock.json', 'server/index.js', 'server/owner-key.txt', 'src/main.tsx', 'README.md', 'INSTALL.md', 'GUIDE.md'];
const BINARY = /\.(png|jpe?g|webp|ico|woff2?)$/;

/** Replaces exactly one place; if the file has changed so that it is not there, nothing is made. */
const swap = (text, from, to, name) => { if (text.split(from).length !== 2) stop(`${name}: "${from}" should be there once.`); return text.replace(from, () => to); };
const forCustomer = {
  'install.sh': (t) => swap(t.replace(/^.*raw\.githubusercontent.*\n/m, ''), /^REPO=\S+$/m, "REPO=''", 'install.sh'),
  'install.ps1': (t) => swap(t.replace(/^.*raw\.githubusercontent.*\n/m, ''), /\$Repo = '[^']+'/, "$Repo = ''", 'install.ps1'),
  'server/owner-key.txt': (t) => `# The public key of the vendor. Licence keys are checked with it.\n${t.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#')).map(l => `${l.trim()}\n`).join('')}`,
  'package.json': (t) => {
    const p = JSON.parse(t);
    for (const s of ['lint', 'test', 'check', 'test:e2e', 'download']) delete p.scripts[s];      // their files are not in the download
    return `${JSON.stringify(p, null, 2)}\n`;
  }
};
const MARK = '<!-- repository only -->';
const text = (name, t) => {
  if (!name.endsWith('.md')) return t;
  return t.replace(/^<!-- repository only -->\n[\s\S]*?^<!-- \/repository only -->\n/gm, '').split('\n').filter(l => !l.includes(MARK) && !/^(tests|tools)\//.test(l)).join('\n')
    .replace(/^<!-- download only\n([\s\S]*?)^-->\n/gm, '$1').replace(/\n{3,}/g, '\n\n');
};

// ------------------------------------------------------------------ packages made by others
const OWN_WORDS = { busboy: 'MIT', streamsearch: 'MIT' };                // they say it in their LICENSE file, not in the package list
const packages = () => {
  const rows = { used: new Map(), building: new Map() };
  for (const [where, p] of Object.entries(JSON.parse(read('package-lock.json')).packages)) {
    if (!where || p.link) continue;
    const name = p.name || where.split('node_modules/').pop(), licence = p.license || OWN_WORDS[name];
    if (!licence) stop(`Which licence does the package "${name}" have? Add it to OWN_WORDS in tools/make-download.mjs.`);
    rows[p.dev || p.devOptional ? 'building' : 'used'].set(`${name} ${p.version}`, [name, p.version, licence]);
  }
  const table = (m) => `| Package | Version | Licence |\n| --- | --- | --- |\n${[...m.values()].sort((a, b) => a[0].localeCompare(b[0], 'en')).map(r => `| ${r.join(' | ')} |\n`).join('')}`;
  return `# Software from others

XploCore uses free software made by others. It is not part of this download: the installer
gets it from its makers. Each package stays under its own licence, whose text comes with
it (in \`node_modules\`, and under https://www.npmjs.com/package/NAME). The licence terms
of XploCore do not limit the rights these licences give you.

## Programs

| Program | Licence | What for |
| --- | --- | --- |
| Node.js | MIT | runs the server |
| MariaDB | GPL-2.0 | the database |
| Alpine Linux | several free licences | base of the containers |
| Caddy | Apache-2.0 | https, only if you switch it on |
| phpMyAdmin | GPL-2.0 | view of the database, only if you start it |

## Packages the program works with

${table(rows.used)}
## Packages only used while it is built

${table(rows.building)}`;
};

// ------------------------------------------------------------------ what goes in
const files = new Map(), version = JSON.parse(read('package.json')).version, top = `xplocore-${version}`;
const add = (name, data, mode = 0o644) => files.set(name, { data, mode });
for (const line of git('ls-files', '-s', '-z').split('\0').filter(Boolean)) {
  const [, mode, name] = line.match(/^(\d+) \S+ \d+\t(.*)$/s);
  if (LEFT_OUT.test(name) || !fs.existsSync(path.join(ROOT, name))) continue;
  let data = read(name);
  if (!BINARY.test(name)) {
    let t = text(name, data.toString('utf8').replace(/\r\n/g, '\n'));
    if (forCustomer[name]) t = forCustomer[name](t);
    data = Buffer.from(/\.(cmd|ps1)$/.test(name) ? t.replace(/\n/g, '\r\n') : t);
  }
  add(name, data, mode === '100755' ? 0o755 : 0o644);
}
const terms = read('tools/LICENCE-TERMS.md').toString('utf8').replace(/\r\n/g, '\n');
add('LICENCE-TERMS.md', Buffer.from(terms));
add('THIRD-PARTY.md', Buffer.from(packages()));

// ------------------------------------------------------------------ is it right?
for (const n of NEEDED) if (!files.has(n)) stop(`${n} is missing.`);
const leaks = [];
for (const [name, { data }] of files) {
  if (BINARY.test(name)) continue;
  const t = data.toString('utf8'), found = t.match(/mubashiribstec|raw\.githubusercontent/i) || (name.endsWith('.md') && name !== 'THIRD-PARTY.md' && t.match(/GitHub|owner.key|licence maker|(repository|download) only/i));
  if (found) leaks.push(`  ${name}: ${t.slice(0, found.index).split('\n').pop()}${t.slice(found.index).split('\n')[0]}`);
}
if (leaks.length) stop(`A customer should not read this. Mark it in the file (see the first lines of tools/make-download.mjs):\n${leaks.join('\n')}`);
const missing = [
  !/^key /m.test(files.get('server/owner-key.txt').data.toString()) && 'There is no owner key in server/owner-key.txt: every copy would activate itself, without trial and without licence (README.md, "Licence keys").',
  /DRAFT|\[[^\]]+\](?!\()/.test(terms) && 'The licence terms are a draft: tools/LICENCE-TERMS.md.',
  git('status', '--porcelain').trim() && 'Some files here are changed and not committed.'
].filter(Boolean);

// ------------------------------------------------------------------ the ZIP (with the rights of the files, so that install.sh can be started)
const day = new Date(Number(process.env.SOURCE_DATE_EPOCH || (() => { try { return git('log', '-1', '--format=%ct'); } catch { return Date.now() / 1000; } })()) * 1000);
const time = (day.getUTCHours() << 11) | (day.getUTCMinutes() << 5) | (day.getUTCSeconds() >> 1), date = ((day.getUTCFullYear() - 1980) << 9) | ((day.getUTCMonth() + 1) << 5) | day.getUTCDate();
const parts = [], index = [];
let at = 0;
for (const [name, { data, mode }] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const n = Buffer.from(`${top}/${name}`), packed = zlib.deflateRawSync(data, { level: 9 }), h = Buffer.alloc(26);
  h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(8, 4); h.writeUInt16LE(time, 6); h.writeUInt16LE(date, 8);
  h.writeUInt32LE(zlib.crc32(data), 10); h.writeUInt32LE(packed.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
  const end = Buffer.alloc(14);
  end.writeUInt32LE(((0o100000 | mode) << 16) >>> 0, 6); end.writeUInt32LE(at, 10);
  parts.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, packed);
  index.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), h, end, n);
  at += 30 + n.length + packed.length;
}
const list = Buffer.concat(index), tail = Buffer.alloc(18);
tail.writeUInt16LE(files.size, 4); tail.writeUInt16LE(files.size, 6); tail.writeUInt32LE(list.length, 8); tail.writeUInt32LE(at, 12);
const folder = path.resolve(process.argv[2] || path.join(ROOT, 'download')), out = path.join(folder, `${top}${missing.length ? '-test' : ''}.zip`);
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(out, Buffer.concat([...parts, list, Buffer.from('PK\x05\x06', 'latin1'), tail]));
console.log(`${out}\n${files.size} files, ${Math.round(fs.statSync(out).size / 1024)} KB`);
if (missing.length) console.log(`\nOnly for trying out, not for selling:\n${missing.map(m => `  - ${m}`).join('\n')}`);

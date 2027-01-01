import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The ZIP file for customers (tools/make-download.mjs).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xplo-zip-')), version = JSON.parse(fs.readFileSync('package.json')).version;
let zip, said, names, read;

beforeAll(async () => {
  said = execFileSync('node', ['tools/make-download.mjs', dir], { encoding: 'utf8' });
  zip = await JSZip.loadAsync(fs.readFileSync(said.split('\n')[0]), { checkCRC32: true });
  names = Object.keys(zip.files).map(n => n.replace(`xplocore-${version}/`, ''));
  read = (n) => zip.file(`xplocore-${version}/${n}`).async('string');
});
afterAll(() => fs.rmSync(dir, { recursive: true }));

describe('the ZIP file for customers', () => {
  it('holds the program, and nothing that is only for the owner', () => {
    for (const n of ['install.cmd', 'install.sh', 'update.cmd', 'server/index.js', 'server/migrations/007_trial.js', 'src/main.tsx', 'LICENCE-TERMS.md', 'THIRD-PARTY.md', '.env.example']) expect(names).toContain(n);
    expect(names.filter(n => /^(tests|tools|\.git|\.claude|node_modules|dist|uploads|backups|download)|\.env$|owner-key.*json|\.pem$/.test(n))).toEqual([]);
  });

  it('can be started after unpacking on Linux and Mac', () => {
    expect(zip.file(`xplocore-${version}/install.sh`).unixPermissions & 0o777).toBe(0o755);
    expect(zip.file(`xplocore-${version}/README.md`).unixPermissions & 0o777).toBe(0o644);
  });

  it('does not lead to the repository', async () => {
    expect(await read('install.sh')).toContain("\nREPO=''\n");
    expect(await read('install.ps1')).toContain("$Repo = ''");
    const guide = await read('INSTALL.md');
    expect(guide).toContain('Unpack the new ZIP file into a **new** folder');
    expect(guide).not.toMatch(/<!--|-->|github/i);
    expect(await read('README.md')).not.toMatch(/<!--|-->|github|licence maker/i);
  });

  it('has Windows line ends where Windows needs them, and only there', async () => {
    expect(await read('install.cmd')).toMatch(/\r\n/);
    expect(await read('install.cmd')).not.toMatch(/[^\r]\n/);
    expect(await read('install.sh')).not.toContain('\r');
  });

  it('names every package of others with its licence', async () => {
    const list = await read('THIRD-PARTY.md');
    for (const [n, v] of Object.entries(JSON.parse(fs.readFileSync('package.json')).dependencies)) expect(list, n).toMatch(new RegExp(`\\| ${n.replace(/[/.]/g, '\\$&')} \\| [\\d.]+ \\| .+ \\|`), v);
    expect(list).not.toMatch(/\| undefined \|/);
  });

  it('says when it must not be sold yet', async () => {
    const key = /^key /m.test(fs.readFileSync('server/owner-key.txt', 'utf8')), draft = (await read('LICENCE-TERMS.md')).includes('DRAFT');
    if (!key) expect(said).toContain('no owner key');
    if (draft) expect(said).toContain('a draft');
    if (!key || draft) expect(fs.readdirSync(dir)).toEqual([`xplocore-${version}-test.zip`]);
  });
});

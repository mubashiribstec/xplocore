'use strict';
const fs = require('fs');
const zlib = require('zlib');
const { pipeline } = require('stream');
const { pipeline: piped } = require('stream/promises');
const { bad } = require('./http');

/**
 * Writes and reads .tar.gz files entry by entry, so that a backup never has to
 * fit into the memory. Every program that knows tar can open them.
 */
const BLOCK = 512;
const octal = (n, len) => `${n.toString(8).padStart(len - 1, '0')}\0`;
const header = (name, size, type) => {
  const b = Buffer.alloc(BLOCK);
  b.write(name, 0, 100, 'utf8');
  b.write(octal(0o600, 8), 100); b.write(octal(0, 8), 108); b.write(octal(0, 8), 116);
  b.write(octal(size, 12), 124); b.write(octal(Math.floor(Date.now() / 1000), 12), 136);
  b.write(' '.repeat(8), 148); b.write(type, 156); b.write('ustar\x0000', 257, 'latin1');
  b.write(`${octal(b.reduce((s, x) => s + x, 0), 7)} `, 148);
  return b;
};
/** Names over 100 bytes go into an entry of their own: "<length of this line> path=<name>". */
const longName = (name) => {
  const rest = ` path=${name}\n`, own = Buffer.byteLength(rest);
  let len = own + String(own).length;
  if (own + String(len).length !== len) len++;
  return Buffer.from(`${len}${rest}`);
};
const padding = (size) => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);

/** add() and addFile() in the order wanted, then end(). After an error call abort(). */
const pack = (file) => {
  const gz = zlib.createGzip(), written = piped(gz, fs.createWriteStream(file, { mode: 0o600 }));
  written.catch(() => {});                                      // reported by the write that notices it, or by end()
  const write = (chunk) => new Promise((resolve, reject) => { gz.write(chunk, e => (e ? reject(gz.errored || e) : resolve())); });
  const head = async (name, size) => {
    if (Buffer.byteLength(name) > 100) { const l = longName(name); await write(Buffer.concat([header('long-name', l.length, 'x'), l, padding(l.length)])); }
    await write(header(name, size, '0'));
  };
  return {
    async add(name, content) {
      const body = Buffer.from(content);
      await head(name, body.length);
      await write(Buffer.concat([body, padding(body.length)]));
    },
    async addFile(name, source) {
      const fd = await fs.promises.open(source, 'r');
      try {
        const { size } = await fd.stat(), buffer = Buffer.alloc(1 << 20);
        await head(name, size);
        for (let left = size; left > 0;) {
          const { bytesRead } = await fd.read(buffer, 0, Math.min(left, buffer.length));
          if (!bytesRead) throw new Error(`${source} became shorter while it was read`);
          await write(Buffer.from(buffer.subarray(0, bytesRead)));
          left -= bytesRead;
        }
        await write(padding(size));
      } finally { await fd.close(); }
    },
    async end() { await write(Buffer.alloc(2 * BLOCK)); gz.end(); await written; },
    abort() { gz.destroy(); }
  };
};

const text = (b, from, len) => { const s = b.subarray(from, from + len), end = s.indexOf(0); return s.toString('utf8', 0, end < 0 ? len : end); };

/** The files in an archive, one after the other: { name, size, read(max) }. What is not read is skipped. */
async function* unpack(file) {
  const gunzip = zlib.createGunzip();
  pipeline(fs.createReadStream(file), gunzip, () => {});        // an error reaches us through the loop below
  const chunks = gunzip[Symbol.asyncIterator](), next = () => chunks.next().catch((e) => {
    throw !String(e.code).startsWith('Z_') ? e : bad(e.code === 'Z_BUF_ERROR' ? 'The backup file is incomplete' : 'This file is not a backup, or it is damaged');
  });
  let rest = Buffer.alloc(0);
  const take = async (n) => {
    const parts = [];
    for (let left = n; left > 0;) {
      if (!rest.length) { const { value, done } = await next(); if (done) break; rest = value; continue; }
      const part = rest.subarray(0, left);
      parts.push(part); left -= part.length; rest = rest.subarray(part.length);
    }
    return Buffer.concat(parts);
  };
  try {
    let long = '';
    for (;;) {
      const b = await take(BLOCK);
      if (b.length < BLOCK || b.every(x => x === 0)) return;
      const sum = b.reduce((s, x, i) => s + (i >= 148 && i < 156 ? 32 : x), 0);
      if (parseInt(text(b, 148, 8), 8) !== sum) throw bad('This file is not a backup');
      const size = parseInt(text(b, 124, 12), 8) || 0, type = String.fromCharCode(b[156] || 48), prefix = text(b, 257, 5) === 'ustar' ? text(b, 345, 155) : '';
      let left = size;
      const read = async (max = left) => { const part = await take(Math.min(max, left)); if (left && !part.length) throw bad('The backup file is incomplete'); left -= part.length; return part; };
      if (type === 'x' || type === 'L') {                       // a long name for the next entry
        const own = (await read()).toString('utf8');
        long = type === 'L' ? own.replace(/\0+$/, '') : own.match(/^\d+ path=(.*)$/m)?.[1] || long;
      } else if (type === '0') {
        const name = (long || (prefix ? `${prefix}/` : '') + text(b, 0, 100)).replace(/^\.\//, '');
        long = '';
        yield { name, size, read };
      } else long = '';
      while (left) await read(Math.min(left, 1 << 20));
      await take(padding(size).length);
    }
  } finally { gunzip.destroy(); }
}

module.exports = { pack, unpack };

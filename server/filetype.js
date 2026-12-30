'use strict';
const fs = require('fs');

/**
 * What a file really is, judged by its first bytes. The browser's word (and the
 * file name) can be anything, so uploads are checked here before they are kept.
 */
const starts = (b, ...bytes) => bytes.every((x, i) => b[i] === x);
const ascii = (b, from, to) => b.subarray(from, to).toString('latin1');
const detect = (b) => {
  if (starts(b, 0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (starts(b, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (ascii(b, 0, 4) === 'GIF8') return 'gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'webp';
  if (ascii(b, 0, 1024).includes('%PDF-')) return 'pdf';
  if (starts(b, 0x50, 0x4b, 0x03, 0x04)) return 'zip';                       // docx, xlsx, pptx
  if (starts(b, 0xd0, 0xcf, 0x11, 0xe0)) return 'ole';                       // doc, xls, ppt
  return b.includes(0) ? null : 'text';
};
const EXPECTED = {
  'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf',
  'application/msword': 'ole', 'text/plain': 'text', 'text/csv': 'text'
};
const expectedFor = (mime) => EXPECTED[mime]
  || (mime.startsWith('application/vnd.openxmlformats-officedocument.') ? 'zip' : mime === 'application/vnd.ms-excel' ? ['ole', 'text'] : mime.startsWith('application/vnd.ms-') ? ['ole', 'zip'] : null);
const isAllowed = (mime) => !!expectedFor(String(mime || '').toLowerCase());

/** True when the content fits the type it was sent as. */
const matches = (mime, file) => {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(2048), n = fs.readSync(fd, b, 0, b.length, 0);
    return n > 0 && [].concat(expectedFor(String(mime).toLowerCase())).includes(detect(b.subarray(0, n)));
  } finally { fs.closeSync(fd); }
};

module.exports = { detect, isAllowed, matches };

'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const filetype = require('./filetype');
const { bad } = require('./http');

/** Papers people upload: PDF, Office files, text or pictures up to 10 MB, one folder per staff member or asset. */
const safeName = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');

/** Receives one file into the folder `dirOf(req)` names. Check permissions before this runs. */
const fileUpload = (dirOf) => multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => { const dir = dirOf(req); fs.mkdirSync(dir, { recursive: true }); cb(null, dir); },
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${file.originalname.replace(/[^A-Za-z0-9._-]/g, '_').slice(-100)}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = filetype.isAllowed(file.mimetype);
    cb(ok ? null : bad('This kind of file is not accepted. Use PDF, Word, Excel, text or a picture.'), ok);
  }
}).single('file');

/** Keep the uploaded file only when its content is what it says and `save` succeeds. */
const keepUpload = async (file, save) => {
  if (!file) throw bad('No file uploaded');
  try {
    if (!filetype.matches(file.mimetype, file.path)) throw bad('The content of this file does not fit its type. Please check the file.');
    return await save();
  } catch (e) { fs.unlink(file.path, () => {}); throw e; }
};
const sendFile = (res, filePath, { original_filename, mime_type }) => {
  if (!fs.existsSync(filePath)) return res.status(410).json({ error: 'File missing on disk' });
  res.setHeader('Content-Type', mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${String(original_filename || 'document').replace(/[^A-Za-z0-9._ -]/g, '_')}"`);
  return fs.createReadStream(filePath).pipe(res);
};
const newFileId = (prefix) => `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

module.exports = { safeName, fileUpload, keepUpload, sendFile, newFileId, inFolder: (dir, name) => path.join(dir, path.basename(name)) };

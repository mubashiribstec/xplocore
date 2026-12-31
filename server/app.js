'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const config = require('./config');
const { query } = require('./db');
const settings = require('./settings');
const { requestId, limitUpload, errorHandler, h, HttpError } = require('./http');
const { isRestoring } = require('./backup');
const { authenticate, optionalAuth, requireSafeAccount, licenseGuard } = require('./auth/middleware');

/** Sends the copy that was packed at build time (vite.config.ts) when the browser can read it. */
const packed = (dir) => {
  const files = new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
  return (req, res, next) => {
    const name = req.path.slice(1);
    if (files.has(`${name}.gz`)) {
      res.vary('Accept-Encoding');
      const [ext, encoding] = [['br', 'br'], ['gz', 'gzip']].find(([, e]) => req.acceptsEncodings(e)) || [];
      if (ext) { res.set('Content-Encoding', encoding).type(path.extname(name)); req.url = `/${name}.${ext}`; }
    }
    next();
  };
};

const buildApp = () => {
  const app = express();
  app.disable('x-powered-by');
  if (config.TRUST_PROXY) app.set('trust proxy', config.TRUST_PROXY);

  app.use(requestId, limitUpload);
  app.use(helmet({
    // Everything is served from this origin: no CDNs, no inline scripts.
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'font-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': null
      }
    },
    crossOriginEmbedderPolicy: false,
    // HSTS only makes sense once the site is really served over HTTPS (set TRUST_PROXY behind a TLS proxy).
    hsts: !!config.TRUST_PROXY
  }));
  app.use(compression());
  if (config.CORS_ORIGIN) app.use(cors({ origin: config.CORS_ORIGIN }));

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', h(async (_req, res) => {
    let db = false;
    try { await query('SELECT 1'); db = true; } catch (_) { /* reported below */ }
    const ready = db && settings.isLoaded();
    res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'starting', db });
  }));

  const api = express.Router();
  const auth = require('./routes/auth');
  const settingsRoutes = require('./routes/settings');

  // While a backup is being restored nothing may be written: it would be lost, or mixed with the restored records.
  api.use((req, _res, next) => next(isRestoring() && !['GET', 'HEAD'].includes(req.method) ? new HttpError(503, 'A backup is being restored. Please try again in a few minutes.') : undefined));
  // 1. Public
  api.get('/start', optionalAuth, auth.start);
  api.get('/settings', optionalAuth, settingsRoutes.getSettings);
  api.get('/settings/logo', settingsRoutes.getLogo);
  api.get('/manifest', settingsRoutes.getManifest);
  api.use(auth.publicRouter);
  // 2. Signed in (works before the licence is active and before a required password change)
  api.use(authenticate);
  api.use(auth.sessionRouter);
  api.use(requireSafeAccount);
  api.use(settingsRoutes.preLicenseRouter);
  // 3. Everything else needs a valid licence
  api.use(licenseGuard);
  api.use(settingsRoutes.router);
  api.use(require('./routes/users').router);
  api.use(require('./routes/me').router);
  api.use(require('./routes/reports').router);
  api.use(require('./routes/overview').router);
  api.use(require('./routes/time').router);
  api.use(require('./routes/payroll').router);
  api.use(require('./routes/documents').router);
  api.use(require('./routes/inventory').router);
  api.use(require('./routes/requests').router);
  api.use(require('./routes/notifications').router);
  api.use(require('./routes/search').router);
  api.use(require('./routes/admin').router);
  api.use(require('./routes/crud').router);
  api.use((_req, res) => res.status(404).json({ error: 'API endpoint not found' }));

  app.use('/api', api);

  // Built frontend: hashed assets can be cached forever, index.html never.
  if (fs.existsSync(config.STATIC_DIR)) {
    app.use('/assets', packed(path.join(config.STATIC_DIR, 'assets')), express.static(path.join(config.STATIC_DIR, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(config.STATIC_DIR, { index: false, maxAge: '1h' }));
    // Express 5 needs a named wildcard; the braces make it match "/" too.
    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.STATIC_DIR, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
};

module.exports = { buildApp };

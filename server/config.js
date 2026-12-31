'use strict';
const path = require('path');

// Native (non-Docker) installs keep their settings in a .env file at the repo root.
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (_) { /* no .env — fine */ }

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const IS_TEST = NODE_ENV === 'test';
const DEFAULT_JWT_SECRET = 'smartstock_jwt_2025_default';
const DEFAULT_LICENSE_SECRET = 'smartstock_enterprise_master_key_2025';

const config = {
  NODE_ENV, IS_PROD, IS_TEST,
  VERSION: require('../package.json').version,
  PORT: Number(process.env.PORT) || 3000,
  JWT_SECRET: process.env.JWT_SECRET || DEFAULT_JWT_SECRET,
  LICENSE_SECRET: process.env.LICENSE_SECRET || DEFAULT_LICENSE_SECRET,
  CORS_ORIGIN: process.env.CORS_ORIGIN || (IS_PROD ? false : '*'),
  // Number of reverse proxies in front of the app (0 = none). Needed for correct
  // client IPs in rate limiting when running behind nginx / a load balancer.
  TRUST_PROXY: process.env.TRUST_PROXY ? (Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY) : false,
  PUBLIC_URL: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  UPLOAD_DIR: process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads'),
  BACKUP_DIR: process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups'),
  STATIC_DIR: path.join(__dirname, '..', 'dist'),
  DB: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'inventory_user',
    password: process.env.DB_PASSWORD || 'inventory_password',
    database: process.env.DB_NAME || 'smartstock',
    connectionLimit: Number(process.env.DB_POOL_SIZE) || 10
  }
};

config.HAS_DEFAULT_SECRETS = config.JWT_SECRET === DEFAULT_JWT_SECRET || config.LICENSE_SECRET === DEFAULT_LICENSE_SECRET;

// Refuse to start in production with insecure defaults.
const assertProductionSafe = () => {
  if (IS_PROD) {
    const fatals = [];
    if (config.JWT_SECRET === DEFAULT_JWT_SECRET || config.JWT_SECRET.length < 16)
      fatals.push('JWT_SECRET must be set to a strong value (16+ characters) in production');
    if (config.LICENSE_SECRET === DEFAULT_LICENSE_SECRET)
      fatals.push('LICENSE_SECRET must be set to a strong value in production');
    if (!process.env.DB_PASSWORD)
      fatals.push('DB_PASSWORD must be set in production');
    if (fatals.length) {
      console.error('[FATAL] Refusing to start with insecure defaults:');
      fatals.forEach(m => console.error(`  - ${m}`));
      process.exit(1);
    }
  } else if (!IS_TEST) {
    if (!process.env.JWT_SECRET) console.warn('[WARN] JWT_SECRET not set — using insecure default (dev only)');
    if (!process.env.LICENSE_SECRET) console.warn('[WARN] LICENSE_SECRET not set — using insecure default (dev only)');
    if (!process.env.DB_PASSWORD) console.warn('[WARN] DB_PASSWORD not set in environment');
  }
};

module.exports = { ...config, assertProductionSafe };

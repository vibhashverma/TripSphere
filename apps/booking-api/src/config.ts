import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Minimal .env loader (no dependency). Real env vars win.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const envPath = path.join(root, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*([^#]*?)\s*(#.*)?$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const isTest = process.env.NODE_ENV === 'test' || !!process.env.VITEST;
export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isTest,
  isProd: process.env.NODE_ENV === 'production',
  port: Number(process.env.API_PORT ?? 4000),
  databaseUrl: isTest
    ? (process.env.TEST_DATABASE_URL ?? 'postgres://tripsphere@127.0.0.1:5440/tripsphere_test')
    : (process.env.DATABASE_URL ?? 'postgres://tripsphere@127.0.0.1:5440/tripsphere'),
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-do-not-use-in-prod-0000',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET ?? 'dev-refresh-secret-do-not-use-in-prod-000',
  webhookSecret: process.env.PAYMENT_WEBHOOK_SECRET ?? 'dev-webhook-secret',
  pricingUrl: process.env.PRICING_SERVICE_URL ?? 'http://127.0.0.1:8101',
  searchUrl: process.env.SEARCH_SERVICE_URL ?? 'http://127.0.0.1:8102',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  holdTtlSeconds: Number(process.env.HOLD_TTL_SECONDS ?? 600),
  accessTtl: '15m',
  refreshTtlDays: 14,
};

if (config.isProd && /dev-|change-me/.test(config.jwtAccessSecret + config.jwtRefreshSecret + config.webhookSecret)) {
  throw new Error('Refusing to start in production with placeholder secrets');
}

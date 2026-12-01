import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import yaml from 'js-yaml';
import swaggerUi from 'swagger-ui-express';
import { config } from './config.js';
import { q } from './db.js';
import { AppError } from './errors.js';
import { log } from './logger.js';
import { authRouter } from './routes/auth.js';
import { adminRouter, managerRouter, supportRouter } from './routes/staff.js';
import { travelRouter } from './routes/travel.js';

const metrics = { requests: new Map<string, number>(), durationMsSum: 0, count: 0 };

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: config.webOrigin.split(','), credentials: false, exposedHeaders: ['x-request-id'] }));

  // Request ID + structured access log + metrics
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('x-request-id');
    req.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    res.setHeader('x-request-id', req.requestId);
    const t0 = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      const key = `${req.method} ${req.route?.path ?? 'unmatched'} ${res.statusCode}`;
      metrics.requests.set(key, (metrics.requests.get(key) ?? 0) + 1); metrics.durationMsSum += ms; metrics.count++;
      if (req.path !== '/health' && req.path !== '/ready') log.info('http', { requestId: req.requestId, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms), userId: req.actor?.id });
    });
    next();
  });

  // Raw body is required to verify webhook signatures.
  app.use(express.json({ limit: '100kb', verify: (req, _res, buf) => { (req as any).rawBody = buf.toString('utf8'); } }));

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/ready', async (_req, res) => {
    try { await q('SELECT 1'); res.json({ status: 'ready' }); } catch { res.status(503).json({ status: 'not_ready' }); }
  });
  app.get('/metrics', (_req, res) => {
    const lines = ['# TYPE tripsphere_http_requests_total counter', ...[...metrics.requests].map(([k, v]) => { const [m, p, s] = k.split(' '); return `tripsphere_http_requests_total{method="${m}",route="${p}",status="${s}"} ${v}`; }),
      '# TYPE tripsphere_http_request_duration_ms_sum counter', `tripsphere_http_request_duration_ms_sum ${metrics.durationMsSum.toFixed(1)}`, `tripsphere_http_request_duration_ms_count ${metrics.count}`];
    res.type('text/plain').send(lines.join('\n') + '\n');
  });

  const specPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/api/openapi.yaml');
  if (fs.existsSync(specPath)) {
    const spec = yaml.load(fs.readFileSync(specPath, 'utf8')) as object;
    app.get('/api/v1/openapi.json', (_req, res) => res.json(spec));
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(spec));
  }

  const authLimiter = rateLimit({ windowMs: 60_000, limit: config.isTest ? 10_000 : 20, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Too many attempts. Try again in a minute.' } } });
  const api = express.Router();
  api.use('/auth', authLimiter, authRouter);
  api.use('/manager', managerRouter);
  api.use('/support', supportRouter);
  api.use('/admin', adminRouter);
  api.use('/', travelRouter);
  app.use('/api/v1', api);

  app.use((req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Route not found', requestId: req.requestId } }));

  // Central error handler: safe messages only, never stack traces or SQL.
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId: req.requestId } });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json', message: 'Malformed JSON body', requestId: req.requestId } });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body too large', requestId: req.requestId } });
    if (err?.code === '23514' && /inventory_no_overbooking/.test(err.constraint ?? '')) return res.status(409).json({ error: { code: 'sold_out', message: 'Not enough rooms available', requestId: req.requestId } });
    log.error('unhandled error', { requestId: req.requestId, path: req.path, error: String(err?.message), code: err?.code, stack: config.isProd ? undefined : err?.stack });
    res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong. Quote the request id to support.', requestId: req.requestId } });
  });
  return app;
}

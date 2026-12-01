import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { log } from './logger.js';
import './modules/booking.js'; // registers job handlers (API can also process jobs when run with EMBEDDED_WORKER=1)
import './modules/notify.js';

const app = createApp();
const server = app.listen(config.port, () => log.info('booking-api listening', { port: config.port, env: config.env }));

if (process.env.EMBEDDED_WORKER === '1') {
  const { startWorkerLoop } = await import('./worker-loop.js');
  startWorkerLoop();
}

// Graceful shutdown: stop accepting connections, let in-flight requests finish, close DB pool.
let closing = false;
async function shutdown(sig: string) {
  if (closing) return; closing = true;
  log.info('shutting down', { sig });
  server.close(async () => { await pool.end().catch(() => {}); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

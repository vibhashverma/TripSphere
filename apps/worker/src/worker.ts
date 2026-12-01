// Standalone worker process: expired-hold sweeper + job queue (notifications, refunds, payment reconciliation).
import { pool } from '../../booking-api/src/db.js';
import { log } from '../../booking-api/src/logger.js';
import { startWorkerLoop } from '../../booking-api/src/worker-loop.js';

const stop = startWorkerLoop();
async function shutdown(sig: string) {
  log.info('worker shutting down', { sig });
  stop();
  await new Promise((r) => setTimeout(r, 500));
  await pool.end().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

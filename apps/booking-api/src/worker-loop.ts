import { expireHolds } from './modules/booking.js';
import './modules/notify.js';
import { processOne } from './lib/jobs.js';
import { log } from './logger.js';

/** Background loop: drains the job queue and sweeps expired holds. Safe to run in N processes (SKIP LOCKED). */
export function startWorkerLoop(opts: { holdSweepMs?: number; pollMs?: number } = {}) {
  const { holdSweepMs = 10_000, pollMs = 1_000 } = opts;
  let stopped = false;
  const sweep = setInterval(() => { expireHolds().catch((e) => log.error('hold sweep failed', { error: String(e) })); }, holdSweepMs);
  (async () => {
    while (!stopped) {
      try { if (!(await processOne())) await new Promise((r) => setTimeout(r, pollMs)); }
      catch (e) { log.error('worker loop error', { error: String(e) }); await new Promise((r) => setTimeout(r, 2000)); }
    }
  })();
  log.info('worker loop started');
  return () => { stopped = true; clearInterval(sweep); };
}

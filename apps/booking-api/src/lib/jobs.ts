import { q, tx, type Db } from '../db.js';
import { log } from '../logger.js';

/**
 * Postgres-backed job queue (SELECT ... FOR UPDATE SKIP LOCKED). Chosen over BullMQ because jobs are enqueued in the
 * SAME transaction as the state change that causes them (no dual-write gap) and Redis is optional in this build.
 * Handlers MUST be idempotent: delivery is at-least-once.
 */
export type JobHandler = (payload: any) => Promise<void>;
const handlers = new Map<string, JobHandler>();
export const registerHandler = (type: string, h: JobHandler) => handlers.set(type, h);
const deadHandlers = new Map<string, JobHandler>();
/** Called once when a job exhausts its retries (e.g. to mark a refund as failed so humans can act). */
export const registerDeadHandler = (type: string, h: JobHandler) => deadHandlers.set(type, h);

export async function enqueue(db: Db, type: string, payload: object, opts: { dedupeKey?: string; delaySec?: number; maxAttempts?: number } = {}) {
  await q(`INSERT INTO jobs(type,payload,dedupe_key,run_at,max_attempts) VALUES ($1,$2,$3, now() + make_interval(secs => $4), $5)
           ON CONFLICT (dedupe_key) DO NOTHING`, [type, JSON.stringify(payload), opts.dedupeKey ?? null, opts.delaySec ?? 0, opts.maxAttempts ?? 5], db);
}

const backoffSec = (attempt: number) => Math.min(2 ** attempt * 5, 600);

/** Claim and run one job. Returns false when nothing was runnable. */
export async function processOne(): Promise<boolean> {
  const job = await tx(async (c) => {
    // Reclaim jobs whose worker died mid-run (process restart safety).
    await q("UPDATE jobs SET status='failed' WHERE status='running' AND locked_at < now() - interval '5 minutes'", [], c);
    const r = await q(`UPDATE jobs SET status='running', locked_at=now(), attempts=attempts+1
      WHERE id = (SELECT id FROM jobs WHERE status IN ('queued','failed') AND run_at <= now() ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`, [], c);
    return r.rows[0];
  });
  if (!job) return false;
  try {
    const h = handlers.get(job.type);
    if (!h) throw new Error(`no handler for ${job.type}`);
    await h(job.payload);
    await q("UPDATE jobs SET status='done', last_error=NULL WHERE id=$1", [job.id]);
  } catch (e) {
    const dead = job.attempts >= job.max_attempts;
    await q(`UPDATE jobs SET status=$2, last_error=$3, run_at=now() + make_interval(secs => $4) WHERE id=$1`, [job.id, dead ? 'dead' : 'failed', String((e as Error).message).slice(0, 500), backoffSec(job.attempts)]);
    log.warn('job failed', { id: job.id, type: job.type, attempts: job.attempts, dead });
    if (dead) await deadHandlers.get(job.type)?.(job.payload).catch((err) => log.error('dead handler failed', { id: job.id, error: String(err) }));
  }
  return true;
}

export async function drain(max = 100) { let n = 0; while (n < max && (await processOne())) n++; return n; }

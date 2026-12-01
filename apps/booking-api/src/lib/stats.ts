import { q } from '../db.js';

export async function drainStats() {
  const r = await q("SELECT status, count(*)::int n FROM jobs GROUP BY status");
  const out: Record<string, number> = { queued: 0, running: 0, done: 0, failed: 0, dead: 0 };
  for (const x of r.rows) out[x.status] = x.n;
  return out;
}

import { unavailable } from '../errors.js';
import { log } from '../logger.js';

// Tiny per-host circuit breaker: after N consecutive failures fail fast for a cool-down period.
const breakers = new Map<string, { fails: number; openUntil: number }>();
const THRESHOLD = 5;
const COOLDOWN_MS = 10_000;

export function resetBreakers() { breakers.clear(); }

export class UpstreamClientError extends Error {
  constructor(public status: number, public body: any) { super(`upstream ${status}`); }
}

/**
 * POST JSON to an internal service with timeout + bounded retries (network/5xx only, exponential backoff).
 * ONLY use for idempotent/read-like calls (pricing, search). Non-idempotent provider calls (payments/refunds)
 * use provider-level idempotency keys instead of blind retries.
 */
export async function postJson<T>(url: string, body: unknown, opts: { timeoutMs?: number; retries?: number; requestId?: string; name: string }): Promise<T> {
  const { timeoutMs = 3000, retries = 2, requestId, name } = opts;
  const host = new URL(url).host;
  const br = breakers.get(host) ?? { fails: 0, openUntil: 0 };
  if (br.openUntil > Date.now()) throw unavailable(`${name} is temporarily unavailable`);
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(requestId ? { 'x-request-id': requestId } : {}) }, body: JSON.stringify(body), signal: ac.signal });
      if (res.status >= 500) throw new Error(`upstream ${res.status}`);
      const data = await res.json().catch(() => ({}));
      if (res.status >= 400) { breakers.set(host, { fails: 0, openUntil: 0 }); throw new UpstreamClientError(res.status, data); }
      breakers.set(host, { fails: 0, openUntil: 0 });
      return data as T;
    } catch (e) {
      if (e instanceof UpstreamClientError) throw e; // 4xx: never retry
      lastErr = e;
      log.warn('upstream call failed', { name, attempt, error: String((e as Error).message) });
      if (attempt < retries) await new Promise((r) => setTimeout(r, 100 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  const fails = br.fails + 1;
  breakers.set(host, { fails, openUntil: fails >= THRESHOLD ? Date.now() + COOLDOWN_MS : 0 });
  throw unavailable(`${name} is temporarily unavailable`);
}

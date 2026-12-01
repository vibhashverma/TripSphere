import crypto from 'node:crypto';
import { q } from '../db.js';
import { config } from '../config.js';

/**
 * PAYMENT SANDBOX — MOCK. There is no real PSP behind this. Provider state lives in the
 * sandbox_provider_* tables to behave like an external system (survives API restarts, can drift from ours).
 * Card numbers are never accepted: only sandbox tokens.
 *   tok_success  -> succeeds immediately
 *   tok_decline  -> fails immediately (card_declined)
 *   tok_delayed  -> returns "pending"; outcome is delivered later via signed webhook
 *   tok_timeout  -> provider processes the charge but the caller's request times out (ambiguous outcome)
 */
export interface ChargeResult { providerRef: string; status: 'succeeded' | 'failed' | 'pending'; failureReason?: string }
export class ProviderTimeout extends Error { constructor(public providerRef?: string) { super('payment provider timeout'); } }
export class ProviderOutage extends Error { constructor() { super('payment provider unavailable'); } }

/** Test/simulator controls for provider outage drills. */
export const sandboxControls = { outage: false, refundOutage: false };

const TOKENS = new Set(['tok_success', 'tok_decline', 'tok_delayed', 'tok_timeout']);
export const isValidToken = (t: string) => TOKENS.has(t);

export const paymentProvider = {
  name: 'sandbox',

  async charge(i: { idempotencyKey: string; amount: string; currency: string; token: string }): Promise<ChargeResult> {
    if (sandboxControls.outage) throw new ProviderOutage();
    // Idempotent at the provider: same key => same payment.
    const existing = await q('SELECT * FROM sandbox_provider_payments WHERE idempotency_key=$1', [i.idempotencyKey]);
    if (existing.rowCount) {
      const p = existing.rows[0];
      return { providerRef: p.provider_ref, status: p.status, failureReason: p.status === 'failed' ? 'card_declined' : undefined };
    }
    const status = i.token === 'tok_decline' ? 'failed' : i.token === 'tok_delayed' ? 'pending' : 'succeeded';
    const ref = 'pay_' + crypto.randomBytes(9).toString('hex');
    await q('INSERT INTO sandbox_provider_payments(provider_ref,idempotency_key,amount,currency,token,status) VALUES ($1,$2,$3,$4,$5,$6)', [ref, i.idempotencyKey, i.amount, i.currency, i.token, status]);
    if (i.token === 'tok_timeout') throw new ProviderTimeout(ref);
    return { providerRef: ref, status, failureReason: status === 'failed' ? 'card_declined' : undefined };
  },

  /** Authoritative provider-side state, used by reconciliation. */
  async getPaymentByKey(idempotencyKey: string) {
    if (sandboxControls.outage) throw new ProviderOutage();
    const r = await q('SELECT provider_ref, status, amount, refunded_amount FROM sandbox_provider_payments WHERE idempotency_key=$1', [idempotencyKey]);
    return r.rows[0] as { provider_ref: string; status: 'pending' | 'succeeded' | 'failed'; amount: string; refunded_amount: string } | undefined;
  },

  async refund(i: { idempotencyKey: string; paymentRef: string; amount: string }): Promise<{ providerRef: string }> {
    if (sandboxControls.outage || sandboxControls.refundOutage) throw new ProviderOutage();
    const ex = await q('SELECT provider_ref FROM sandbox_provider_refunds WHERE idempotency_key=$1', [i.idempotencyKey]);
    if (ex.rowCount) return { providerRef: ex.rows[0].provider_ref };
    const pay = await q('SELECT amount, refunded_amount, status FROM sandbox_provider_payments WHERE provider_ref=$1', [i.paymentRef]);
    if (!pay.rowCount || pay.rows[0].status !== 'succeeded') throw new Error('provider: payment not refundable');
    const ref = 'rf_' + crypto.randomBytes(9).toString('hex');
    await q('INSERT INTO sandbox_provider_refunds(provider_ref,idempotency_key,payment_ref,amount) VALUES ($1,$2,$3,$4)', [ref, i.idempotencyKey, i.paymentRef, i.amount]);
    await q('UPDATE sandbox_provider_payments SET refunded_amount = refunded_amount + $2 WHERE provider_ref=$1', [i.paymentRef, i.amount]);
    return { providerRef: ref };
  },

  /** Settle a pending sandbox payment (what a real PSP does asynchronously). */
  async settle(providerRef: string, outcome: 'succeeded' | 'failed') {
    await q("UPDATE sandbox_provider_payments SET status=$2 WHERE provider_ref=$1 AND status='pending'", [providerRef, outcome]);
  },
};

// ---- Webhook signing / verification (HMAC-SHA256 over `${timestamp}.${rawBody}`, 5 min tolerance) ----
export function signWebhook(rawBody: string, secret = config.webhookSecret, timestamp = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

export function verifyWebhook(rawBody: string, header: string | undefined, secret = config.webhookSecret, toleranceSec = 300, now = Date.now()): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || !parts.v1 || Math.abs(now / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  let given: Buffer;
  try { given = Buffer.from(parts.v1, 'hex'); } catch { return false; }
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

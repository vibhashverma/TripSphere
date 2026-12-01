/**
 * RESERVATION CONSISTENCY ENGINE
 *
 * Invariants (enforced by the database, not only by this code):
 *   I1  inventory.held_units + booked_units <= total_units       (CHECK inventory_no_overbooking)
 *   I2  a reservation is 'confirmed' only after a succeeded payment AND a live hold (single tx in applyPaymentOutcome)
 *   I3  at most one succeeded payment per reservation                (partial unique index)
 *   I4  a provider event id is applied at most once                  (UNIQUE payment_events)
 *
 * Concurrency technique: pessimistic row locks. createHold locks the inventory rows for the stay in date order
 * (SELECT ... FOR UPDATE ORDER BY date -> no lock-order deadlocks between overlapping stays), then performs a
 * guarded UPDATE (... WHERE total-held-booked >= units) and requires every night to be updated, otherwise the whole
 * transaction rolls back. Lock order elsewhere is always: hold -> reservation -> inventory.
 */
import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool, q, tx } from '../db.js';
import { badRequest, conflict, notFound, unauthorized, unavailable, AppError } from '../errors.js';
import type { Actor } from '../http/auth.js';
import { audit } from '../lib/audit.js';
import { nightsBetween, todayUtc } from '../lib/dates.js';
import { enqueue, registerDeadHandler, registerHandler } from '../lib/jobs.js';
import { log } from '../logger.js';
import { paymentProvider, ProviderOutage, ProviderTimeout, verifyWebhook, isValidToken, sandboxControls } from '../integrations/payment.js';
import { inventoryProvider } from '../integrations/misc.js';
import { config } from '../config.js';
import { notify } from './notify.js';
import { cancellationQuote, quoteStay, type StayInput } from './quotes.js';

type Actorish = Pick<Actor, 'id' | 'role'>;
const SYSTEM: Actorish = { id: '', role: 'system' };

// ---------------------------------------------------------------- state machine
export const TRANSITIONS: Record<string, string[]> = {
  payment_pending: ['confirmed', 'payment_failed', 'hold_expired'],
  payment_failed: ['payment_pending', 'hold_expired'],
  confirmed: ['cancelled'],
  cancelled: ['refund_pending'],
  refund_pending: ['refunded', 'partially_refunded', 'refund_failed'],
  refund_failed: ['refund_pending'],
  hold_expired: [],
  refunded: [],
  partially_refunded: [],
};

async function transition(c: PoolClient, res: { id: string; status: string }, to: string, actor: Actorish, reason?: string, extra: Record<string, unknown> = {}) {
  if (!TRANSITIONS[res.status]?.includes(to)) throw conflict('invalid_transition', `Cannot move reservation from ${res.status} to ${to}`);
  const sets = ['status=$2', 'updated_at=now()'];
  const vals: unknown[] = [res.id, to];
  for (const [k, v] of Object.entries(extra)) { vals.push(v); sets.push(`${k}=$${vals.length}`); }
  await q(`UPDATE reservations SET ${sets.join(',')} WHERE id=$1`, vals, c);
  await q('INSERT INTO reservation_status_history(reservation_id,from_status,to_status,actor_id,actor_role,reason) VALUES ($1,$2,$3,$4,$5,$6)', [res.id, res.status, to, actor.id || null, actor.role, reason ?? null], c);
  res.status = to;
}

// ---------------------------------------------------------------- inventory helpers
async function moveInventory(c: PoolClient, h: { room_type_id: string; check_in: string; check_out: string; units: number }, held: number, booked: number) {
  const nights = nightsBetween(h.check_in, h.check_out).length;
  const r = await q('UPDATE inventory SET held_units = held_units + $4, booked_units = booked_units + $5 WHERE room_type_id=$1 AND date >= $2 AND date < $3',
    [h.room_type_id, h.check_in, h.check_out, held * h.units, booked * h.units], c);
  if (r.rowCount !== nights) throw new Error(`inventory rows missing for stay (${r.rowCount}/${nights})`); // rolls back
}

async function releaseHold(c: PoolClient, hold: any, status: 'expired' | 'released') {
  if (hold.status !== 'active') return false;
  await moveInventory(c, hold, -1, 0);
  await q('UPDATE inventory_holds SET status=$2 WHERE id=$1', [hold.id, status], c);
  hold.status = status;
  return true;
}

// ---------------------------------------------------------------- holds
const stayKey = (s: StayInput) => JSON.stringify([s.roomTypeId, s.ratePlanId, s.checkIn, s.checkOut, s.units, s.adults, s.children]);

export async function createHold(actor: Actorish, input: StayInput, idemKey?: string, requestId?: string) {
  if (input.units < 1 || input.units > 5) throw badRequest('units must be between 1 and 5');
  const { quote, propertyId } = await quoteStay(input, requestId);
  const run = () => tx(async (c) => {
    if (idemKey) {
      await q('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`${actor.id}:${idemKey}`], c);
      const ex = await q('SELECT * FROM inventory_holds WHERE user_id=$1 AND idempotency_key=$2', [actor.id, idemKey], c);
      if (ex.rowCount) {
        const h = ex.rows[0];
        if (stayKey({ roomTypeId: h.room_type_id, ratePlanId: h.rate_plan_id, checkIn: h.check_in, checkOut: h.check_out, units: h.units, adults: h.adults, children: h.children }) !== stayKey(input))
          throw new AppError(422, 'idempotency_key_reuse', 'Idempotency-Key was already used with different parameters');
        return { hold: h, replayed: true };
      }
    }
    const active = await q("SELECT count(*)::int AS n FROM inventory_holds WHERE user_id=$1 AND status='active' AND expires_at > now()", [actor.id], c);
    if (active.rows[0].n >= 3) throw conflict('too_many_holds', 'You already have 3 active holds. Complete or release one first.');
    const nights = nightsBetween(input.checkIn, input.checkOut);
    const locked = await q('SELECT date FROM inventory WHERE room_type_id=$1 AND date >= $2 AND date < $3 ORDER BY date FOR UPDATE', [input.roomTypeId, input.checkIn, input.checkOut], c);
    if (locked.rowCount !== nights.length) throw conflict('not_available', 'Selected dates are not available for this room');
    const upd = await q('UPDATE inventory SET held_units = held_units + $4 WHERE room_type_id=$1 AND date >= $2 AND date < $3 AND total_units - held_units - booked_units >= $4',
      [input.roomTypeId, input.checkIn, input.checkOut, input.units], c);
    if (upd.rowCount !== nights.length) throw conflict('sold_out', 'Not enough rooms left for all selected nights');
    const ins = await q(`INSERT INTO inventory_holds(user_id,property_id,room_type_id,rate_plan_id,check_in,check_out,units,adults,children,expires_at,quote,total_amount,currency,idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(secs => $10), $11,$12,$13,$14) RETURNING *`,
      [actor.id, propertyId, input.roomTypeId, input.ratePlanId, input.checkIn, input.checkOut, input.units, input.adults, input.children, config.holdTtlSeconds, JSON.stringify(quote), quote.total, quote.currency, idemKey ?? null], c);
    await audit(c, actor as Actor, 'hold.created', 'hold', ins.rows[0].id, { units: input.units, nights: nights.length });
    return { hold: ins.rows[0], replayed: false };
  });
  try {
    return await run();
  } catch (e) {
    if (e instanceof AppError && e.code === 'sold_out') { // stale holds may be blocking inventory if the worker is behind
      const freed = await expireHolds();
      if (freed > 0) return run();
    }
    throw e;
  }
}

export async function releaseHoldByUser(actor: Actor, holdId: string) {
  await tx(async (c) => {
    const h = (await q('SELECT * FROM inventory_holds WHERE id=$1 FOR UPDATE', [holdId], c)).rows[0];
    if (!h || h.user_id !== actor.id) throw notFound('Hold not found');
    const res = (await q('SELECT * FROM reservations WHERE hold_id=$1 FOR UPDATE', [holdId], c)).rows[0];
    if (res && ['confirmed'].includes(res.status)) throw conflict('invalid_state', 'Booking already confirmed; cancel it instead');
    if (res && (await q("SELECT 1 FROM payments WHERE reservation_id=$1 AND status='pending'", [res.id], c)).rowCount) throw conflict('payment_in_progress', 'A payment is in progress');
    await releaseHold(c, h, 'released');
    if (res && ['payment_pending', 'payment_failed'].includes(res.status)) await transition(c, res, 'hold_expired', actor, 'released_by_user');
  });
}

/** Releases inventory of expired holds. Idempotent; safe to run from many workers (SKIP LOCKED). */
export async function expireHolds(limit = 100): Promise<number> {
  return tx(async (c) => {
    const rows = (await q(`SELECT h.* FROM inventory_holds h WHERE h.status='active' AND h.expires_at < now()
      AND NOT EXISTS (SELECT 1 FROM reservations r JOIN payments p ON p.reservation_id=r.id WHERE r.hold_id=h.id AND p.status='pending' AND p.created_at > now() - interval '5 minutes')
      ORDER BY h.expires_at LIMIT $1 FOR UPDATE OF h SKIP LOCKED`, [limit], c)).rows;
    for (const h of rows) {
      await releaseHold(c, h, 'expired');
      const res = (await q('SELECT * FROM reservations WHERE hold_id=$1 FOR UPDATE', [h.id], c)).rows[0];
      if (res && ['payment_pending', 'payment_failed'].includes(res.status)) {
        await transition(c, res, 'hold_expired', SYSTEM, 'hold_expired');
        await notify(c, res.user_id, 'hold_expired', 'Your reservation hold expired', `Hold for booking ${res.reference} expired before payment completed. No charge was made.`, `hold-expired:${h.id}`);
      }
    }
    if (rows.length) log.info('holds expired', { count: rows.length });
    return rows.length;
  });
}

let lastSweep = 0;
/** Read paths call this: if any expired-but-unreleased hold exists (worker down/behind) release it first, so availability is never stale. Throttled. */
export async function sweepIfStale(minIntervalMs = 2000) {
  if (Date.now() - lastSweep < minIntervalMs) return 0;
  lastSweep = Date.now();
  const r = await q("SELECT 1 FROM inventory_holds WHERE status='active' AND expires_at < now() LIMIT 1");
  return r.rowCount ? expireHolds() : 0;
}
export const _resetSweepThrottle = () => { lastSweep = 0; };

// ---------------------------------------------------------------- reservations
const guestSchema = z.object({ fullName: z.string().trim().min(2).max(120), email: z.string().trim().email().max(200).optional() });
export const reservationInput = z.object({ holdId: z.string().uuid(), guests: z.array(guestSchema).min(1).max(10) });

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I; 32^8 = ~1.1e12 combinations
const refCode = () => 'TS-' + Array.from({ length: 8 }, () => REF_ALPHABET[crypto.randomInt(REF_ALPHABET.length)]).join('');

export async function createReservation(actor: Actor, input: z.infer<typeof reservationInput>) {
  return tx(async (c) => {
    const h = (await q('SELECT *, (expires_at > now()) AS live FROM inventory_holds WHERE id=$1 FOR UPDATE', [input.holdId], c)).rows[0];
    if (!h || h.user_id !== actor.id) throw notFound('Hold not found'); // same answer for "not yours" (no enumeration)
    const ex = await q('SELECT * FROM reservations WHERE hold_id=$1', [h.id], c);
    if (ex.rowCount) return ex.rows[0];
    if (h.status !== 'active' || !h.live) throw conflict('hold_expired', 'This hold has expired. Please search again.');
    if (input.guests.length > h.adults + h.children) throw badRequest('More guests than the booking allows');
    const pol = (await q(`SELECT cp.*, p.timezone, rp.refundable FROM properties p JOIN rate_plans rp ON rp.id=$2 LEFT JOIN cancellation_policies cp ON cp.property_id=p.id WHERE p.id=$1`, [h.property_id, h.rate_plan_id], c)).rows[0];
    const snapshot = { name: pol.name ?? 'Standard', free_until_days: pol.free_until_days ?? 2, late_fee_percent: pol.late_fee_percent ?? '100', noshow_fee_percent: pol.noshow_fee_percent ?? '100', refundable: pol.refundable, timezone: pol.timezone };
    let res: any;
    for (let i = 0; i < 5 && !res; i++) {
      try {
        res = (await q(`INSERT INTO reservations(reference,user_id,property_id,room_type_id,rate_plan_id,hold_id,check_in,check_out,units,adults,children,status,total_amount,tax_amount,currency,quote,policy_snapshot)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'payment_pending',$12,$13,$14,$15,$16) RETURNING *`,
          [refCode(), actor.id, h.property_id, h.room_type_id, h.rate_plan_id, h.id, h.check_in, h.check_out, h.units, h.adults, h.children, h.total_amount, h.quote.tax, h.currency, JSON.stringify(h.quote), JSON.stringify(snapshot)], c)).rows[0];
      } catch (e: any) { if (e.code !== '23505' || !/reference/.test(e.constraint ?? '')) throw e; }
    }
    if (!res) throw new Error('could not allocate booking reference');
    for (const [i, g] of input.guests.entries()) await q('INSERT INTO reservation_guests(reservation_id,full_name,email,is_primary) VALUES ($1,$2,$3,$4)', [res.id, g.fullName, g.email ?? null, i === 0], c);
    await q('INSERT INTO reservation_status_history(reservation_id,from_status,to_status,actor_id,actor_role,reason) VALUES ($1,NULL,$2,$3,$4,$5)', [res.id, 'payment_pending', actor.id, actor.role, 'created'], c);
    await audit(c, actor, 'reservation.created', 'reservation', res.id, { reference: res.reference });
    return res;
  });
}

// ---------------------------------------------------------------- payments
export const paymentInput = z.object({ paymentToken: z.string().min(3).max(64) });

export async function startPayment(actor: Actor, reservationId: string, token: string, idemKey: string, _requestId?: string) {
  if (!isValidToken(token)) throw badRequest('Unknown sandbox payment token. Card numbers are never accepted.');
  const ph1 = await tx(async (c) => {
    const pre = (await q('SELECT hold_id, user_id FROM reservations WHERE id=$1', [reservationId], c)).rows[0];
    if (!pre || pre.user_id !== actor.id) throw notFound('Reservation not found');
    const hold = (await q('SELECT *, (expires_at > now()) AS live FROM inventory_holds WHERE id=$1 FOR UPDATE', [pre.hold_id], c)).rows[0];
    const res = (await q('SELECT * FROM reservations WHERE id=$1 FOR UPDATE', [reservationId], c)).rows[0];
    const ex = await q('SELECT * FROM payments WHERE reservation_id=$1 AND idempotency_key=$2', [reservationId, idemKey], c);
    if (ex.rowCount) return { payment: ex.rows[0], replay: true, res };
    if (!['payment_pending', 'payment_failed'].includes(res.status)) throw conflict('invalid_state', `Reservation is ${res.status}; payment not allowed`);
    if (hold.status !== 'active' || !hold.live) throw conflict('hold_expired', 'The inventory hold has expired. Please search again.');
    if ((await q("SELECT 1 FROM payments WHERE reservation_id=$1 AND status='pending'", [reservationId], c)).rowCount) throw conflict('payment_in_progress', 'A payment is already in progress for this booking');
    // Amount always comes from the server-side reservation, never from the client.
    const p = (await q(`INSERT INTO payments(reservation_id,provider,status,amount,currency,idempotency_key) VALUES ($1,$2,'pending',$3,$4,$5) RETURNING *`, [reservationId, paymentProvider.name, res.total_amount, res.currency, idemKey], c)).rows[0];
    if (res.status === 'payment_failed') await transition(c, res, 'payment_pending', actor, 'payment_retry');
    return { payment: p, replay: false, res };
  });
  if (ph1.replay) return { payment: ph1.payment, outcome: ph1.payment.status };

  const p = ph1.payment;
  try {
    const r = await paymentProvider.charge({ idempotencyKey: p.id, amount: p.amount, currency: p.currency.trim(), token });
    await q('UPDATE payments SET provider_ref=$2 WHERE id=$1', [p.id, r.providerRef]);
    if (r.status === 'pending') {
      await enqueue(pool, 'reconcile_payment', { paymentId: p.id }, { dedupeKey: `reconcile:${p.id}`, delaySec: 60 }); // safety net if the webhook never arrives
      return { payment: { ...p, provider_ref: r.providerRef }, outcome: 'pending' };
    }
    await tx((c) => applyPaymentOutcome(c, p.id, r.status as 'succeeded' | 'failed', { providerRef: r.providerRef, reason: r.failureReason, source: 'sync' }));
  } catch (e) {
    if (e instanceof ProviderTimeout) {
      // Ambiguous: the provider may have charged. NEVER retry the charge blindly; reconcile by idempotency key.
      if (e.providerRef) await q('UPDATE payments SET provider_ref=$2 WHERE id=$1', [p.id, e.providerRef]);
      await enqueue(pool, 'reconcile_payment', { paymentId: p.id }, { dedupeKey: `reconcile:${p.id}`, delaySec: 5 });
      log.warn('payment timeout; reconcile queued', { paymentId: p.id });
      return { payment: (await q('SELECT * FROM payments WHERE id=$1', [p.id])).rows[0], outcome: 'pending' };
    }
    if (e instanceof ProviderOutage) {
      await tx((c) => applyPaymentOutcome(c, p.id, 'failed', { reason: 'provider_unavailable', source: 'sync' }));
      throw unavailable('Payment provider is unavailable. You have not been charged; please try again shortly.');
    }
    throw e;
  }
  return { payment: (await q('SELECT * FROM payments WHERE id=$1', [p.id])).rows[0], outcome: 'done' };
}

/**
 * The ONE place a payment result changes booking state. Used by sync charge response, signed webhooks and reconciliation,
 * so duplicates / reorderings / late results all converge on the same idempotent logic.
 */
export async function applyPaymentOutcome(c: PoolClient, paymentId: string, outcome: 'succeeded' | 'failed', ctx: { providerRef?: string; reason?: string; source: string; amount?: string; currency?: string }) {
  const pre = (await q('SELECT r.id AS rid, r.hold_id FROM payments p JOIN reservations r ON r.id=p.reservation_id WHERE p.id=$1', [paymentId], c)).rows[0];
  const hold = (await q('SELECT *, (expires_at > now()) AS live FROM inventory_holds WHERE id=$1 FOR UPDATE', [pre.hold_id], c)).rows[0]; // lock order: hold -> reservation -> payment
  const res = (await q('SELECT * FROM reservations WHERE id=$1 FOR UPDATE', [pre.rid], c)).rows[0];
  const pay = (await q('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId], c)).rows[0];
  if (pay.status !== 'pending') {
    if (pay.status !== outcome) log.warn('conflicting payment outcome ignored', { paymentId, have: pay.status, got: outcome, source: ctx.source });
    return { applied: false, status: pay.status };
  }
  const ref = ctx.providerRef ?? pay.provider_ref;

  if (outcome === 'failed') {
    await q("UPDATE payments SET status='failed', failure_reason=$2, provider_ref=COALESCE($3,provider_ref), updated_at=now() WHERE id=$1", [paymentId, ctx.reason ?? 'failed', ref], c);
    if (res.status === 'payment_pending') await transition(c, res, 'payment_failed', SYSTEM, ctx.reason ?? 'payment_failed');
    const fails = (await q("SELECT count(*)::int n FROM payments WHERE reservation_id=$1 AND status='failed'", [res.id], c)).rows[0].n;
    if (fails >= 3 && await releaseHold(c, hold, 'released') && res.status === 'payment_failed') await transition(c, res, 'hold_expired', SYSTEM, 'too_many_failed_payments');
    await notify(c, res.user_id, 'payment_failed', 'Payment failed', `Payment for booking ${res.reference} did not go through. Your booking is not confirmed.`, `pay-failed:${paymentId}`);
    await audit(c, null, 'payment.failed', 'payment', paymentId, { reason: ctx.reason, source: ctx.source });
    return { applied: true, status: 'failed' };
  }

  // Verify what the provider says it collected against what we asked for. Never confirm on a mismatch.
  if (ctx.amount !== undefined || ctx.currency !== undefined) {
    const eq = (await q('SELECT ($1::numeric = $2::numeric) AS eq', [ctx.amount ?? pay.amount, pay.amount], c)).rows[0].eq as boolean;
    if (!eq || (ctx.currency && ctx.currency.trim().toUpperCase() !== String(pay.currency).trim().toUpperCase())) {
      await q("UPDATE payments SET status='failed', failure_reason='amount_mismatch', provider_ref=COALESCE($2,provider_ref), updated_at=now() WHERE id=$1", [paymentId, ref], c);
      if (res.status === 'payment_pending') await transition(c, res, 'payment_failed', SYSTEM, 'amount_mismatch');
      const rfm = await q(`INSERT INTO refunds(reservation_id,payment_id,amount,status,reason) VALUES ($1,$2,$3,'pending','amount_mismatch') ON CONFLICT (payment_id) DO NOTHING RETURNING id`, [res.id, paymentId, ctx.amount ?? pay.amount], c);
      if (rfm.rowCount) await enqueue(c, 'refund', { refundId: rfm.rows[0].id }, { dedupeKey: `refund:${rfm.rows[0].id}` });
      await q("INSERT INTO provider_reconciliation(provider,entity_type,entity_id,internal_state,provider_state,mismatch,resolution) VALUES ('sandbox','payment',$1,$2,$3,true,'amount_mismatch_refund_queued')", [paymentId, `expected ${pay.amount}`, `collected ${ctx.amount} ${ctx.currency ?? ''}`.trim()], c);
      await notify(c, res.user_id, 'payment_failed', 'Payment amount did not match', `The amount collected for ${res.reference} did not match the booking total, so the booking was NOT confirmed and the amount will be refunded.`, `pay-mismatch:${paymentId}`);
      await audit(c, null, 'payment.amount_mismatch', 'payment', paymentId, { expected: pay.amount, got: ctx.amount, source: ctx.source });
      return { applied: true, status: 'failed' };
    }
  }
  await q("UPDATE payments SET status='succeeded', provider_ref=COALESCE($2,provider_ref), updated_at=now() WHERE id=$1", [paymentId, ref], c);
  if (res.status === 'payment_pending' && hold.status === 'active' && hold.live) {
    await moveInventory(c, hold, -1, +1); // held -> booked; sum unchanged so invariant I1 cannot break
    await q("UPDATE inventory_holds SET status='converted' WHERE id=$1", [hold.id], c);
    await transition(c, res, 'confirmed', SYSTEM, `payment_${ctx.source}`);
    await q(`INSERT INTO itinerary_items(user_id,reservation_id,kind,title,item_date,notes) SELECT $1,$2,'stay','Stay at '||p.name,$3,'Booking '||$4 FROM properties p WHERE p.id=$5 ON CONFLICT DO NOTHING`, [res.user_id, res.id, res.check_in, res.reference, res.property_id], c);
    await notify(c, res.user_id, 'booking_confirmed', `Booking ${res.reference} confirmed`, `Your stay ${res.check_in} to ${res.check_out} is confirmed. Total ${res.total_amount} ${res.currency.trim()}.`, `confirmed:${res.id}`);
    await audit(c, null, 'reservation.confirmed', 'reservation', res.id, { source: ctx.source });
    return { applied: true, status: 'succeeded', confirmed: true };
  }
  // Money arrived but we cannot honour the booking (hold expired / reservation no longer pending): refund in full, never confirm.
  await releaseHold(c, hold, 'expired');
  if (res.status === 'payment_pending' || res.status === 'payment_failed') await transition(c, res, 'hold_expired', SYSTEM, 'late_payment');
  const rf = await q(`INSERT INTO refunds(reservation_id,payment_id,amount,status,reason) VALUES ($1,$2,$3,'pending','late_payment_hold_expired') ON CONFLICT (payment_id) DO NOTHING RETURNING id`, [res.id, paymentId, pay.amount], c);
  if (rf.rowCount) await enqueue(c, 'refund', { refundId: rf.rows[0].id }, { dedupeKey: `refund:${rf.rows[0].id}` });
  await q("INSERT INTO provider_reconciliation(provider,entity_type,entity_id,internal_state,provider_state,mismatch,resolution) VALUES ('sandbox','payment',$1,$2,'succeeded',true,'auto_refund_queued')", [paymentId, res.status], c);
  await notify(c, res.user_id, 'late_payment_refund', 'Payment received after hold expired', `Your payment for ${res.reference} arrived after the hold expired. It will be refunded in full.`, `late:${paymentId}`);
  await audit(c, null, 'payment.late_success_refund', 'payment', paymentId, { source: ctx.source });
  return { applied: true, status: 'succeeded', confirmed: false };
}

const webhookSchema = z.object({ id: z.string().min(3).max(100), type: z.enum(['payment.succeeded', 'payment.failed', 'refund.succeeded']), data: z.object({ provider_ref: z.string().min(3).max(100), failure_reason: z.string().max(100).optional(), amount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(), currency: z.string().length(3).optional() }) });

export async function handlePaymentWebhook(rawBody: string, signature: string | undefined) {
  if (!verifyWebhook(rawBody, signature)) throw unauthorized('Invalid webhook signature');
  let evt: z.infer<typeof webhookSchema>;
  try { evt = webhookSchema.parse(JSON.parse(rawBody)); } catch { throw badRequest('Malformed webhook payload'); }
  return tx(async (c) => {
    const ins = await q(`INSERT INTO payment_events(provider,provider_event_id,provider_ref,type,payload,outcome) VALUES ('sandbox',$1,$2,$3,$4,'received') ON CONFLICT (provider,provider_event_id) DO NOTHING RETURNING id`, [evt.id, evt.data.provider_ref, evt.type, rawBody], c);
    if (!ins.rowCount) return { duplicate: true };
    const pay = (await q('SELECT id FROM payments WHERE provider_ref=$1', [evt.data.provider_ref], c)).rows[0];
    let outcome = 'ignored';
    if (!pay) outcome = 'unknown_payment';
    else if (evt.type === 'payment.succeeded' || evt.type === 'payment.failed') {
      const r = await applyPaymentOutcome(c, pay.id, evt.type === 'payment.succeeded' ? 'succeeded' : 'failed', { providerRef: evt.data.provider_ref, reason: evt.data.failure_reason, source: 'webhook', amount: evt.data.amount, currency: evt.data.currency });
      outcome = r.applied ? 'applied' : 'noop';
    }
    await q('UPDATE payment_events SET outcome=$2 WHERE id=$1', [ins.rows[0].id, outcome], c);
    return { duplicate: false, outcome };
  });
}

// ---------------------------------------------------------------- cancellation + refunds
export async function cancelReservation(actor: Actor, reservationId: string, reason: string | undefined, requestId?: string) {
  const r0 = (await q('SELECT * FROM reservations WHERE id=$1', [reservationId])).rows[0];
  if (!r0 || !(await canActOnReservation(actor, r0, 'cancel'))) throw notFound('Reservation not found');
  if (['confirmed'].includes(r0.status)) { /* proceed */ }
  else if (['cancelled', 'refund_pending', 'refunded', 'partially_refunded', 'refund_failed'].includes(r0.status)) return { reservation: r0, replayed: true };
  else throw conflict('invalid_state', `A ${r0.status} reservation cannot be cancelled. Release the hold instead.`);
  if (r0.check_out <= todayUtc()) throw conflict('stay_completed', 'Past stays cannot be cancelled');
  const fee = await cancellationQuote(r0, new Date(), requestId); // pricing outage => 503 and NO state change (fail closed)

  return tx(async (c) => {
    const res = (await q('SELECT * FROM reservations WHERE id=$1 FOR UPDATE', [reservationId], c)).rows[0];
    if (res.status !== 'confirmed') return { reservation: res, replayed: true };
    await transition(c, res, 'cancelled', actor, reason ?? 'cancelled', { cancelled_at: new Date(), cancellation_fee: fee.fee, refund_amount: fee.refund });
    await moveInventory(c, res, 0, -1);
    await q("DELETE FROM itinerary_items WHERE reservation_id=$1 AND kind='stay'", [res.id], c);
    if (Number(fee.refund) > 0) {
      const pay = (await q("SELECT id FROM payments WHERE reservation_id=$1 AND status='succeeded'", [res.id], c)).rows[0];
      if (!pay) throw new Error('confirmed reservation without succeeded payment'); // integrity violation, roll back
      const rf = (await q(`INSERT INTO refunds(reservation_id,payment_id,amount,status,reason) VALUES ($1,$2,$3,'pending',$4) ON CONFLICT (payment_id) DO UPDATE SET payment_id=excluded.payment_id RETURNING id`, [res.id, pay.id, fee.refund, reason ?? 'cancellation'], c)).rows[0];
      await transition(c, res, 'refund_pending', SYSTEM, 'refund_queued');
      await enqueue(c, 'refund', { refundId: rf.id }, { dedupeKey: `refund:${rf.id}` });
    }
    await notify(c, res.user_id, 'booking_cancelled', `Booking ${res.reference} cancelled`, `Cancellation fee: ${fee.fee} ${res.currency.trim()}. Refund: ${fee.refund} ${res.currency.trim()}.`, `cancelled:${res.id}`);
    await audit(c, actor, 'reservation.cancelled', 'reservation', res.id, { tier: fee.tier, fee: fee.fee, refund: fee.refund, reason });
    return { reservation: (await q('SELECT * FROM reservations WHERE id=$1', [res.id], c)).rows[0], fee, replayed: false };
  });
}

export async function canActOnReservation(actor: Actor, r: { user_id: string; property_id: string }, _action: 'read' | 'cancel') {
  if (actor.role === 'admin' || actor.role === 'support_agent') return true;
  if (actor.role === 'traveler') return r.user_id === actor.id;
  if (actor.role === 'property_manager') return (await q('SELECT 1 FROM property_managers WHERE user_id=$1 AND property_id=$2', [actor.id, r.property_id])).rowCount! > 0;
  return false;
}

registerHandler('refund', async ({ refundId }) => {
  const rf = (await q('SELECT rf.*, p.provider_ref AS pay_ref, p.amount AS pay_amount FROM refunds rf JOIN payments p ON p.id=rf.payment_id WHERE rf.id=$1', [refundId])).rows[0];
  if (!rf || rf.status === 'succeeded') return;
  const out = await paymentProvider.refund({ idempotencyKey: rf.id, paymentRef: rf.pay_ref, amount: rf.amount }); // throws on outage => job retry w/ backoff
  await tx(async (c) => {
    const cur = (await q('SELECT * FROM refunds WHERE id=$1 FOR UPDATE', [refundId], c)).rows[0];
    if (cur.status === 'succeeded') return;
    await q("UPDATE refunds SET status='succeeded', provider_ref=$2, updated_at=now() WHERE id=$1", [refundId, out.providerRef], c);
    if (cur.amount === rf.pay_amount) await q("UPDATE payments SET status='refunded', updated_at=now() WHERE id=$1", [cur.payment_id], c);
    const res = (await q('SELECT * FROM reservations WHERE id=$1 FOR UPDATE', [cur.reservation_id], c)).rows[0];
    if (['refund_pending', 'refund_failed'].includes(res.status)) {
      if (res.status === 'refund_failed') await transition(c, res, 'refund_pending', SYSTEM, 'refund_retry');
      await transition(c, res, Number(res.cancellation_fee) > 0 ? 'partially_refunded' : 'refunded', SYSTEM, 'refund_succeeded');
    }
    await notify(c, res.user_id, 'refund_succeeded', `Refund processed for ${res.reference}`, `Refunded ${cur.amount} ${res.currency.trim()}.`, `refund-ok:${refundId}`);
    await audit(c, null, 'refund.succeeded', 'refund', refundId, { amount: cur.amount });
  });
});

registerDeadHandler('refund', (payload) => markRefundDead(payload as { refundId: string }));
export async function markRefundDead(payload: { refundId: string }) {
  await tx(async (c) => {
    const rf = (await q('SELECT * FROM refunds WHERE id=$1 FOR UPDATE', [payload.refundId], c)).rows[0];
    if (!rf || rf.status !== 'pending') return;
    await q("UPDATE refunds SET status='failed', updated_at=now() WHERE id=$1", [rf.id], c);
    const res = (await q('SELECT * FROM reservations WHERE id=$1 FOR UPDATE', [rf.reservation_id], c)).rows[0];
    if (res.status === 'refund_pending') await transition(c, res, 'refund_failed', SYSTEM, 'refund_retries_exhausted');
    await audit(c, null, 'refund.dead', 'refund', rf.id, {});
  });
}

/** Controlled recovery: admin re-queues a failed refund. */
export async function retryRefund(actor: Actor, reservationId: string) {
  await tx(async (c) => {
    const rf = (await q("SELECT * FROM refunds WHERE reservation_id=$1 AND status IN ('failed','pending') ORDER BY created_at DESC LIMIT 1 FOR UPDATE", [reservationId], c)).rows[0];
    if (!rf) throw notFound('No retryable refund');
    await q("UPDATE refunds SET status='pending', updated_at=now() WHERE id=$1", [rf.id], c);
    await q('DELETE FROM jobs WHERE dedupe_key=$1', [`refund:${rf.id}`], c);
    await enqueue(c, 'refund', { refundId: rf.id }, { dedupeKey: `refund:${rf.id}` });
    await audit(c, actor, 'refund.retry', 'refund', rf.id, {});
  });
}

// ---------------------------------------------------------------- reconciliation
registerHandler('reconcile_payment', async ({ paymentId }) => {
  const p = (await q('SELECT * FROM payments WHERE id=$1', [paymentId])).rows[0];
  if (!p || p.status !== 'pending') return;
  const prov = await paymentProvider.getPaymentByKey(p.id);
  if (!prov) { await tx((c) => applyPaymentOutcome(c, p.id, 'failed', { reason: 'no_provider_record', source: 'reconcile' })); return; }
  if (prov.status === 'pending') throw new Error('provider still pending'); // job retry with backoff
  await tx((c) => applyPaymentOutcome(c, p.id, prov.status as 'succeeded' | 'failed', { providerRef: prov.provider_ref, reason: prov.status === 'failed' ? 'card_declined' : undefined, source: 'reconcile', amount: prov.amount }));
});

export async function reconcileProviders(actor: Actor) {
  const report = { paymentsChecked: 0, paymentMismatches: 0, inventoryChecked: 0, inventoryMismatches: 0 };
  const pays = (await q("SELECT * FROM payments WHERE status IN ('pending','succeeded') AND created_at < now() - interval '1 minute' ORDER BY created_at LIMIT 500")).rows;
  for (const p of pays) {
    report.paymentsChecked++;
    const prov = await paymentProvider.getPaymentByKey(p.id).catch(() => undefined);
    if (!prov) continue;
    if (prov.status !== p.status) {
      report.paymentMismatches++;
      await q("INSERT INTO provider_reconciliation(provider,entity_type,entity_id,internal_state,provider_state,mismatch,resolution) VALUES ('sandbox','payment',$1,$2,$3,true,$4)", [p.id, p.status, prov.status, p.status === 'pending' ? 'applied_provider_state' : 'needs_review']);
      if (p.status === 'pending' && prov.status !== 'pending') await tx((c) => applyPaymentOutcome(c, p.id, prov.status as 'succeeded' | 'failed', { providerRef: prov.provider_ref, source: 'reconcile' }));
    }
  }
  const rooms = (await q('SELECT id, total_units FROM room_types')).rows;
  for (const rt of rooms) {
    const pu = await inventoryProvider.getTotalUnits(rt.id);
    if (pu === null) continue;
    report.inventoryChecked++;
    if (pu !== rt.total_units) {
      report.inventoryMismatches++;
      await q("INSERT INTO provider_reconciliation(provider,entity_type,entity_id,internal_state,provider_state,mismatch,resolution) VALUES ('inventory-mock','room_type',$1,$2,$3,true,'needs_review')", [rt.id, String(rt.total_units), String(pu)]);
    }
  }
  await audit(pool, actor, 'reconciliation.run', 'system', null, report);
  return report;
}

export { sandboxControls };

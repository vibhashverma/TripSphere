/**
 * Assessment 15 — incident simulations. Each block: REPRODUCE -> INSPECT (data/logs written to evidence/) -> ROOT CAUSE -> FIX (shipped) -> REGRESSION assertion.
 * Evidence files are written by the tests themselves to evidence/assessment-15-incidents/ so they are genuine outputs, not hand-written.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { signAccess } from '../src/http/auth.js';
import { sandboxControls } from '../src/integrations/payment.js';
import { resetBreakers } from '../src/lib/http.js';
import { _resetSweepThrottle } from '../src/modules/booking.js';
import { api, assertInventoryConsistent, auth, book, clearTokens, day, drain, freshDb, holdFor, makeRoom, pay, q, reserve, signWebhook, tokenFor } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const EV = path.join(root, 'evidence', 'assessment-15-incidents');
fs.mkdirSync(EV, { recursive: true });
const writeEv = (name: string, data: unknown) => fs.writeFileSync(path.join(EV, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let T: string;
const realPricing = config.pricingUrl, realSearch = config.searchUrl;
beforeAll(async () => { await freshDb(); clearTokens(); T = await tokenFor('traveler'); });
beforeEach(() => { sandboxControls.outage = false; sandboxControls.refundOutage = false; config.pricingUrl = realPricing; config.searchUrl = realSearch; resetBreakers(); });

async function travelers(n: number) {
  const h = await bcrypt.hash('x', 4); const out: string[] = [];
  for (let i = 0; i < n; i++) { const u = (await q("INSERT INTO users(email,password_hash,full_name,role) VALUES ($1,$2,'Inc User','traveler') RETURNING id", [`inc${Date.now()}${i}${Math.random().toString(36).slice(2, 6)}@t.test`, h])).rows[0]; out.push(signAccess({ id: u.id, role: 'traveler' })); }
  return out;
}

describe('INC-1 double booking (two users, same last room, overlapping dates)', () => {
  it('REPRODUCE the failure class with the naive check-then-write algorithm, then show the shipped engine prevents it', async () => {
    // --- pre-fix model: read free capacity, think, then write. No row lock, no CHECK constraint (scratch table).
    await q('DROP TABLE IF EXISTS incident_inventory');
    await q('CREATE TABLE incident_inventory (date date PRIMARY KEY, total int NOT NULL, held int NOT NULL DEFAULT 0)');
    await q('INSERT INTO incident_inventory(date,total) VALUES ($1,1)', [day(10)]);
    // Barrier makes the race deterministic: every request reads before any request writes (no timing dependence).
    let arrived = 0; let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const naive = async () => {
      const r = await q('SELECT total - held AS free FROM incident_inventory WHERE date=$1', [day(10)]);
      if (++arrived === 12) release();
      await gate; // payment-provider / pricing call between check and write
      if (r.rows[0].free < 1) return false;
      await q('UPDATE incident_inventory SET held = held + 1 WHERE date=$1', [day(10)]);
      return true;
    };
    const naiveResults = await Promise.all(Array.from({ length: 12 }, naive));
    const naiveFinal = (await q('SELECT total, held FROM incident_inventory')).rows[0];
    expect(naiveResults.filter(Boolean).length).toBeGreaterThan(1);   // OVERSOLD: the bug reproduced
    expect(naiveFinal.held).toBeGreaterThan(naiveFinal.total);
    await q('DROP TABLE incident_inventory');

    // --- post-fix: the shipped engine under the same pressure
    const room = await makeRoom('casa-do-tejo', 1);
    const users = await travelers(12);
    const results = await Promise.all(users.map((u) => holdFor(u, room, 10, 11)));
    const inv = (await q('SELECT total_units, held_units, booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(10)])).rows[0];
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(inv).toMatchObject({ total_units: 1, held_units: 1 });
    await assertInventoryConsistent();

    writeEv('INC-1-double-booking-data.json', {
      incident: 'INC-1 double booking',
      scenario: '12 concurrent requests for the last unit of one night',
      pre_fix_naive_algorithm: { successful_holds: naiveResults.filter(Boolean).length, final_row: naiveFinal, verdict: 'OVERSOLD (held > total)' },
      post_fix_shipped_engine: { http_statuses: results.map((r) => r.status).sort(), error_codes: [...new Set(results.filter((r) => r.status !== 201).map((r) => r.body.error.code))], final_row: inv, verdict: 'exactly one winner; invariant held_units+booked_units <= total_units' },
    });
  });

  it('REGRESSION: the DB itself refuses an overbooking write even if application code regresses', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    await expect(q('UPDATE inventory SET booked_units = 2 WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(12)])).rejects.toMatchObject({ code: '23514', constraint: 'inventory_no_overbooking' });
  });
});

describe('INC-2 stale inventory (worker down: expired holds keep rooms "sold out")', () => {
  it('REPRODUCE: expired hold + no sweeper => counters stale; FIX: read paths release expired holds', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 14, 16);
    expect(h.status).toBe(201);
    await q("UPDATE inventory_holds SET expires_at = now() - interval '2 minutes' WHERE id=$1", [h.body.data.id]); // 2 min past expiry, worker is "down"
    const stale = (await q('SELECT held_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(14)])).rows[0];
    expect(stale.held_units).toBe(1); // inspect: stale counter proves the sweeper did not run (this was the pre-fix customer-visible state: "sold out")

    _resetSweepThrottle();
    const d = await api().get('/api/v1/properties/casa-do-tejo').query({ checkIn: day(14), checkOut: day(16) });
    const rt = d.body.data.rooms.find((r: any) => r.id === room.roomTypeId);
    expect(rt).toMatchObject({ available: 1, bookable: true }); // FIX: details endpoint released the stale hold before answering
    const after = (await q('SELECT held_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(14)])).rows[0];
    expect(after.held_units).toBe(0);
    await assertInventoryConsistent();
    writeEv('INC-2-stale-inventory-data.json', { incident: 'INC-2 stale inventory', before_read_counters: stale, detail_endpoint_after_fix: { available: rt.available, bookable: rt.bookable }, counters_after: after, root_cause: 'Hold expiry depended solely on the background sweeper; with the worker down, expired holds kept inventory blocked and search/detail showed "sold out".', fix: 'sweepIfStale() on search and detail (throttled, indexed partial scan) + opportunistic expiry inside createHold.' });
  });

  it('REGRESSION: search also sees the freed room', async () => {
    const room = await makeRoom('desert-rose-camp', 1, '50.00');
    const h = await holdFor(T, room, 18, 19);
    await q("UPDATE inventory_holds SET expires_at = now() - interval '1 minute' WHERE id=$1", [h.body.data.id]);
    _resetSweepThrottle();
    const s = await api().get('/api/v1/properties').query({ destination: 'jaipur', checkIn: day(18), checkOut: day(19) });
    expect(s.body.data[0].rooms.some((r: any) => r.roomTypeId === room.roomTypeId)).toBe(true);
  });
});

describe('INC-3 payment mismatch', () => {
  it('REPRODUCE (a): provider collected the wrong amount => booking NOT confirmed, refund queued, mismatch recorded', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 20, 22);
    const r = await reserve(T, h.body.data.id);
    const p = await pay(T, r.body.data.id, 'tok_delayed');
    const ref = (await q('SELECT provider_ref FROM payments WHERE id=$1', [p.body.data.paymentId])).rows[0].provider_ref;
    await q("UPDATE sandbox_provider_payments SET status='succeeded' WHERE provider_ref=$1", [ref]); // provider really collected money
    const body = JSON.stringify({ id: 'evt_mismatch_1', type: 'payment.succeeded', data: { provider_ref: ref, amount: '1.00', currency: 'EUR' } });
    const w = await api().post('/api/v1/webhooks/payment').set('Content-Type', 'application/json').set('x-sandbox-signature', signWebhook(body)).send(body);
    expect(w.status).toBe(200);
    const res = (await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T))).body.data;
    expect(res.status).toBe('payment_failed');           // never confirmed on a mismatch
    expect(res.payments[0].failureReason).toBe('amount_mismatch');
    await drain();
    const refund = (await q('SELECT amount, status, reason FROM refunds WHERE reservation_id=$1', [r.body.data.id])).rows[0];
    expect(refund).toMatchObject({ amount: '1.00', status: 'succeeded', reason: 'amount_mismatch' });
    const rec = (await q("SELECT internal_state, provider_state, resolution FROM provider_reconciliation WHERE resolution='amount_mismatch_refund_queued' ORDER BY id DESC LIMIT 1")).rows[0];
    expect(rec).toBeTruthy();
    // the traveler can still pay correctly on the same hold afterwards
    const retry = await pay(T, r.body.data.id, 'tok_success');
    expect(retry.body.data.reservation.status).toBe('confirmed');
    await assertInventoryConsistent();
    writeEv('INC-3-payment-mismatch-data.json', { incident: 'INC-3 payment mismatch (a): wrong amount', reservation_after_webhook: { status: res.status, payment: res.payments[0] }, refund, reconciliation_row: rec, after_correct_retry: retry.body.data.reservation.status });
  });

  it('REPRODUCE (b): provider settled but the webhook was lost => reconciliation applies provider truth (no orphan charge)', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 24, 26);
    const r = await reserve(T, h.body.data.id);
    const p = await pay(T, r.body.data.id, 'tok_delayed');
    const ref = (await q('SELECT provider_ref FROM payments WHERE id=$1', [p.body.data.paymentId])).rows[0].provider_ref;
    await q("UPDATE sandbox_provider_payments SET status='succeeded' WHERE provider_ref=$1", [ref]);
    const before = (await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T))).body.data.status; // customer charged, we still say pending
    await q("UPDATE jobs SET run_at=now() WHERE type='reconcile_payment'");
    await drain();
    const after = (await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T))).body.data.status;
    expect([before, after]).toEqual(['payment_pending', 'confirmed']);
    writeEv('INC-3b-lost-webhook-data.json', { incident: 'INC-3 payment mismatch (b): lost webhook', status_while_provider_settled_but_callback_lost: before, status_after_reconcile_job: after });
  });

  it('REGRESSION: matching amount still confirms; malformed amount is rejected', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 28, 30);
    const r = await reserve(T, h.body.data.id);
    const p = await pay(T, r.body.data.id, 'tok_delayed');
    const row = (await q('SELECT provider_ref, amount, currency FROM payments WHERE id=$1', [p.body.data.paymentId])).rows[0];
    const bad = JSON.stringify({ id: 'evt_bad_amount', type: 'payment.succeeded', data: { provider_ref: row.provider_ref, amount: '12,5' } });
    expect((await api().post('/api/v1/webhooks/payment').set('Content-Type', 'application/json').set('x-sandbox-signature', signWebhook(bad)).send(bad)).status).toBe(400);
    const good = JSON.stringify({ id: 'evt_good_amount', type: 'payment.succeeded', data: { provider_ref: row.provider_ref, amount: row.amount, currency: row.currency.trim() } });
    expect((await api().post('/api/v1/webhooks/payment').set('Content-Type', 'application/json').set('x-sandbox-signature', signWebhook(good)).send(good)).body.data.outcome).toBe('applied');
    expect((await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T))).body.data.status).toBe('confirmed');
  });
});

describe('INC-4 cancellation failure', () => {
  it('REPRODUCE: refund provider down during cancel => cancel still succeeds, room released, refund retried then dead-lettered, recovered by admin', async () => {
    const adm = await tokenFor('admin');
    const room = await makeRoom('casa-do-tejo', 1);
    const { reservationId } = await book(T, room, 32, 34);
    sandboxControls.refundOutage = true;
    const c = await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({});
    expect(c.status).toBe(200);
    for (let i = 0; i < 5; i++) { await q("UPDATE jobs SET run_at=now() WHERE type='refund' AND status IN ('failed','queued')"); await drain(); }
    const jobs = (await q("SELECT id,type,status,attempts,last_error FROM jobs WHERE type='refund' ORDER BY id DESC LIMIT 1")).rows[0];
    const stuck = (await api().get(`/api/v1/reservations/${reservationId}`).set(auth(T))).body.data;
    expect(stuck.status).toBe('refund_failed');
    expect((await q('SELECT booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(32)])).rows[0].booked_units).toBe(0);
    sandboxControls.refundOutage = false;
    await api().post(`/api/v1/admin/reservations/${reservationId}/retry-refund`).set(auth(adm));
    await drain();
    const fixed = (await api().get(`/api/v1/reservations/${reservationId}`).set(auth(T))).body.data;
    expect(fixed.status).toBe('refunded');
    writeEv('INC-4-cancellation-failure-data.json', { incident: 'INC-4 cancellation failure (refund provider outage)', job_after_retries: jobs, reservation_during_outage: { status: stuck.status, history: stuck.history.map((h: any) => h.to) }, reservation_after_admin_recovery: { status: fixed.status, refund: fixed.refund }, audit_trail: (await q("SELECT action, actor_role FROM audit_logs WHERE action LIKE 'refund.%' ORDER BY id DESC LIMIT 5")).rows });
    await assertInventoryConsistent();
  });
  it('REGRESSION: pricing outage during cancel fails closed (no partial state)', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const { reservationId } = await book(T, room, 36, 38);
    config.pricingUrl = 'http://127.0.0.1:9';
    expect((await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({})).status).toBe(503);
    expect((await api().get(`/api/v1/reservations/${reservationId}`).set(auth(T))).body.data.status).toBe('confirmed');
  });
});

describe('INC-5 provider outage (payment, pricing, search)', () => {
  it('REPRODUCE: payment provider down => safe 503, nothing confirmed or charged, recovery without manual repair', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 40, 42);
    const r = await reserve(T, h.body.data.id);
    sandboxControls.outage = true;
    const down = await pay(T, r.body.data.id);
    expect(down.status).toBe(503);
    const during = (await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T))).body.data;
    expect(during.status).toBe('payment_failed');
    expect((await q('SELECT count(*)::int n FROM sandbox_provider_payments WHERE idempotency_key = ANY($1)', [during.payments.map((p: any) => p.id)])).rows[0].n).toBe(0); // provider never charged
    sandboxControls.outage = false;
    expect((await pay(T, r.body.data.id)).body.data.reservation.status).toBe('confirmed');
    writeEv('INC-5-provider-outage-data.json', { incident: 'INC-5 provider outage', during_outage: { http: down.status, message: down.body.error.message, reservation: during.status, payment: during.payments[0] }, after_recovery: 'confirmed', charges_at_provider_during_outage: 0 });
  });
  it('REPRODUCE: pricing outage => holds refused (never sell without a price) and the breaker fails fast; search outage => degraded results', async () => {
    const room = await makeRoom('casa-do-tejo', 2);
    config.pricingUrl = 'http://127.0.0.1:9';
    const t0 = Date.now();
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await holdFor(T, room, 44, 46)).status);
    expect(statuses.every((s) => s === 503)).toBe(true);
    const fastFail = Date.now();
    await holdFor(T, room, 44, 46); // breaker open => immediate
    expect(Date.now() - fastFail).toBeLessThan(300);
    config.pricingUrl = realPricing; resetBreakers();
    config.searchUrl = 'http://127.0.0.1:9';
    const s = await api().get('/api/v1/properties').query({ destination: 'lisbon', checkIn: day(44), checkOut: day(46) });
    expect(s.body.meta.degraded).toBe(true);
    writeEv('INC-5b-dependency-outage-data.json', { pricing_outage_statuses: statuses, breaker_fast_fail_ms: Date.now() - fastFail, elapsed_total_ms: Date.now() - t0, search_outage: { status: s.status, degraded: s.body.meta.degraded, results: s.body.data.length } });
  });
});

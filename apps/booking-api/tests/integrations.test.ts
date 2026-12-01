/** Assessment 08/15: provider failures, retries, reconciliation, graceful degradation, manager/admin flows. */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { emailControls } from '../src/integrations/misc.js';
import { paymentProvider, sandboxControls, signWebhook, verifyWebhook } from '../src/integrations/payment.js';
import { resetBreakers } from '../src/lib/http.js';
import { reconcileProviders } from '../src/modules/booking.js';
import { api, assertInventoryConsistent, auth, book, clearTokens, day, drain, freshDb, holdFor, makeRoom, pay, q, reserve, tokenFor } from './helpers.js';

let T: string, ADM: string, MGR: string, SUP: string;
const realPricing = config.pricingUrl, realSearch = config.searchUrl;
beforeAll(async () => { await freshDb(); clearTokens(); [T, ADM, MGR, SUP] = await Promise.all([tokenFor('traveler'), tokenFor('admin'), tokenFor('manager'), tokenFor('support')]); });
beforeEach(() => { sandboxControls.outage = false; sandboxControls.refundOutage = false; emailControls.fail = false; config.pricingUrl = realPricing; config.searchUrl = realSearch; resetBreakers(); });

describe('webhook signature primitive', () => {
  it('verifies valid, rejects tampered/stale/garbage', () => {
    const b = '{"a":1}';
    expect(verifyWebhook(b, signWebhook(b))).toBe(true);
    expect(verifyWebhook(b + ' ', signWebhook(b))).toBe(false);
    expect(verifyWebhook(b, signWebhook(b, 'other'))).toBe(false);
    expect(verifyWebhook(b, signWebhook(b, config.webhookSecret, 1000))).toBe(false);
    expect(verifyWebhook(b, 'garbage')).toBe(false);
    expect(verifyWebhook(b, undefined)).toBe(false);
    expect(verifyWebhook(b, 't=abc,v1=zz')).toBe(false);
  });
});

describe('payment provider failure modes', () => {
  it('ambiguous timeout: no blind retry, reconcile job resolves the real outcome, exactly one provider charge', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 10, 12);
    const r = await reserve(T, h.body.data.id);
    const p = await pay(T, r.body.data.id, 'tok_timeout');
    expect(p.status).toBe(202);
    expect(p.body.data.reservation.status).toBe('payment_pending'); // NOT confirmed on an unknown outcome
    await q("UPDATE jobs SET run_at=now() WHERE type='reconcile_payment'");
    await drain();
    expect((await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T))).body.data.status).toBe('confirmed');
    expect((await q('SELECT count(*)::int n FROM sandbox_provider_payments WHERE idempotency_key=$1', [p.body.data.paymentId])).rows[0].n).toBe(1);
    await assertInventoryConsistent();
  });

  it('provider outage: 503, payment recorded as failed, nothing confirmed, retry works after recovery', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 13, 15);
    const r = await reserve(T, h.body.data.id);
    sandboxControls.outage = true;
    const down = await pay(T, r.body.data.id);
    expect(down.status).toBe(503);
    expect(down.body.error.message).toMatch(/not been charged/);
    expect((await q('SELECT status, failure_reason FROM payments WHERE reservation_id=$1', [r.body.data.id])).rows[0]).toEqual({ status: 'failed', failure_reason: 'provider_unavailable' });
    sandboxControls.outage = false;
    expect((await pay(T, r.body.data.id)).body.data.reservation.status).toBe('confirmed');
    await assertInventoryConsistent();
  });

  it('reconciliation applies provider truth when the webhook never arrived', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 16, 18);
    const r = await reserve(T, h.body.data.id);
    const p = await pay(T, r.body.data.id, 'tok_delayed');
    const ref = (await q('SELECT provider_ref FROM payments WHERE id=$1', [p.body.data.paymentId])).rows[0].provider_ref;
    await paymentProvider.settle(ref, 'succeeded'); // provider settled, callback lost
    await q("UPDATE payments SET created_at = now() - interval '5 minutes' WHERE id=$1", [p.body.data.paymentId]);
    const rep = await reconcileProviders({ id: S_ID(), role: 'admin' } as any);
    expect(rep.paymentMismatches).toBeGreaterThanOrEqual(1);
    expect((await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T))).body.data.status).toBe('confirmed');
    await assertInventoryConsistent();
  });

  it('inventory provider drift is detected and recorded (not silently overwritten)', async () => {
    const room = await makeRoom('casa-do-tejo', 4);
    const { inventoryProvider } = await import('../src/integrations/misc.js');
    await inventoryProvider.setTotalUnits(room.roomTypeId, 7); // provider says 7, we say 4
    const res = await api().post('/api/v1/admin/reconcile').set(auth(ADM));
    expect(res.body.data.inventoryMismatches).toBeGreaterThanOrEqual(1);
    expect((await q("SELECT 1 FROM provider_reconciliation WHERE entity_type='room_type' AND entity_id=$1 AND mismatch", [room.roomTypeId])).rowCount).toBe(1);
    expect((await q('SELECT total_units FROM room_types WHERE id=$1', [room.roomTypeId])).rows[0].total_units).toBe(4);
  });
});

describe('cancellation & refund failure handling (incident: cancellation failure)', () => {
  it('refund provider outage: booking is cancelled and inventory released immediately, refund retries, then dead-letters to refund_failed; admin recovery succeeds', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const { reservationId } = await book(T, room, 20, 22);
    sandboxControls.refundOutage = true;
    const c = await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({});
    expect(c.body.data.reservation.status).toBe('refund_pending');
    expect((await q('SELECT booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(20)])).rows[0].booked_units).toBe(0); // room is sellable again
    for (let i = 0; i < 5; i++) { await q("UPDATE jobs SET run_at=now() WHERE type='refund' AND status IN ('failed','queued')"); await drain(); }
    expect((await q("SELECT status, attempts FROM jobs WHERE type='refund'")).rows[0]).toMatchObject({ status: 'dead', attempts: 5 });
    const st = await api().get(`/api/v1/reservations/${reservationId}`).set(auth(T));
    expect(st.body.data.status).toBe('refund_failed');
    expect((await api().get('/api/v1/admin/jobs').set(auth(ADM))).body.data.jobs.some((j: any) => j.status === 'dead')).toBe(true);
    sandboxControls.refundOutage = false;
    expect((await api().post(`/api/v1/admin/reservations/${reservationId}/retry-refund`).set(auth(T))).status).toBe(403);
    expect((await api().post(`/api/v1/admin/reservations/${reservationId}/retry-refund`).set(auth(ADM))).status).toBe(200);
    await drain();
    expect((await api().get(`/api/v1/reservations/${reservationId}`).set(auth(T))).body.data.status).toBe('refunded');
    expect((await q('SELECT count(*)::int n FROM sandbox_provider_refunds')).rows[0].n).toBeGreaterThan(0);
    await assertInventoryConsistent();
  });

  it('refund job is idempotent: running it twice refunds once', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const { reservationId } = await book(T, room, 24, 26);
    await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({});
    const job = (await q("SELECT id, payload FROM jobs WHERE type='refund' ORDER BY id DESC LIMIT 1")).rows[0];
    await drain();
    await q("INSERT INTO jobs(type,payload) VALUES ('refund',$1)", [JSON.stringify(job.payload)]);
    await drain();
    const refunded = (await q('SELECT refunded_amount FROM sandbox_provider_payments ORDER BY created_at DESC LIMIT 1')).rows[0].refunded_amount;
    const total = (await api().get(`/api/v1/reservations/${reservationId}`).set(auth(T))).body.data.total;
    expect(refunded).toBe(total);
  });

  it('pricing outage during cancel fails closed: 503 and NO state or inventory change', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const { reservationId } = await book(T, room, 28, 30);
    config.pricingUrl = 'http://127.0.0.1:9';
    const c = await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({});
    expect(c.status).toBe(503);
    config.pricingUrl = realPricing; resetBreakers();
    expect((await api().get(`/api/v1/reservations/${reservationId}`).set(auth(T))).body.data.status).toBe('confirmed');
    expect((await q('SELECT booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(28)])).rows[0].booked_units).toBe(1);
    expect((await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({})).status).toBe(200); // retry after recovery
  });
});

describe('dependency outages & degradation', () => {
  it('pricing outage blocks new holds (never sells without a price) and the circuit breaker opens', async () => {
    const room = await makeRoom('casa-do-tejo', 2);
    config.pricingUrl = 'http://127.0.0.1:9';
    for (let i = 0; i < 6; i++) expect((await holdFor(T, room, 33, 35)).status).toBe(503);
    expect((await q('SELECT held_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(33)])).rows[0].held_units).toBe(0);
  });
  it('search outage serves degraded (unranked) but correct availability', async () => {
    config.searchUrl = 'http://127.0.0.1:9';
    const r = await api().get('/api/v1/properties').query({ destination: 'goa', checkIn: day(10), checkOut: day(12) });
    expect(r.status).toBe(200);
    expect(r.body.meta.degraded).toBe(true);
    expect(r.body.data.length).toBeGreaterThan(0);
  });
  it('email outage: notification delivery retries then succeeds; booking is unaffected', async () => {
    emailControls.fail = true;
    const room = await makeRoom('casa-do-tejo', 1);
    const { reservationId } = await book(T, room, 36, 38);
    await drain();
    expect((await api().get(`/api/v1/reservations/${reservationId}`).set(auth(T))).body.data.status).toBe('confirmed');
    expect((await q("SELECT status FROM notifications WHERE type='booking_confirmed' ORDER BY created_at DESC LIMIT 1")).rows[0].status).toBe('failed');
    emailControls.fail = false;
    await q("UPDATE jobs SET run_at=now() WHERE status='failed'");
    await drain();
    expect((await q("SELECT status FROM notifications WHERE type='booking_confirmed' ORDER BY created_at DESC LIMIT 1")).rows[0].status).toBe('sent');
  });
});

describe('manager & admin features', () => {
  it('manager creates property (geocoded by mock), room, inventory, rate plan, season; traveler can then find and quote it', async () => {
    const p = await api().post('/api/v1/manager/properties').set(auth(MGR)).send({ name: 'Harbour Lights Inn', destination: 'Lisbon', city: 'Lisbon', country: 'Portugal', currency: 'EUR', taxRate: 0.06, timezone: 'Europe/Lisbon', amenities: ['wifi'] });
    expect(p.status).toBe(201); expect(p.body.data.geocoded).toBe(true);
    const rm = await api().post(`/api/v1/manager/properties/${p.body.data.id}/rooms`).set(auth(MGR)).send({ name: 'Cozy Double', totalUnits: 3, maxOccupancy: 2 });
    expect(rm.status).toBe(201);
    expect((await api().put(`/api/v1/manager/rooms/${rm.body.data.id}/inventory`).set(auth(MGR)).send({ startDate: day(1), endDate: day(60), totalUnits: 3 })).status).toBe(200);
    const rp = await api().post(`/api/v1/manager/rooms/${rm.body.data.id}/rate-plans`).set(auth(MGR)).send({ name: 'Flex', baseRate: 99.5 });
    expect(rp.status).toBe(201);
    expect((await api().post(`/api/v1/manager/rate-plans/${rp.body.data.id}/seasons`).set(auth(MGR)).send({ name: 'Fest', startDate: day(10), endDate: day(12), multiplier: 1.5 })).status).toBe(201);
    const s = await api().get('/api/v1/properties').query({ destination: 'Harbour', checkIn: day(10), checkOut: day(12) });
    expect(s.body.data[0].name).toBe('Harbour Lights Inn');
    const d = await api().get(`/api/v1/properties/${p.body.data.slug}`).query({ checkIn: day(10), checkOut: day(12) });
    const plan = d.body.data.rooms[0].ratePlans[0];
    expect(plan.quote.lines[0].season).toBe('Fest');
    expect((await api().post(`/api/v1/manager/properties/${p.body.data.id}/rooms`).set(auth(MGR)).send({ name: 'Bad', totalUnits: -1 })).status).toBe(400);
    expect((await api().post(`/api/v1/manager/rooms/${rm.body.data.id}/rate-plans`).set(auth(MGR)).send({ name: 'Free', baseRate: 0 })).status).toBe(400);
  });
  it('manager dashboard and admin analytics return aggregate numbers', async () => {
    const d = await api().get('/api/v1/manager/dashboard').set(auth(MGR));
    expect(d.status).toBe(200);
    expect(d.body.data).toHaveProperty('occupancyNext30DaysPct');
    const a = await api().get('/api/v1/admin/analytics').set(auth(ADM));
    expect(a.body.data.totals.users).toBeGreaterThan(3);
    expect(Array.isArray(a.body.data.destinations)).toBe(true);
    expect(a.body.data.destinations.length).toBeGreaterThan(0);
  });
  it('admin audit log records privileged actions with request ids', async () => {
    const r = await api().get('/api/v1/admin/audit-logs').query({ pageSize: 50 }).set(auth(ADM));
    expect(r.body.data.length).toBeGreaterThan(0);
    expect(r.body.data.some((a: any) => a.action.startsWith('inventory.') || a.action.startsWith('property.'))).toBe(true);
    expect(r.body.data.some((a: any) => a.requestId)).toBe(true);
  });
  it('support requests: create, list, update', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const { reservationId } = await book(T, room, 40, 42);
    const c = await api().post('/api/v1/support/requests').set(auth(SUP)).send({ reservationId, subject: 'Guest asks for late checkout' });
    expect(c.status).toBe(201);
    expect((await api().patch(`/api/v1/support/requests/${c.body.data.id}`).set(auth(SUP)).send({ status: 'resolved' })).status).toBe(200);
    expect((await api().get('/api/v1/support/requests').set(auth(SUP))).body.data[0].status).toBe('resolved');
  });
  it('system status, health, readiness and metrics endpoints work', async () => {
    expect((await api().get('/health')).body.status).toBe('ok');
    expect((await api().get('/ready')).body.status).toBe('ready');
    expect((await api().get('/metrics')).text).toMatch(/tripsphere_http_requests_total/);
    const s = await api().get('/api/v1/admin/system').set(auth(ADM));
    expect(s.body.data).toMatchObject({ database: 'up', pricingService: 'up', searchService: 'up' });
    const echo = await api().get('/health').set('x-request-id', 'trace-abc-12345');
    expect(echo.headers['x-request-id']).toBe('trace-abc-12345');
  });
  it('destinations & similar-property recommendations', async () => {
    const d = await api().get('/api/v1/destinations');
    expect(d.body.data.map((x: any) => x.destination)).toContain('Goa');
    const s = await api().get('/api/v1/properties/casa-do-tejo/similar');
    expect(s.status).toBe(200);
    expect(s.body.data.length).toBeGreaterThan(0);
    expect(s.body.data.every((x: any) => x.slug !== 'casa-do-tejo')).toBe(true);
  });
});

function S_ID() { return '00000000-0000-0000-0000-000000000000'; }

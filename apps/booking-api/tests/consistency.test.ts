/**
 * CAPSTONE + Assessments 07/12: no double booking, expired holds release inventory,
 * payment failure never leaves a confirmed booking, duplicates/retries are safe.
 */
import bcrypt from 'bcryptjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { signAccess } from '../src/http/auth.js';
import { expireHolds } from '../src/modules/booking.js';
import { processOne } from '../src/lib/jobs.js';
import { api, assertInventoryConsistent, auth, book, day, drain, freshDb, holdFor, makeRoom, pay, q, reserve, signWebhook, tokenFor, clearTokens } from './helpers.js';

let T: string;
beforeAll(async () => { await freshDb(); clearTokens(); T = await tokenFor('traveler'); });

async function makeTravelers(n: number): Promise<string[]> {
  const hash = await bcrypt.hash('x', 4);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const u = (await q("INSERT INTO users(email,password_hash,full_name,role) VALUES ($1,$2,$3,'traveler') RETURNING id", [`bulk${Date.now()}${i}${Math.random().toString(36).slice(2, 6)}@t.test`, hash, `Bulk ${i}`])).rows[0];
    out.push(signAccess({ id: u.id, role: 'traveler' }));
  }
  return out;
}
const inv = async (roomTypeId: string, d: number) => (await q('SELECT total_units, held_units, booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [roomTypeId, day(d)])).rows[0];

describe('two users must not reserve the same room for overlapping dates', () => {
  it('15 concurrent requests for the LAST unit: exactly one wins, rest get 409 sold_out', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const users = await makeTravelers(15);
    const results = await Promise.all(users.map((u) => holdFor(u, room, 10, 13)));
    const wins = results.filter((r) => r.status === 201);
    const losses = results.filter((r) => r.status === 409);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(14);
    expect(losses.every((r) => r.body.error.code === 'sold_out')).toBe(true);
    for (const d of [10, 11, 12]) expect(await inv(room.roomTypeId, d)).toMatchObject({ total_units: 1, held_units: 1, booked_units: 0 });
    await assertInventoryConsistent();
  });

  it('concurrent holds on overlapping-but-different ranges never exceed capacity on any night', async () => {
    const room = await makeRoom('casa-do-tejo', 3);
    const users = await makeTravelers(24);
    const ranges: [number, number][] = [[20, 23], [21, 24], [22, 25], [20, 22], [23, 26], [21, 23]];
    const results = await Promise.all(users.map((u, i) => holdFor(u, room, ...ranges[i % ranges.length])));
    expect(results.every((r) => [201, 409].includes(r.status))).toBe(true);
    const rows = (await q('SELECT date, held_units, total_units FROM inventory WHERE room_type_id=$1 AND date BETWEEN $2 AND $3', [room.roomTypeId, day(20), day(26)])).rows;
    expect(rows.every((r) => r.held_units <= r.total_units)).toBe(true);
    // every successful hold must be reflected exactly in the counters
    await assertInventoryConsistent();
    expect(results.filter((r) => r.status === 201).length).toBeGreaterThan(0);
  });

  it('overlap detection: partial overlap blocked, back-to-back (checkout day == checkin day) allowed', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const [a, b, c] = await makeTravelers(3);
    expect((await holdFor(a, room, 30, 32)).status).toBe(201);          // nights 30,31
    expect((await holdFor(b, room, 31, 33)).status).toBe(409);          // overlaps night 31
    expect((await holdFor(b, room, 29, 31)).status).toBe(409);          // overlaps night 30
    expect((await holdFor(b, room, 30, 31)).status).toBe(409);          // contained
    expect((await holdFor(c, room, 32, 34)).status).toBe(201);          // starts on A's checkout day: allowed
    expect((await holdFor(b, room, 28, 30)).status).toBe(201);          // ends on A's checkin day: allowed
    await assertInventoryConsistent();
  });

  it('a stay that is only partly available rolls back completely (no partial holds)', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const [a, b] = await makeTravelers(2);
    expect((await holdFor(a, room, 41, 42)).status).toBe(201);          // night 41 taken
    expect((await holdFor(b, room, 40, 43)).status).toBe(409);          // wants 40,41,42
    expect(await inv(room.roomTypeId, 40)).toMatchObject({ held_units: 0 });
    expect(await inv(room.roomTypeId, 42)).toMatchObject({ held_units: 0 });
    await assertInventoryConsistent();
  });

  it('confirmed bookings also block new holds (booked_units counted)', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const [a, b] = await makeTravelers(2);
    await book(a, room, 50, 52);
    expect(await inv(room.roomTypeId, 50)).toMatchObject({ held_units: 0, booked_units: 1 });
    const r = await holdFor(b, room, 51, 53);
    expect(r.status).toBe(409);
  });

  it('DB constraint is the last line of defence: raw overbooking UPDATE is rejected', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    await expect(q('UPDATE inventory SET held_units = 2 WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(5)])).rejects.toMatchObject({ code: '23514' });
  });
});

describe('expired holds release inventory', () => {
  it('sweeper frees inventory, marks reservation hold_expired, and the room becomes bookable again', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const [a, b] = await makeTravelers(2);
    const h = await holdFor(a, room, 12, 14);
    const r = await reserve(a, h.body.data.id);
    await q("UPDATE inventory_holds SET expires_at = now() - interval '1 minute' WHERE id=$1", [h.body.data.id]);
    expect((await holdFor(b, room, 12, 14)).status).toBe(201); // opportunistic expiry inside createHold frees it
    const res = await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(a));
    expect(res.body.data.status).toBe('hold_expired');
    expect((await q('SELECT status FROM inventory_holds WHERE id=$1', [h.body.data.id])).rows[0].status).toBe('expired');
    await assertInventoryConsistent();
  });

  it('expireHolds is idempotent and concurrency-safe (3 sweepers at once)', async () => {
    const room = await makeRoom('casa-do-tejo', 5);
    const users = await makeTravelers(4);
    for (const u of users) await holdFor(u, room, 15, 17);
    await q("UPDATE inventory_holds SET expires_at = now() - interval '1 second' WHERE room_type_id=$1", [room.roomTypeId]);
    const counts = await Promise.all([expireHolds(), expireHolds(), expireHolds()]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(4);
    expect(await inv(room.roomTypeId, 15)).toMatchObject({ held_units: 0 });
    expect(await expireHolds()).toBe(0);
    await assertInventoryConsistent();
  });

  it('cannot create a reservation or pay on an expired hold', async () => {
    const room = await makeRoom('casa-do-tejo', 2);
    const h = await holdFor(T, room, 18, 20);
    const r = await reserve(T, h.body.data.id);
    await q("UPDATE inventory_holds SET expires_at = now() - interval '1 second' WHERE id=$1", [h.body.data.id]);
    const p = await pay(T, r.body.data.id);
    expect(p.status).toBe(409);
    expect(p.body.error.code).toBe('hold_expired');
    const h2 = await holdFor(T, room, 22, 24);
    await q("UPDATE inventory_holds SET expires_at = now() - interval '1 second' WHERE id=$1", [h2.body.data.id]);
    expect((await reserve(T, h2.body.data.id)).status).toBe(409);
    await expireHolds();
    await assertInventoryConsistent();
  });

  it('user can release a hold explicitly; double release is harmless', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 25, 27);
    expect((await api().delete(`/api/v1/holds/${h.body.data.id}`).set(auth(T))).status).toBe(200);
    expect((await api().delete(`/api/v1/holds/${h.body.data.id}`).set(auth(T))).status).toBe(200);
    expect(await inv(room.roomTypeId, 25)).toMatchObject({ held_units: 0 });
  });

  it('limits active holds per user (inventory-denial protection)', async () => {
    const room = await makeRoom('casa-do-tejo', 10);
    const [u] = await makeTravelers(1);
    for (const d of [60, 62, 64]) expect((await holdFor(u, room, d, d + 1)).status).toBe(201);
    const r = await holdFor(u, room, 66, 67);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('too_many_holds');
  });
});

describe('payment failure must not leave a confirmed booking', () => {
  it('declined card -> payment_failed, never confirmed, hold kept for retry; retry succeeds', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 33, 35);
    const r = await reserve(T, h.body.data.id);
    const bad = await pay(T, r.body.data.id, 'tok_decline');
    expect(bad.body.data.outcome).toBe('failed');
    expect(bad.body.data.reservation.status).toBe('payment_failed');
    expect(await inv(room.roomTypeId, 33)).toMatchObject({ held_units: 1, booked_units: 0 });
    const good = await pay(T, r.body.data.id, 'tok_success');
    expect(good.body.data.reservation.status).toBe('confirmed');
    expect(await inv(room.roomTypeId, 33)).toMatchObject({ held_units: 0, booked_units: 1 });
    await assertInventoryConsistent();
  });

  it('three failed attempts release the hold and inventory', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 36, 38);
    const r = await reserve(T, h.body.data.id);
    for (let i = 0; i < 3; i++) await pay(T, r.body.data.id, 'tok_decline');
    expect(await inv(room.roomTypeId, 36)).toMatchObject({ held_units: 0, booked_units: 0 });
    const res = await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T));
    expect(res.body.data.status).not.toBe('confirmed');
    expect((await pay(T, r.body.data.id, 'tok_success')).status).toBe(409);
    await assertInventoryConsistent();
  });

  it('late payment success after hold expiry is refunded, never confirmed', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 44, 46);
    const r = await reserve(T, h.body.data.id);
    const p = await pay(T, r.body.data.id, 'tok_delayed');
    expect(p.status).toBe(202);
    // the hold expires while the payment is still in flight (> grace window), then the sweeper runs
    await q("UPDATE inventory_holds SET expires_at = now() - interval '1 minute' WHERE id=$1", [h.body.data.id]);
    await q("UPDATE payments SET created_at = now() - interval '10 minutes' WHERE id=$1", [p.body.data.paymentId]);
    await expireHolds();
    expect(await inv(room.roomTypeId, 44)).toMatchObject({ held_units: 0, booked_units: 0 });
    // provider reports success late
    const s = await api().post('/api/v1/sandbox/settle').set(auth(T)).send({ paymentId: p.body.data.paymentId, outcome: 'succeeded' });
    expect(s.status).toBe(200);
    const res = await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T));
    expect(res.body.data.status).toBe('hold_expired');
    expect(await inv(room.roomTypeId, 44)).toMatchObject({ held_units: 0, booked_units: 0 });
    await drain();
    const after = await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T));
    expect(after.body.data.refund).toMatchObject({ status: 'succeeded' });
    expect((await q("SELECT count(*)::int n FROM provider_reconciliation WHERE resolution='auto_refund_queued'")).rows[0].n).toBeGreaterThan(0);
    await assertInventoryConsistent();
  });
});

describe('duplicate requests / callbacks / retries are safe', () => {
  it('same Idempotency-Key on payment => one payment row, identical response', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 52, 54);
    const r = await reserve(T, h.body.data.id);
    const [p1, p2, p3] = await Promise.all([1, 2, 3].map(() => pay(T, r.body.data.id, 'tok_success', 'same-key-12345')));
    expect([p1.status, p2.status, p3.status].every((s) => [200, 202, 409].includes(s))).toBe(true);
    const n = (await q('SELECT count(*)::int n FROM payments WHERE reservation_id=$1', [r.body.data.id])).rows[0].n;
    expect(n).toBe(1);
    const again = await pay(T, r.body.data.id, 'tok_success', 'same-key-12345');
    expect(again.status).toBe(200);
    expect((await q("SELECT count(*)::int n FROM sandbox_provider_payments")).rows[0].n).toBeGreaterThan(0);
    const confirmedRows = (await q("SELECT count(*)::int n FROM reservation_status_history WHERE reservation_id=$1 AND to_status='confirmed'", [r.body.data.id])).rows[0].n;
    expect(confirmedRows).toBe(1);
    await assertInventoryConsistent();
  });

  it('concurrent payments with DIFFERENT keys on one reservation never double-charge', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 55, 57);
    const r = await reserve(T, h.body.data.id);
    await Promise.all(['k-aaaaaaaa1', 'k-bbbbbbbb2', 'k-cccccccc3'].map((k) => pay(T, r.body.data.id, 'tok_success', k)));
    const succeeded = (await q("SELECT count(*)::int n FROM payments WHERE reservation_id=$1 AND status='succeeded'", [r.body.data.id])).rows[0].n;
    expect(succeeded).toBe(1);
    await assertInventoryConsistent();
  });

  it('duplicate webhook with the same event id is applied exactly once', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 58, 60);
    const r = await reserve(T, h.body.data.id);
    const p = await pay(T, r.body.data.id, 'tok_delayed');
    const pay0 = (await q('SELECT provider_ref FROM payments WHERE id=$1', [p.body.data.paymentId])).rows[0];
    const body = JSON.stringify({ id: 'evt_dup_' + Date.now(), type: 'payment.succeeded', data: { provider_ref: pay0.provider_ref } });
    const send = () => api().post('/api/v1/webhooks/payment').set('Content-Type', 'application/json').set('x-sandbox-signature', signWebhook(body)).send(body);
    const results = await Promise.all([send(), send(), send(), send()]);
    expect(results.every((x) => x.status === 200)).toBe(true);
    expect(results.filter((x) => x.body.data.duplicate === false)).toHaveLength(1);
    const res = await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T));
    expect(res.body.data.status).toBe('confirmed');
    expect(res.body.data.history.filter((x: any) => x.to === 'confirmed')).toHaveLength(1);
    expect(await inv(room.roomTypeId, 58)).toMatchObject({ held_units: 0, booked_units: 1 });
    await assertInventoryConsistent();
  });

  it('conflicting duplicate (failed after succeeded) cannot flip a confirmed booking', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 61, 63);
    const r = await reserve(T, h.body.data.id);
    const p = await pay(T, r.body.data.id, 'tok_delayed');
    const ref = (await q('SELECT provider_ref FROM payments WHERE id=$1', [p.body.data.paymentId])).rows[0].provider_ref;
    const mk = (type: string) => { const b = JSON.stringify({ id: `evt_${type}_${Math.random().toString(36).slice(2)}`, type, data: { provider_ref: ref } }); return api().post('/api/v1/webhooks/payment').set('Content-Type', 'application/json').set('x-sandbox-signature', signWebhook(b)).send(b); };
    await mk('payment.succeeded');
    const second = await mk('payment.failed');
    expect(second.body.data.outcome).toBe('noop');
    expect((await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T))).body.data.status).toBe('confirmed');
  });

  it('concurrent cancellations release inventory exactly once', async () => {
    const room = await makeRoom('casa-do-tejo', 2);
    const { reservationId } = await book(T, room, 64, 66);
    const results = await Promise.all(Array.from({ length: 6 }, () => api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({})));
    expect(results.every((x) => x.status === 200)).toBe(true);
    expect(results.filter((x) => x.body.data.replayed === false)).toHaveLength(1);
    expect(await inv(room.roomTypeId, 64)).toMatchObject({ held_units: 0, booked_units: 0 });
    await drain();
    await assertInventoryConsistent();
  });

  it('cancel on a pending reservation and pay on a cancelled one are rejected by the state machine', async () => {
    const room = await makeRoom('casa-do-tejo', 2);
    const h = await holdFor(T, room, 67, 69);
    const r = await reserve(T, h.body.data.id);
    const c = await api().post(`/api/v1/reservations/${r.body.data.id}/cancel`).set(auth(T)).send({});
    expect(c.status).toBe(409); expect(c.body.error.code).toBe('invalid_state');
    const { reservationId } = await book(T, room, 70, 72);
    await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({});
    const p = await pay(T, reservationId);
    expect(p.status).toBe(409);
  });

  it('process restart safety: a job left "running" by a dead worker is reclaimed and completed', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    await book(T, room, 73, 75);
    await drain(); // deliver the confirmation e-mail
    const n = (await q("SELECT id, user_id FROM notifications ORDER BY created_at DESC LIMIT 1")).rows[0];
    await q("UPDATE notifications SET status='pending' WHERE id=$1", [n.id]);
    await q("INSERT INTO jobs(type,payload,status,locked_at,attempts) VALUES ('send_notification',$1,'running', now() - interval '10 minutes', 1)", [JSON.stringify({ notificationId: n.id })]);
    expect(await processOne()).toBe(true);
    expect((await q('SELECT status FROM notifications WHERE id=$1', [n.id])).rows[0].status).toBe('sent');
  });

  it('same Idempotency-Key on holds (5 concurrent) creates exactly one hold; reuse with different params is rejected', async () => {
    const room = await makeRoom('casa-do-tejo', 3);
    const [u] = await makeTravelers(1);
    const rs = await Promise.all(Array.from({ length: 5 }, () => holdFor(u, room, 70, 72, {}, 'hold-key-abcdef')));
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(new Set(rs.map((r) => r.body.data.id)).size).toBe(1);
    expect(await inv(room.roomTypeId, 70)).toMatchObject({ held_units: 1 });
    const diff = await holdFor(u, room, 60, 62, {}, 'hold-key-abcdef');
    expect(diff.status).toBe(422);
  });
});

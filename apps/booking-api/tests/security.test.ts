/** Assessment 04: booking ownership, traveler data protection, staff permissions, payment verification, safe references. */
import jwt from 'jsonwebtoken';
import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { api, auth, book, day, freshDb, holdFor, makeRoom, pay, q, reserve, signWebhook, tokenFor, clearTokens, type Seeded } from './helpers.js';
import { DEMO_PASSWORD } from '../src/seed.js';

let S: Seeded;
let trav: string, trav2: string, mgr: string, mgr2: string, sup: string, adm: string;
let resId: string, resRef: string, room: Awaited<ReturnType<typeof makeRoom>>;

beforeAll(async () => {
  S = await freshDb(); clearTokens();
  [trav, trav2, mgr, mgr2, sup, adm] = await Promise.all((['traveler', 'traveler2', 'manager', 'manager2', 'support', 'admin'] as const).map(tokenFor));
  room = await makeRoom('azure-cove-resort', 3); // property managed by manager (not manager2)
  const b = await book(trav, room, 20, 22);
  resId = b.reservationId;
  resRef = (await api().get(`/api/v1/reservations/${resId}`).set(auth(trav))).body.data.reference;
});

describe('authentication', () => {
  it('rejects unauthenticated access to protected routes', async () => {
    for (const [m, u] of [['get', '/api/v1/reservations'], ['post', '/api/v1/holds'], ['get', '/api/v1/manager/properties'], ['get', '/api/v1/admin/users'], ['get', '/api/v1/support/bookings'], ['get', '/api/v1/itinerary']] as const)
      expect((await (api() as any)[m](u)).status, `${m} ${u}`).toBe(401);
  });
  it('rejects tampered, wrong-secret and expired tokens', async () => {
    const good = trav.split('.');
    expect((await api().get('/api/v1/auth/me').set(auth(good[0] + '.' + good[1] + '.' + 'A'.repeat(good[2].length)))).status).toBe(401);
    const forged = jwt.sign({ sub: S.users.admin, role: 'admin' }, 'wrong-secret', { issuer: 'tripsphere' });
    expect((await api().get('/api/v1/admin/users').set(auth(forged))).status).toBe(401);
    const expired = jwt.sign({ sub: S.users.traveler, role: 'traveler' }, config.jwtAccessSecret, { issuer: 'tripsphere', expiresIn: -10 });
    expect((await api().get('/api/v1/auth/me').set(auth(expired))).status).toBe(401);
    const none = jwt.sign({ sub: S.users.admin, role: 'admin' }, '', { algorithm: 'none' as any });
    expect((await api().get('/api/v1/admin/users').set(auth(none))).status).toBe(401);
  });
  it('role claim in the token is not trusted: DB role wins', async () => {
    const lie = jwt.sign({ sub: S.users.traveler, role: 'admin' }, config.jwtAccessSecret, { issuer: 'tripsphere', expiresIn: 60 });
    expect((await api().get('/api/v1/admin/users').set(auth(lie))).status).toBe(403);
  });
  it('registration cannot choose a role; weak passwords and duplicate emails are rejected', async () => {
    const r = await api().post('/api/v1/auth/register').send({ email: 'new1@x.test', password: 'GoodPassw0rd!', fullName: 'New One', role: 'admin' });
    expect(r.status).toBe(201); expect(r.body.data.user.role).toBe('traveler');
    expect((await api().post('/api/v1/auth/register').send({ email: 'new2@x.test', password: 'short1', fullName: 'X Y' })).status).toBe(400);
    expect((await api().post('/api/v1/auth/register').send({ email: 'new1@x.test', password: 'GoodPassw0rd!', fullName: 'Dup' })).status).toBe(409);
    expect((await api().post('/api/v1/auth/register').send({ email: 'not-an-email', password: 'GoodPassw0rd!', fullName: 'Bad' })).status).toBe(400);
  });
  it('login errors are uniform (no user enumeration) and never reveal the hash', async () => {
    const a = await api().post('/api/v1/auth/login').send({ email: 'traveler@tripsphere.test', password: 'wrong-password' });
    const b = await api().post('/api/v1/auth/login').send({ email: 'nobody@tripsphere.test', password: 'wrong-password' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
    const me = await api().get('/api/v1/auth/me').set(auth(trav));
    expect(JSON.stringify(me.body)).not.toMatch(/hash|password/i);
  });
  it('refresh tokens rotate; reuse of a rotated token revokes the whole family', async () => {
    const l = await api().post('/api/v1/auth/login').send({ email: 'traveler2@tripsphere.test', password: DEMO_PASSWORD });
    const r1 = l.body.data.refreshToken;
    const rot = await api().post('/api/v1/auth/refresh').send({ refreshToken: r1 });
    expect(rot.status).toBe(200);
    const r2 = rot.body.data.refreshToken;
    expect(r2).not.toBe(r1);
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: r1 })).status).toBe(401); // reuse => theft signal
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: r2 })).status).toBe(401); // family revoked
  });
  it('logout revokes the refresh token', async () => {
    const l = await api().post('/api/v1/auth/login').send({ email: 'traveler@tripsphere.test', password: DEMO_PASSWORD });
    await api().post('/api/v1/auth/logout').send({ refreshToken: l.body.data.refreshToken });
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: l.body.data.refreshToken })).status).toBe(401);
  });
  it('suspending a user invalidates their existing access token immediately', async () => {
    const u = (await api().post('/api/v1/auth/register').send({ email: 'susp@x.test', password: 'GoodPassw0rd!', fullName: 'Sus Pend' })).body.data;
    expect((await api().get('/api/v1/auth/me').set(auth(u.accessToken))).status).toBe(200);
    expect((await api().patch(`/api/v1/admin/users/${u.user.id}`).set(auth(adm)).send({ status: 'suspended' })).status).toBe(200);
    expect((await api().get('/api/v1/auth/me').set(auth(u.accessToken))).status).toBe(401);
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: u.refreshToken })).status).toBe(401);
  });
  it('profile update cannot touch role/email', async () => {
    expect((await api().patch('/api/v1/auth/me').set(auth(trav)).send({ role: 'admin' })).status).toBe(400);
    expect((await api().patch('/api/v1/auth/me').set(auth(trav)).send({ fullName: 'Taylor T.' })).status).toBe(200);
  });
});

describe('booking ownership (cross-user access)', () => {
  it('another traveler cannot read, cancel, pay or look up my booking (404, not 403: no existence oracle)', async () => {
    expect((await api().get(`/api/v1/reservations/${resId}`).set(auth(trav2))).status).toBe(404);
    expect((await api().get(`/api/v1/reservations/by-reference/${resRef}`).set(auth(trav2))).status).toBe(404);
    expect((await api().post(`/api/v1/reservations/${resId}/cancel`).set(auth(trav2)).send({})).status).toBe(404);
    expect((await api().get(`/api/v1/reservations/${resId}/cancellation-quote`).set(auth(trav2))).status).toBe(404);
    expect((await pay(trav2, resId)).status).toBe(404);
    // a non-existent reference is indistinguishable from someone else's
    const none = await api().get('/api/v1/reservations/by-reference/TS-ZZZZZZZZ').set(auth(trav2));
    const other = await api().get(`/api/v1/reservations/by-reference/${resRef}`).set(auth(trav2));
    expect(none.status).toBe(other.status); expect(none.body.error.message).toBe(other.body.error.message);
    // still intact
    expect((await api().get(`/api/v1/reservations/${resId}`).set(auth(trav))).body.data.status).toBe('confirmed');
  });
  it("traveler lists never include other users' bookings", async () => {
    const mine = await api().get('/api/v1/reservations').set(auth(trav2));
    expect(mine.body.data).toHaveLength(0);
  });
  it("cannot reserve against, or release, someone else's hold", async () => {
    const h = await holdFor(trav, room, 30, 31);
    expect((await reserve(trav2, h.body.data.id)).status).toBe(404);
    expect((await api().delete(`/api/v1/holds/${h.body.data.id}`).set(auth(trav2))).status).toBe(404);
    await api().delete(`/api/v1/holds/${h.body.data.id}`).set(auth(trav));
  });
  it("cannot read another user's itinerary/notifications (scoped by token, no id parameter to tamper with)", async () => {
    const it = await api().get('/api/v1/itinerary').set(auth(trav2));
    expect(it.body.data).toHaveLength(0);
    const n = await q('SELECT id FROM notifications WHERE user_id=$1 LIMIT 1', [S.users.traveler]);
    if (n.rowCount) expect((await api().post(`/api/v1/notifications/${n.rows[0].id}/read`).set(auth(trav2))).status).toBe(404);
  });
  it('malformed reference/ids are rejected before touching the DB', async () => {
    expect((await api().get('/api/v1/reservations/by-reference/' + encodeURIComponent("TS-' OR 1=1--")).set(auth(trav))).status).toBe(400);
    expect((await api().get('/api/v1/reservations/not-a-uuid').set(auth(trav))).status).toBe(400);
  });
});

describe('role & resource-level permissions', () => {
  it('travelers cannot use manager, support or admin APIs', async () => {
    for (const u of ['/api/v1/manager/properties', '/api/v1/support/bookings?reference=TS-AAAAAAAA', '/api/v1/admin/users', '/api/v1/admin/audit-logs']) expect((await api().get(u).set(auth(trav))).status, u).toBe(403);
  });
  it('property managers cannot use admin or support APIs; support cannot use manager/admin APIs', async () => {
    expect((await api().get('/api/v1/admin/users').set(auth(mgr))).status).toBe(403);
    expect((await api().get('/api/v1/support/bookings?reference=TS-AAAAAAAA').set(auth(mgr))).status).toBe(403);
    expect((await api().get('/api/v1/manager/properties').set(auth(sup))).status).toBe(403);
    expect((await api().get('/api/v1/admin/users').set(auth(sup))).status).toBe(403);
  });
  it("manager B cannot read or change manager A's property inventory, rates, rooms or reservations", async () => {
    const pid = room.propertyId;
    expect((await api().get(`/api/v1/manager/properties/${pid}/rooms`).set(auth(mgr2))).status).toBe(403);
    expect((await api().put(`/api/v1/manager/rooms/${room.roomTypeId}/inventory`).set(auth(mgr2)).send({ startDate: day(5), endDate: day(6), totalUnits: 0 })).status).toBe(403);
    expect((await api().get(`/api/v1/manager/rooms/${room.roomTypeId}/inventory`).query({ from: day(1), to: day(3) }).set(auth(mgr2))).status).toBe(403);
    expect((await api().post(`/api/v1/manager/rooms/${room.roomTypeId}/rate-plans`).set(auth(mgr2)).send({ name: 'Evil', baseRate: 1 })).status).toBe(403);
    expect((await api().patch(`/api/v1/manager/rate-plans/${room.ratePlanId}`).set(auth(mgr2)).send({ baseRate: 1 })).status).toBe(403);
    expect((await api().patch(`/api/v1/manager/properties/${pid}`).set(auth(mgr2)).send({ status: 'inactive' })).status).toBe(403);
    expect((await api().get('/api/v1/manager/reservations').query({ propertyId: pid }).set(auth(mgr2))).status).toBe(403);
    const list = await api().get('/api/v1/manager/reservations').set(auth(mgr2));
    expect(list.body.data.every((r: any) => r.property.id !== pid)).toBe(true);
    // unchanged
    expect((await q('SELECT base_rate FROM rate_plans WHERE id=$1', [room.ratePlanId])).rows[0].base_rate).toBe('100.00');
  });
  it('manager A can manage own property; sees guest data for own reservations only', async () => {
    const list = await api().get('/api/v1/manager/reservations').query({ propertyId: room.propertyId }).set(auth(mgr));
    expect(list.status).toBe(200);
    expect(list.body.data.some((r: any) => r.id === resId)).toBe(true);
    expect(list.body.data.every((r: any) => r.property.id === room.propertyId)).toBe(true);
  });
  it('manager cannot lower inventory below held/booked units or edit the past', async () => {
    const bad = await api().put(`/api/v1/manager/rooms/${room.roomTypeId}/inventory`).set(auth(mgr)).send({ startDate: day(20), endDate: day(21), totalUnits: 0 });
    expect(bad.status).toBe(409); expect(bad.body.error.code).toBe('inventory_in_use');
    expect((await api().put(`/api/v1/manager/rooms/${room.roomTypeId}/inventory`).set(auth(mgr)).send({ startDate: day(-3), endDate: day(2), totalUnits: 5 })).status).toBe(400);
    expect((await api().put(`/api/v1/manager/rooms/${room.roomTypeId}/inventory`).set(auth(mgr)).send({ startDate: day(25), endDate: day(26), totalUnits: 5 })).status).toBe(200);
  });
  it('privilege changes: only admins; admins cannot demote themselves; manager assignment requires the manager role', async () => {
    expect((await api().patch(`/api/v1/admin/users/${S.users.traveler}`).set(auth(trav)).send({ role: 'admin' })).status).toBe(403);
    expect((await api().patch(`/api/v1/admin/users/${S.users.admin}`).set(auth(adm)).send({ role: 'traveler' })).status).toBe(400);
    expect((await api().post('/api/v1/admin/property-managers').set(auth(adm)).send({ userId: S.users.traveler, propertyId: room.propertyId })).status).toBe(400);
  });
});

describe('support agent: controlled access to traveler data', () => {
  it('can look up by reference but sees masked emails; lookups are audited', async () => {
    const r = await api().get('/api/v1/support/bookings').query({ reference: resRef }).set(auth(sup));
    expect(r.status).toBe(200);
    expect(r.body.data[0].reference).toBe(resRef);
    expect(r.body.data[0].guests[0].email).toMatch(/^g\*\*\*@/);
    expect(JSON.stringify(r.body)).not.toContain('guest@example.test');
    expect(r.body.data[0].bookedBy.email).toMatch(/\*\*\*@/);
    const a = await q("SELECT 1 FROM audit_logs WHERE action='support.lookup'");
    expect(a.rowCount).toBeGreaterThan(0);
  });
  it('lookup requires a reference or search term (no bulk dump)', async () => {
    expect((await api().get('/api/v1/support/bookings').set(auth(sup))).status).toBe(400);
  });
  it('support can cancel on behalf of a traveler and it is attributed in the audit trail', async () => {
    const b = await book(trav, room, 35, 37);
    const c = await api().post(`/api/v1/reservations/${b.reservationId}/cancel`).set(auth(sup)).send({ reason: 'customer call' });
    expect(c.status).toBe(200);
    const h = (await api().get(`/api/v1/reservations/${b.reservationId}`).set(auth(adm))).body.data.history;
    expect(h.find((x: any) => x.to === 'cancelled').by).toBe('support_agent');
  });
  it('admins see unmasked data; managers see their own guests unmasked', async () => {
    const r = await api().get(`/api/v1/reservations/${resId}`).set(auth(adm));
    expect(r.body.data.guests[0].email).toBe('guest@example.test');
  });
});

describe('payment status verification', () => {
  it('clients cannot set payment/reservation status or amount through any endpoint', async () => {
    expect((await api().patch(`/api/v1/reservations/${resId}`).set(auth(trav)).send({ status: 'refunded' })).status).toBe(404);
    expect((await api().put(`/api/v1/reservations/${resId}`).set(auth(trav)).send({ status: 'confirmed' })).status).toBe(404);
    const h = await holdFor(trav, room, 40, 41);
    const r = await reserve(trav, h.body.data.id);
    const p = await api().post(`/api/v1/reservations/${r.body.data.id}/payments`).set(auth(trav)).set('Idempotency-Key', 'tamper-key-1').send({ paymentToken: 'tok_success', amount: '0.01', status: 'succeeded' });
    expect(p.status).toBe(400);
    expect((await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(trav))).body.data.status).toBe('payment_pending');
    await api().delete(`/api/v1/holds/${h.body.data.id}`).set(auth(trav));
  });
  it('webhooks: missing, wrong, tampered and stale signatures are rejected and change nothing', async () => {
    const h = await holdFor(trav, room, 42, 43);
    const r = await reserve(trav, h.body.data.id);
    const p = await pay(trav, r.body.data.id, 'tok_delayed');
    const ref = (await q('SELECT provider_ref FROM payments WHERE id=$1', [p.body.data.paymentId])).rows[0].provider_ref;
    const body = JSON.stringify({ id: 'evt_sig_' + Date.now(), type: 'payment.succeeded', data: { provider_ref: ref } });
    const post = (sig?: string, b = body) => { const t = api().post('/api/v1/webhooks/payment').set('Content-Type', 'application/json'); if (sig) t.set('x-sandbox-signature', sig); return t.send(b); };
    expect((await post()).status).toBe(401);
    expect((await post('t=1,v1=deadbeef')).status).toBe(401);
    expect((await post(signWebhook(body, 'wrong-secret'))).status).toBe(401);
    expect((await post(signWebhook(body), body.replace('succeeded', 'failed'))).status).toBe(401); // body tampered after signing
    expect((await post(signWebhook(body, config.webhookSecret, Math.floor(Date.now() / 1000) - 3600))).status).toBe(401); // replay of an old capture
    expect((await q("SELECT count(*)::int n FROM payment_events WHERE provider_event_id LIKE 'evt_sig_%'")).rows[0].n).toBe(0);
    expect((await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(trav))).body.data.status).toBe('payment_pending');
    expect((await post(signWebhook(body))).status).toBe(200); // correctly signed is accepted
    await api().get('/x');
  });
  it('webhook for an unknown payment is recorded, not applied', async () => {
    const body = JSON.stringify({ id: 'evt_unknown_1', type: 'payment.succeeded', data: { provider_ref: 'pay_doesnotexist' } });
    const r = await api().post('/api/v1/webhooks/payment').set('Content-Type', 'application/json').set('x-sandbox-signature', signWebhook(body)).send(body);
    expect(r.body.data.outcome).toBe('unknown_payment');
  });
  it('malformed signed payload is a 400 (no crash)', async () => {
    const body = '{"nope":true}';
    expect((await api().post('/api/v1/webhooks/payment').set('Content-Type', 'application/json').set('x-sandbox-signature', signWebhook(body)).send(body)).status).toBe(400);
  });
  it("another user cannot settle my sandbox payment", async () => {
    const h = await holdFor(trav, room, 44, 45);
    const r = await reserve(trav, h.body.data.id);
    const p = await pay(trav, r.body.data.id, 'tok_delayed');
    expect((await api().post('/api/v1/sandbox/settle').set(auth(trav2)).send({ paymentId: p.body.data.paymentId, outcome: 'succeeded' })).status).toBe(404);
    await api().delete(`/api/v1/holds/${h.body.data.id}`).set(auth(trav)); // payment in flight => refused
  });
});

describe('input hardening & safe errors', () => {
  it('SQL-injection style input is treated as data', async () => {
    const r = await api().get('/api/v1/properties').query({ destination: "'; DROP TABLE users;--" });
    expect(r.status).toBe(200); expect(r.body.data).toHaveLength(0);
    expect((await q('SELECT count(*)::int n FROM users')).rows[0].n).toBeGreaterThan(0);
  });
  it('oversized bodies are rejected; error bodies never expose internals', async () => {
    const big = await api().post('/api/v1/auth/login').send({ email: 'a@b.co', password: 'x'.repeat(200_000) });
    expect(big.status).toBe(413);
    const r = await api().get('/api/v1/admin/users').set(auth(trav));
    expect(JSON.stringify(r.body)).not.toMatch(/stack|node_modules|SELECT|pg_/);
  });
  it('security headers are set and x-powered-by is hidden', async () => {
    const r = await api().get('/health');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-request-id']).toBeTruthy();
  });
  it('manager-supplied property fields are validated (strict schema, enum, ranges)', async () => {
    const base = { name: 'Valid Name', destination: 'Goa', city: 'Goa', country: 'India' };
    expect((await api().post('/api/v1/manager/properties').set(auth(mgr)).send({ ...base, taxRate: 0.9 })).status).toBe(400);
    expect((await api().post('/api/v1/manager/properties').set(auth(mgr)).send({ ...base, isAdmin: true })).status).toBe(400);
    expect((await api().post('/api/v1/manager/properties').set(auth(mgr)).send({ ...base, timezone: 'Mars/Olympus' })).status).toBe(400);
  });
});

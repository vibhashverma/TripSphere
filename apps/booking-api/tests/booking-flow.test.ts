import { beforeAll, describe, expect, it } from 'vitest';
import { api, auth, book, day, drain, freshDb, holdFor, makeRoom, pay, q, reserve, tokenFor, assertInventoryConsistent, clearTokens } from './helpers.js';

let T: string;
beforeAll(async () => { await freshDb(); clearTokens(); T = await tokenFor('traveler'); });

describe('search & details (Assessment 01/02/06)', () => {
  it('returns ranked, available properties with pagination meta', async () => {
    const r = await api().get('/api/v1/properties').query({ destination: 'goa', checkIn: day(10), checkOut: day(12), guests: 2 });
    expect(r.status).toBe(200);
    expect(r.body.data.length).toBeGreaterThan(0);
    expect(r.body.data[0]).toMatchObject({ name: 'Azure Cove Resort', currency: 'INR' });
    expect(r.body.meta).toMatchObject({ page: 1, degraded: false });
    expect(r.body.data[0].rooms[0].available).toBeGreaterThan(0);
  });
  it('filters by price, type and amenity; sorts by price', async () => {
    const r = await api().get('/api/v1/properties').query({ checkIn: day(10), checkOut: day(12), sort: 'price_asc', amenities: 'pool' });
    const prices = r.body.data.map((p: any) => Number(p.fromPrice));
    expect(r.body.data.every((p: any) => p.amenities.includes('pool'))).toBe(true);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    const t = await api().get('/api/v1/properties').query({ type: 'hostel', checkIn: day(10), checkOut: day(12) });
    expect(t.body.data.map((p: any) => p.name)).toEqual(['Desert Rose Camp']);
  });
  it('rejects invalid search input safely', async () => {
    expect((await api().get('/api/v1/properties').query({ checkIn: 'nope' })).status).toBe(400);
    expect((await api().get('/api/v1/properties').query({ checkIn: day(5), checkOut: day(4) })).status).toBe(400);
    expect((await api().get('/api/v1/properties').query({ checkIn: day(-30), checkOut: day(-28) })).status).toBe(400);
    expect((await api().get('/api/v1/properties').query({ minPrice: 100, maxPrice: 10 })).status).toBe(400);
    expect((await api().get('/api/v1/properties').query({ pageSize: 1000 })).status).toBe(400);
  });
  it('does not show sold-out rooms as bookable', async () => {
    const room = await makeRoom('le-petit-marais', 1, '90.00');
    const h = await holdFor(T, room, 20, 22);
    expect(h.status).toBe(201);
    const d = await api().get('/api/v1/properties/le-petit-marais').query({ checkIn: day(20), checkOut: day(22) });
    const rt = d.body.data.rooms.find((x: any) => x.id === room.roomTypeId);
    expect(rt).toMatchObject({ available: 0, bookable: false });
    expect(rt.ratePlans[0].quote).toBeNull();
    await api().delete(`/api/v1/holds/${h.body.data.id}`).set(auth(T));
  });
  it('property detail gives exact decimal quote from the pricing service', async () => {
    const d = await api().get('/api/v1/properties/casa-do-tejo').query({ checkIn: day(30), checkOut: day(33), guests: 2 });
    const plan = d.body.data.rooms[0].ratePlans[0];
    expect(plan.quote.nights).toBe(3);
    expect(plan.quote.total).toMatch(/^\d+\.\d{2}$/);
    expect(d.body.data.manager).toBeUndefined();
  });
  it('404 for unknown property', async () => { expect((await api().get('/api/v1/properties/nope-nope')).status).toBe(404); });
});

describe('happy path: hold -> reserve -> pay -> confirm -> itinerary -> cancel -> refund (Assessment 02/07)', () => {
  it('runs the full lifecycle with consistent inventory', async () => {
    const room = await makeRoom('casa-do-tejo', 2, '100.00');
    const h = await holdFor(T, room, 40, 42);
    expect(h.status).toBe(201);
    const q0 = h.body.data.quote;
    expect(h.body.data.total).toBe(q0.total);
    expect(Math.round(Number(q0.subtotal) * 100) - Math.round(Number(q0.discount) * 100) + Math.round(Number(q0.tax) * 100)).toBe(Math.round(Number(q0.total) * 100)); // exact cents arithmetic
    const inv1 = (await q('SELECT held_units, booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(40)])).rows[0];
    expect(inv1).toEqual({ held_units: 1, booked_units: 0 });

    const r = await reserve(T, h.body.data.id);
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('payment_pending');
    expect(r.body.data.reference).toMatch(/^TS-[A-Z0-9]{8}$/);

    const p = await pay(T, r.body.data.id);
    expect(p.status).toBe(200);
    expect(p.body.data.reservation.status).toBe('confirmed');
    const inv2 = (await q('SELECT held_units, booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(40)])).rows[0];
    expect(inv2).toEqual({ held_units: 0, booked_units: 1 });

    const it = await api().get('/api/v1/itinerary').set(auth(T));
    expect(it.body.data.some((i: any) => i.reference === r.body.data.reference && i.kind === 'stay')).toBe(true);

    await drain();
    const n = await api().get('/api/v1/notifications').set(auth(T));
    expect(n.body.data.find((x: any) => x.type === 'booking_confirmed')).toMatchObject({ deliveryStatus: 'sent' });

    const quote = await api().get(`/api/v1/reservations/${r.body.data.id}/cancellation-quote`).set(auth(T));
    expect(quote.body.data.tier).toBe('free');
    const c = await api().post(`/api/v1/reservations/${r.body.data.id}/cancel`).set(auth(T)).send({ reason: 'plans changed' });
    expect(c.status).toBe(200);
    expect(c.body.data.reservation.status).toBe('refund_pending');
    const inv3 = (await q('SELECT held_units, booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [room.roomTypeId, day(40)])).rows[0];
    expect(inv3).toEqual({ held_units: 0, booked_units: 0 });

    await drain();
    const done = await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T));
    expect(done.body.data.status).toBe('refunded');
    expect(done.body.data.refund).toMatchObject({ status: 'succeeded' });
    expect(done.body.data.history.map((x: any) => x.to)).toEqual(['payment_pending', 'confirmed', 'cancelled', 'refund_pending', 'refunded']);
    const it2 = await api().get('/api/v1/itinerary').set(auth(T));
    expect(it2.body.data.some((i: any) => i.reference === r.body.data.reference)).toBe(false);
    await assertInventoryConsistent();
  });

  it('late cancellation within the penalty window yields partial refund', async () => {
    const room = await makeRoom('casa-do-tejo', 2, '100.00'); // Casa do Tejo: Flexible policy, free until 2 days, 50% late fee
    const h = await holdFor(T, room, 1, 3);
    const r = await reserve(T, h.body.data.id);
    await pay(T, r.body.data.id);
    const c = await api().post(`/api/v1/reservations/${r.body.data.id}/cancel`).set(auth(T)).send({});
    expect(c.body.data.fee.tier).toBe('late');
    await drain();
    const done = await api().get(`/api/v1/reservations/${r.body.data.id}`).set(auth(T));
    expect(done.body.data.status).toBe('partially_refunded');
    expect(Number(done.body.data.cancellationFee) + Number(done.body.data.refundAmount)).toBeCloseTo(Number(done.body.data.total), 2);
  });

  it('cancelling twice is idempotent and does not release inventory twice', async () => {
    const room = await makeRoom('casa-do-tejo', 1, '100.00');
    const { reservationId } = await book(T, room, 50, 52);
    const c1 = await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({});
    const c2 = await api().post(`/api/v1/reservations/${reservationId}/cancel`).set(auth(T)).send({});
    expect(c1.body.data.replayed).toBe(false);
    expect(c2.body.data.replayed).toBe(true);
    await drain();
    await assertInventoryConsistent();
  });

  it('itinerary custom items: validate, create, list, delete; stays are protected', async () => {
    const bad = await api().post('/api/v1/itinerary/items').set(auth(T)).send({ kind: 'stay', title: 'x', date: day(3) });
    expect(bad.status).toBe(400);
    const ok = await api().post('/api/v1/itinerary/items').set(auth(T)).send({ kind: 'activity', title: 'Scuba dive', date: day(41), notes: 'bring gear' });
    expect(ok.status).toBe(201);
    expect((await api().delete(`/api/v1/itinerary/items/${ok.body.data.id}`).set(auth(T))).status).toBe(200);
    const stay = (await q("SELECT id FROM itinerary_items WHERE kind='stay' LIMIT 1")).rows[0];
    if (stay) expect((await api().delete(`/api/v1/itinerary/items/${stay.id}`).set(auth(T))).status).toBe(404);
  });

  it('booking history supports scope filters and pagination', async () => {
    const r = await api().get('/api/v1/reservations').set(auth(T)).query({ scope: 'all', pageSize: 2 });
    expect(r.status).toBe(200);
    expect(r.body.meta.pageSize).toBe(2);
    expect(r.body.data.length).toBeLessThanOrEqual(2);
  });
});

describe('input validation on booking endpoints', () => {
  it('rejects malformed holds', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    expect((await holdFor(T, room, 10, 12, { units: 0 })).status).toBe(400);
    expect((await holdFor(T, room, 10, 12, { adults: 0 })).status).toBe(400);
    expect((await holdFor(T, room, 12, 10)).status).toBe(400);
    expect((await holdFor(T, room, -5, -3)).status).toBe(400);
    expect((await holdFor(T, room, 10, 12, { adults: 9 })).status).toBe(400); // over capacity
    expect((await holdFor(T, room, 10, 12, { roomTypeId: 'not-a-uuid' })).status).toBe(400);
    expect((await holdFor(T, room, 10, 12, { surprise: 1 })).status).toBe(400); // strict schema
    expect((await holdFor(T, room, 10, 50)).status).toBe(400); // >30 nights
    const r = await api().post('/api/v1/holds').set('Content-Type', 'application/json').set(auth(T)).send('{bad json');
    expect(r.status).toBe(400); expect(r.body.error.code).toBe('bad_json');
  });
  it('payment requires Idempotency-Key and rejects card numbers', async () => {
    const room = await makeRoom('casa-do-tejo', 1);
    const h = await holdFor(T, room, 10, 12);
    const r = await reserve(T, h.body.data.id);
    const noKey = await api().post(`/api/v1/reservations/${r.body.data.id}/payments`).set(auth(T)).send({ paymentToken: 'tok_success' });
    expect(noKey.status).toBe(400);
    const card = await pay(T, r.body.data.id, '4242424242424242');
    expect(card.status).toBe(400);
    const sneaky = await api().post(`/api/v1/reservations/${r.body.data.id}/payments`).set(auth(T)).set('Idempotency-Key', 'abcdefgh1').send({ paymentToken: 'tok_success', amount: '0.01' });
    expect(sneaky.status).toBe(400); // client-supplied amount is rejected outright
  });
  it('errors never leak stack traces or SQL', async () => {
    const r = await api().get('/api/v1/reservations/00000000-0000-0000-0000-000000000000').set(auth(T));
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toMatch(/stack|select |at \w+\.|node_modules/i);
    expect(r.body.error.requestId).toBeTruthy();
  });
});

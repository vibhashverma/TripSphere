import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { q } from '../db.js';
import { badRequest, notFound } from '../errors.js';
import { authenticate, requirePerm } from '../http/auth.js';
import { isoDate, ok, pageSchema, parse, uuid, wrap } from '../http/util.js';
import { config } from '../config.js';
import { cancelReservation, canActOnReservation, createHold, createReservation, handlePaymentWebhook, paymentInput, releaseHoldByUser, reservationInput, startPayment } from '../modules/booking.js';
import { popularDestinations, propertyDetails, searchProperties, searchSchema, similarProperties } from '../modules/catalog.js';
import { cancellationQuote } from '../modules/quotes.js';
import { reservationViews } from '../modules/views.js';
import { paymentProvider, signWebhook, sandboxControls } from '../integrations/payment.js';

export const travelRouter = Router();
const lookupLimiter = rateLimit({ windowMs: 60_000, limit: config.isTest ? 10_000 : 30, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Too many lookups, slow down' } } });

// ---------------- public catalog
travelRouter.get('/destinations', wrap(async (_req, res) => ok(res, await popularDestinations())));
travelRouter.get('/properties', wrap(async (req, res) => {
  const r = await searchProperties(parse(searchSchema, req.query), req.requestId);
  ok(res, r.items, { page: Number(req.query.page ?? 1), pageSize: Number(req.query.pageSize ?? 20), total: r.total, degraded: r.degraded, checkIn: r.checkIn, checkOut: r.checkOut });
}));
travelRouter.get('/properties/:id', wrap(async (req, res) => {
  const b = parse(z.object({ checkIn: isoDate.optional(), checkOut: isoDate.optional(), guests: z.coerce.number().int().min(1).max(40).default(2), rooms: z.coerce.number().int().min(1).max(5).default(1) }), req.query);
  if (!!b.checkIn !== !!b.checkOut) throw badRequest('Provide both checkIn and checkOut');
  ok(res, await propertyDetails(req.params.id, { checkIn: b.checkIn, checkOut: b.checkOut, guests: b.guests, units: b.rooms }, req.requestId));
}));
travelRouter.get('/properties/:id/similar', wrap(async (req, res) => ok(res, await similarProperties(req.params.id, req.requestId))));
travelRouter.get('/properties/:id/availability', wrap(async (req, res) => {
  const b = parse(z.object({ from: isoDate, to: isoDate }), req.query);
  const p = (await q("SELECT id FROM properties WHERE (id::text=$1 OR slug=$1) AND status='active'", [req.params.id])).rows[0];
  if (!p) throw notFound('Property not found');
  if (b.to < b.from || (new Date(b.to).getTime() - new Date(b.from).getTime()) / 86400000 > 92) throw badRequest('Range must be 0-92 days');
  const rows = (await q(`SELECT i.room_type_id, i.date, GREATEST(i.total_units-i.held_units-i.booked_units,0) AS available FROM inventory i JOIN room_types rt ON rt.id=i.room_type_id
    WHERE rt.property_id=$1 AND rt.status='active' AND i.date BETWEEN $2 AND $3 ORDER BY i.date`, [p.id, b.from, b.to])).rows;
  ok(res, rows.map((r) => ({ roomTypeId: r.room_type_id, date: r.date, available: r.available })));
}));

// ---------------- payment webhook (signed; raw body captured by app.ts)
travelRouter.post('/webhooks/payment', wrap(async (req, res) => {
  const raw: string = (req as any).rawBody ?? '';
  const r = await handlePaymentWebhook(raw, req.header('x-sandbox-signature'));
  ok(res, r, undefined, 200);
}));

// ---------------- authenticated traveler flows
const holdSchema = z.object({ roomTypeId: uuid, ratePlanId: uuid, checkIn: isoDate, checkOut: isoDate, units: z.number().int().min(1).max(5).default(1), adults: z.number().int().min(1).max(20), children: z.number().int().min(0).max(20).default(0) }).strict();
travelRouter.post('/holds', authenticate, requirePerm('booking:create'), wrap(async (req, res) => {
  const idem = req.header('idempotency-key') ?? undefined;
  if (idem && !/^[\w-]{8,100}$/.test(idem)) throw badRequest('Idempotency-Key must be 8-100 chars [A-Za-z0-9_-]');
  const { hold, replayed } = await createHold(req.actor!, parse(holdSchema, req.body), idem, req.requestId);
  ok(res, { id: hold.id, status: hold.status, expiresAt: hold.expires_at, checkIn: hold.check_in, checkOut: hold.check_out, units: hold.units, total: hold.total_amount, currency: hold.currency.trim(), quote: hold.quote, replayed }, undefined, replayed ? 200 : 201);
}));
travelRouter.get('/holds/:id', authenticate, requirePerm('booking:create'), wrap(async (req, res) => {
  const h = (await q(`SELECT h.*, (h.expires_at > now()) AS live, p.name AS property_name, p.slug, rt.name AS room_name, rp.name AS rate_plan_name
    FROM inventory_holds h JOIN properties p ON p.id=h.property_id JOIN room_types rt ON rt.id=h.room_type_id JOIN rate_plans rp ON rp.id=h.rate_plan_id WHERE h.id=$1 AND h.user_id=$2`, [parse(uuid, req.params.id), req.actor!.id])).rows[0];
  if (!h) throw notFound('Hold not found');
  ok(res, { id: h.id, status: h.status === 'active' && !h.live ? 'expired' : h.status, expiresAt: h.expires_at, checkIn: h.check_in, checkOut: h.check_out, units: h.units, adults: h.adults, children: h.children, total: h.total_amount, currency: h.currency.trim(), quote: h.quote, property: { name: h.property_name, slug: h.slug }, room: h.room_name, ratePlan: h.rate_plan_name });
}));
travelRouter.delete('/holds/:id', authenticate, requirePerm('booking:create'), wrap(async (req, res) => { await releaseHoldByUser(req.actor!, parse(uuid, req.params.id)); ok(res, { released: true }); }));

travelRouter.post('/reservations', authenticate, requirePerm('booking:create'), wrap(async (req, res) => {
  const r = await createReservation(req.actor!, parse(reservationInput, req.body));
  ok(res, (await reservationViews([r], req.actor!))[0], undefined, 201);
}));

travelRouter.get('/reservations', authenticate, requirePerm('booking:read:own'), wrap(async (req, res) => {
  const b = parse(pageSchema.extend({ scope: z.enum(['upcoming', 'past', 'all']).default('all'), status: z.string().max(30).optional() }), req.query);
  const where = ['user_id=$1'], vals: unknown[] = [req.actor!.id];
  if (b.scope === 'upcoming') where.push(`check_out >= current_date AND status IN ('confirmed','payment_pending','payment_failed')`);
  if (b.scope === 'past') where.push(`(check_out < current_date OR status IN ('cancelled','refunded','partially_refunded','refund_pending','hold_expired'))`);
  if (b.status) { vals.push(b.status); where.push(`status=$${vals.length}`); }
  const total = (await q(`SELECT count(*)::int n FROM reservations WHERE ${where.join(' AND ')}`, vals)).rows[0].n;
  vals.push(b.pageSize, (b.page - 1) * b.pageSize);
  const rows = (await q(`SELECT * FROM reservations WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals)).rows;
  ok(res, await reservationViews(rows, req.actor!), { page: b.page, pageSize: b.pageSize, total });
}));

async function loadReservation(req: any, where: string, val: string, action: 'read' | 'cancel' = 'read') {
  const r = (await q(`SELECT * FROM reservations WHERE ${where}`, [val])).rows[0];
  if (!r || !(await canActOnReservation(req.actor, r, action))) throw notFound('Reservation not found'); // 404 for both: no existence oracle
  return r;
}

// Reference lookup: same authorization as by-id, rate limited, 404 on no access.
travelRouter.get('/reservations/by-reference/:ref', authenticate, lookupLimiter, wrap(async (req, res) => {
  const ref = parse(z.string().regex(/^TS-[A-Z0-9]{8}$/, 'Invalid reference'), req.params.ref);
  ok(res, (await reservationViews([await loadReservation(req, 'reference=$1', ref)], req.actor!))[0]);
}));
travelRouter.get('/reservations/:id', authenticate, wrap(async (req, res) => {
  ok(res, (await reservationViews([await loadReservation(req, 'id=$1', parse(uuid, req.params.id))], req.actor!))[0]);
}));

travelRouter.post('/reservations/:id/payments', authenticate, requirePerm('booking:create'), wrap(async (req, res) => {
  const idem = req.header('idempotency-key');
  if (!idem || !/^[\w-]{8,100}$/.test(idem)) throw badRequest('Idempotency-Key header is required (8-100 chars)');
  const b = parse(paymentInput.strict(), req.body); // amount is deliberately NOT accepted from the client
  const r = await startPayment(req.actor!, parse(uuid, req.params.id), b.paymentToken, idem, req.requestId);
  const reservation = (await reservationViews([(await q('SELECT * FROM reservations WHERE id=$1', [req.params.id])).rows[0]], req.actor!))[0];
  ok(res, { outcome: r.outcome === 'pending' ? 'pending' : r.payment.status, paymentId: r.payment.id, reservation }, undefined, r.outcome === 'pending' ? 202 : 200);
}));

travelRouter.get('/reservations/:id/cancellation-quote', authenticate, wrap(async (req, res) => {
  const r = await loadReservation(req, 'id=$1', parse(uuid, req.params.id), 'cancel');
  if (r.status !== 'confirmed') throw badRequest(`A ${r.status} reservation has no cancellation quote`);
  ok(res, await cancellationQuote(r, new Date(), req.requestId));
}));
travelRouter.post('/reservations/:id/cancel', authenticate, wrap(async (req, res) => {
  const b = parse(z.object({ reason: z.string().trim().max(300).optional() }), req.body ?? {});
  const out = await cancelReservation(req.actor!, parse(uuid, req.params.id), b.reason, req.requestId);
  ok(res, { replayed: out.replayed, fee: 'fee' in out ? out.fee : undefined, reservation: (await reservationViews([out.reservation], req.actor!))[0] });
}));

// ---------------- itinerary & notifications
travelRouter.get('/itinerary', authenticate, requirePerm('itinerary:own'), wrap(async (req, res) => {
  const rows = (await q(`SELECT i.*, r.reference, r.check_out, r.status FROM itinerary_items i LEFT JOIN reservations r ON r.id=i.reservation_id WHERE i.user_id=$1 ORDER BY i.item_date, i.created_at`, [req.actor!.id])).rows;
  ok(res, rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, date: r.item_date, endDate: r.check_out ?? null, notes: r.notes, reference: r.reference ?? null, reservationStatus: r.status ?? null })));
}));
travelRouter.post('/itinerary/items', authenticate, requirePerm('itinerary:own'), wrap(async (req, res) => {
  const b = parse(z.object({ kind: z.enum(['activity', 'transport', 'note']), title: z.string().trim().min(2).max(150), date: isoDate, notes: z.string().max(1000).default('') }).strict(), req.body);
  const r = (await q('INSERT INTO itinerary_items(user_id,kind,title,item_date,notes) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.actor!.id, b.kind, b.title, b.date, b.notes])).rows[0];
  ok(res, { id: r.id, kind: r.kind, title: r.title, date: r.item_date, notes: r.notes }, undefined, 201);
}));
travelRouter.delete('/itinerary/items/:id', authenticate, requirePerm('itinerary:own'), wrap(async (req, res) => {
  const r = await q("DELETE FROM itinerary_items WHERE id=$1 AND user_id=$2 AND kind <> 'stay'", [parse(uuid, req.params.id), req.actor!.id]);
  if (!r.rowCount) throw notFound('Itinerary item not found (stays are managed by bookings)');
  ok(res, { deleted: true });
}));
travelRouter.get('/notifications', authenticate, requirePerm('notifications:own'), wrap(async (req, res) => {
  const rows = (await q('SELECT id,type,subject,body,status,read_at,created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100', [req.actor!.id])).rows;
  ok(res, rows.map((n) => ({ id: n.id, type: n.type, subject: n.subject, body: n.body, deliveryStatus: n.status, read: !!n.read_at, createdAt: n.created_at })));
}));
travelRouter.post('/notifications/:id/read', authenticate, requirePerm('notifications:own'), wrap(async (req, res) => {
  const r = await q('UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND user_id=$2', [parse(uuid, req.params.id), req.actor!.id]);
  if (!r.rowCount) throw notFound();
  ok(res, { read: true });
}));

// ---------------- sandbox helpers (never mounted in production)
if (config.env !== 'production') {
  travelRouter.post('/sandbox/settle', authenticate, wrap(async (req, res) => {
    const b = parse(z.object({ paymentId: uuid, outcome: z.enum(['succeeded', 'failed']) }), req.body);
    const p = (await q('SELECT p.*, r.user_id FROM payments p JOIN reservations r ON r.id=p.reservation_id WHERE p.id=$1', [b.paymentId])).rows[0];
    if (!p || (p.user_id !== req.actor!.id && req.actor!.role !== 'admin')) throw notFound('Payment not found');
    if (!p.provider_ref) throw badRequest('Payment has no provider reference yet');
    await paymentProvider.settle(p.provider_ref, b.outcome);
    const body = JSON.stringify({ id: 'evt_' + Math.random().toString(36).slice(2, 12), type: `payment.${b.outcome === 'succeeded' ? 'succeeded' : 'failed'}`, data: { provider_ref: p.provider_ref, ...(b.outcome === 'failed' ? { failure_reason: 'card_declined' } : {}) } });
    ok(res, { eventBody: body, ...(await handlePaymentWebhook(body, signWebhook(body))) });
  }));
  travelRouter.post('/sandbox/outage', authenticate, wrap(async (req, res) => {
    if (req.actor!.role !== 'admin') throw notFound();
    const b = parse(z.object({ payment: z.boolean().optional(), refund: z.boolean().optional() }), req.body);
    if (b.payment !== undefined) sandboxControls.outage = b.payment;
    if (b.refund !== undefined) sandboxControls.refundOutage = b.refund;
    ok(res, { ...sandboxControls });
  }));
}

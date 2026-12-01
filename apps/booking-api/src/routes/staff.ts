import { Router } from 'express';
import { z } from 'zod';
import { pool, q, tx } from '../db.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../errors.js';
import { authenticate, requirePerm, requireRole, type Actor } from '../http/auth.js';
import { isoDate, maskEmail, ok, pageSchema, parse, uuid, wrap } from '../http/util.js';
import { audit } from '../lib/audit.js';
import { addDays, nightsBetween, parseDate, todayUtc } from '../lib/dates.js';
import { drainStats } from '../lib/stats.js';
import { geocoder } from '../integrations/misc.js';
import { config } from '../config.js';
import { postJson } from '../lib/http.js';
import { reconcileProviders, retryRefund } from '../modules/booking.js';
import { reservationViews } from '../modules/views.js';
import { PERMISSIONS } from '../lib/rbac.js';

// =====================================================================  PROPERTY MANAGER
export const managerRouter = Router();
managerRouter.use(authenticate, requireRole('property_manager', 'admin'));

/** Resource-level authorization: managers only touch properties assigned to them; admins any. Returns 403 otherwise. */
export async function assertPropertyAccess(actor: Actor, propertyId: string) {
  if (actor.role === 'admin') return;
  const r = await q('SELECT 1 FROM property_managers WHERE user_id=$1 AND property_id=$2', [actor.id, propertyId]);
  if (!r.rowCount) throw forbidden('You are not assigned to this property');
}
async function propertyOfRoom(roomTypeId: string) {
  const r = (await q('SELECT property_id FROM room_types WHERE id=$1', [roomTypeId])).rows[0];
  if (!r) throw notFound('Room type not found');
  return r.property_id as string;
}

managerRouter.get('/properties', wrap(async (req, res) => {
  const rows = (await q(`SELECT p.*, (SELECT count(*)::int FROM room_types rt WHERE rt.property_id=p.id) AS room_types FROM properties p
    WHERE $2 OR p.id IN (SELECT property_id FROM property_managers WHERE user_id=$1) ORDER BY p.name`, [req.actor!.id, req.actor!.role === 'admin'])).rows;
  ok(res, rows.map((p) => ({ id: p.id, name: p.name, slug: p.slug, city: p.city, country: p.country, destination: p.destination, status: p.status, propertyType: p.property_type, roomTypes: p.room_types, currency: p.currency.trim(), taxRate: p.tax_rate })));
}));

const propertySchema = z.object({
  name: z.string().trim().min(2).max(150), description: z.string().max(4000).default(''), destination: z.string().trim().min(2).max(100), city: z.string().trim().min(2).max(100), country: z.string().trim().min(2).max(100),
  address: z.string().max(300).default(''), propertyType: z.enum(['hotel', 'resort', 'apartment', 'hostel', 'villa']).default('hotel'), starRating: z.number().int().min(1).max(5).optional(),
  amenities: z.array(z.string().trim().min(1).max(40)).max(40).default([]), currency: z.enum(['USD', 'EUR', 'GBP', 'INR', 'JPY', 'AUD', 'CAD']).default('USD'),
  taxRate: z.number().min(0).max(0.5).default(0.1), timezone: z.string().max(60).default('UTC'),
});
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Math.random().toString(36).slice(2, 6);

managerRouter.post('/properties', wrap(async (req, res) => {
  const b = parse(propertySchema.strict(), req.body);
  try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); } catch { throw badRequest('Unknown timezone'); }
  const geo = await geocoder.geocode(`${b.city} ${b.destination}`).catch(() => null); // MOCK geocoder; failure is non-fatal
  const p = await tx(async (c) => {
    const row = (await q(`INSERT INTO properties(name,slug,description,destination,city,country,address,lat,lng,property_type,star_rating,amenities,currency,tax_rate,timezone)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`, [b.name, slugify(b.name), b.description, b.destination, b.city, b.country, b.address, geo?.lat ?? null, geo?.lng ?? null, b.propertyType, b.starRating ?? null, b.amenities, b.currency, b.taxRate, b.timezone], c)).rows[0];
    if (req.actor!.role === 'property_manager') await q('INSERT INTO property_managers(user_id,property_id) VALUES ($1,$2)', [req.actor!.id, row.id], c);
    await q("INSERT INTO cancellation_policies(property_id,name,free_until_days,late_fee_percent) VALUES ($1,'Standard',2,50)", [row.id], c);
    await audit(c, req.actor!, 'property.created', 'property', row.id, { name: b.name }, req.requestId);
    return row;
  });
  ok(res, { id: p.id, slug: p.slug, name: p.name, geocoded: !!geo }, undefined, 201);
}));

managerRouter.patch('/properties/:id', wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await assertPropertyAccess(req.actor!, id);
  const b = parse(propertySchema.partial().extend({ status: z.enum(['active', 'inactive']).optional() }).strict(), req.body);
  const map: Record<string, string> = { name: 'name', description: 'description', destination: 'destination', city: 'city', country: 'country', address: 'address', propertyType: 'property_type', starRating: 'star_rating', amenities: 'amenities', taxRate: 'tax_rate', timezone: 'timezone', status: 'status' };
  const sets: string[] = [], vals: unknown[] = [id];
  for (const [k, col] of Object.entries(map)) if ((b as any)[k] !== undefined) { vals.push((b as any)[k]); sets.push(`${col}=$${vals.length}`); }
  if (!sets.length) throw badRequest('Nothing to update');
  await q(`UPDATE properties SET ${sets.join(',')} WHERE id=$1`, vals);
  await audit(pool, req.actor!, 'property.updated', 'property', id, { fields: Object.keys(b) }, req.requestId);
  ok(res, { updated: true });
}));

managerRouter.put('/properties/:id/cancellation-policy', wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await assertPropertyAccess(req.actor!, id);
  const b = parse(z.object({ name: z.string().max(80).default('Custom'), freeUntilDays: z.number().int().min(0).max(60), lateFeePercent: z.number().min(0).max(100), noshowFeePercent: z.number().min(0).max(100).default(100) }).strict(), req.body);
  await q(`INSERT INTO cancellation_policies(property_id,name,free_until_days,late_fee_percent,noshow_fee_percent) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (property_id) DO UPDATE SET name=$2, free_until_days=$3, late_fee_percent=$4, noshow_fee_percent=$5`, [id, b.name, b.freeUntilDays, b.lateFeePercent, b.noshowFeePercent]);
  await audit(pool, req.actor!, 'policy.updated', 'property', id, b, req.requestId);
  ok(res, { updated: true });
}));

managerRouter.get('/properties/:id/rooms', wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await assertPropertyAccess(req.actor!, id);
  const rooms = (await q('SELECT * FROM room_types WHERE property_id=$1 ORDER BY name', [id])).rows;
  const plans = (await q('SELECT rp.*, COALESCE((SELECT json_agg(sr ORDER BY sr.start_date) FROM seasonal_rules sr WHERE sr.rate_plan_id=rp.id),\'[]\') AS seasons FROM rate_plans rp WHERE rp.room_type_id = ANY($1) ORDER BY rp.base_rate', [rooms.map((r) => r.id)])).rows;
  ok(res, rooms.map((r) => ({ id: r.id, name: r.name, description: r.description, bedType: r.bed_type, baseOccupancy: r.base_occupancy, maxOccupancy: r.max_occupancy, totalUnits: r.total_units, status: r.status,
    ratePlans: plans.filter((p) => p.room_type_id === r.id).map((p) => ({ id: p.id, name: p.name, baseRate: p.base_rate, extraAdultFee: p.extra_adult_fee, childFee: p.child_fee, discountPercent: p.discount_percent, refundable: p.refundable, breakfast: p.breakfast, status: p.status, seasons: p.seasons })) })));
}));

const roomSchema = z.object({ name: z.string().trim().min(2).max(100), description: z.string().max(1000).default(''), bedType: z.string().max(30).default('queen'), baseOccupancy: z.number().int().min(1).max(10).default(2), maxOccupancy: z.number().int().min(1).max(12).default(2), totalUnits: z.number().int().min(0).max(500) });
managerRouter.post('/properties/:id/rooms', wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await assertPropertyAccess(req.actor!, id);
  const b = parse(roomSchema.strict().refine((r) => r.maxOccupancy >= r.baseOccupancy, 'maxOccupancy must be >= baseOccupancy'), req.body);
  const r = (await q('INSERT INTO room_types(property_id,name,description,bed_type,base_occupancy,max_occupancy,total_units) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [id, b.name, b.description, b.bedType, b.baseOccupancy, b.maxOccupancy, b.totalUnits])).rows[0];
  await audit(pool, req.actor!, 'room_type.created', 'room_type', r.id, { name: b.name }, req.requestId);
  ok(res, { id: r.id }, undefined, 201);
}));

/** Inventory: set total units for a date range. Never lets total drop below what is already held/booked. */
managerRouter.put('/rooms/:roomTypeId/inventory', wrap(async (req, res) => {
  const roomTypeId = parse(uuid, req.params.roomTypeId); await assertPropertyAccess(req.actor!, await propertyOfRoom(roomTypeId));
  const b = parse(z.object({ startDate: isoDate, endDate: isoDate, totalUnits: z.number().int().min(0).max(500) }).strict(), req.body);
  const days = (parseDate(b.endDate).getTime() - parseDate(b.startDate).getTime()) / 86400000 + 1;
  if (days < 1 || days > 366) throw badRequest('Range must be 1-366 days (endDate inclusive)');
  if (b.startDate < todayUtc()) throw badRequest('Cannot edit inventory in the past');
  await tx(async (c) => {
    await q('SELECT 1 FROM inventory WHERE room_type_id=$1 AND date BETWEEN $2 AND $3 ORDER BY date FOR UPDATE', [roomTypeId, b.startDate, b.endDate], c);
    const bad = await q('SELECT date, held_units+booked_units AS used FROM inventory WHERE room_type_id=$1 AND date BETWEEN $2 AND $3 AND held_units+booked_units > $4 LIMIT 5', [roomTypeId, b.startDate, b.endDate, b.totalUnits], c);
    if (bad.rowCount) throw conflict('inventory_in_use', 'Cannot reduce below units already held or booked', bad.rows);
    await q(`INSERT INTO inventory(room_type_id,date,total_units) SELECT $1, d::date, $4 FROM generate_series($2::date,$3::date,'1 day') d ON CONFLICT (room_type_id,date) DO UPDATE SET total_units=$4`, [roomTypeId, b.startDate, b.endDate, b.totalUnits], c);
    await audit(c, req.actor!, 'inventory.updated', 'room_type', roomTypeId, b, req.requestId);
  });
  ok(res, { updatedDays: days });
}));

managerRouter.get('/rooms/:roomTypeId/inventory', wrap(async (req, res) => {
  const roomTypeId = parse(uuid, req.params.roomTypeId); await assertPropertyAccess(req.actor!, await propertyOfRoom(roomTypeId));
  const b = parse(z.object({ from: isoDate, to: isoDate }), req.query);
  const rows = (await q('SELECT date,total_units,held_units,booked_units FROM inventory WHERE room_type_id=$1 AND date BETWEEN $2 AND $3 ORDER BY date LIMIT 400', [roomTypeId, b.from, b.to])).rows;
  ok(res, rows.map((r) => ({ date: r.date, total: r.total_units, held: r.held_units, booked: r.booked_units, available: r.total_units - r.held_units - r.booked_units })));
}));

const ratePlanSchema = z.object({ name: z.string().trim().min(2).max(100), baseRate: z.number().positive().max(100000), extraAdultFee: z.number().min(0).default(0), childFee: z.number().min(0).default(0), discountPercent: z.number().min(0).max(90).default(0), refundable: z.boolean().default(true), breakfast: z.boolean().default(false) });
managerRouter.post('/rooms/:roomTypeId/rate-plans', wrap(async (req, res) => {
  const roomTypeId = parse(uuid, req.params.roomTypeId); await assertPropertyAccess(req.actor!, await propertyOfRoom(roomTypeId));
  const b = parse(ratePlanSchema.strict(), req.body);
  const r = (await q('INSERT INTO rate_plans(room_type_id,name,base_rate,extra_adult_fee,child_fee,discount_percent,refundable,breakfast) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [roomTypeId, b.name, b.baseRate.toFixed(2), b.extraAdultFee.toFixed(2), b.childFee.toFixed(2), b.discountPercent, b.refundable, b.breakfast])).rows[0];
  await audit(pool, req.actor!, 'rate_plan.created', 'rate_plan', r.id, b, req.requestId);
  ok(res, { id: r.id }, undefined, 201);
}));
async function planAccess(actor: Actor, planId: string) {
  const r = (await q('SELECT rt.property_id FROM rate_plans rp JOIN room_types rt ON rt.id=rp.room_type_id WHERE rp.id=$1', [planId])).rows[0];
  if (!r) throw notFound('Rate plan not found');
  await assertPropertyAccess(actor, r.property_id);
}
managerRouter.patch('/rate-plans/:id', wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await planAccess(req.actor!, id);
  const b = parse(ratePlanSchema.partial().extend({ status: z.enum(['active', 'inactive']).optional() }).strict(), req.body);
  const map: Record<string, string> = { name: 'name', baseRate: 'base_rate', extraAdultFee: 'extra_adult_fee', childFee: 'child_fee', discountPercent: 'discount_percent', refundable: 'refundable', breakfast: 'breakfast', status: 'status' };
  const sets: string[] = [], vals: unknown[] = [id];
  for (const [k, col] of Object.entries(map)) if ((b as any)[k] !== undefined) { const v = (b as any)[k]; vals.push(typeof v === 'number' && /rate|fee/i.test(k) ? v.toFixed(2) : v); sets.push(`${col}=$${vals.length}`); }
  if (!sets.length) throw badRequest('Nothing to update');
  await q(`UPDATE rate_plans SET ${sets.join(',')} WHERE id=$1`, vals);
  await audit(pool, req.actor!, 'rate_plan.updated', 'rate_plan', id, b, req.requestId);
  ok(res, { updated: true });
}));
managerRouter.post('/rate-plans/:id/seasons', wrap(async (req, res) => {
  const id = parse(uuid, req.params.id); await planAccess(req.actor!, id);
  const b = parse(z.object({ name: z.string().trim().min(2).max(60), startDate: isoDate, endDate: isoDate, multiplier: z.number().min(0.1).max(5) }).strict().refine((s) => s.endDate >= s.startDate, 'endDate before startDate'), req.body);
  const r = (await q('INSERT INTO seasonal_rules(rate_plan_id,name,start_date,end_date,multiplier) VALUES ($1,$2,$3,$4,$5) RETURNING id', [id, b.name, b.startDate, b.endDate, b.multiplier])).rows[0];
  await audit(pool, req.actor!, 'season.created', 'rate_plan', id, b, req.requestId);
  ok(res, { id: r.id }, undefined, 201);
}));
managerRouter.delete('/seasons/:id', wrap(async (req, res) => {
  const s = (await q('SELECT rate_plan_id FROM seasonal_rules WHERE id=$1', [parse(uuid, req.params.id)])).rows[0];
  if (!s) throw notFound(); await planAccess(req.actor!, s.rate_plan_id);
  await q('DELETE FROM seasonal_rules WHERE id=$1', [req.params.id]); ok(res, { deleted: true });
}));

managerRouter.get('/reservations', wrap(async (req, res) => {
  const b = parse(pageSchema.extend({ propertyId: uuid.optional(), status: z.string().max(30).optional(), q: z.string().max(60).optional() }), req.query);
  if (b.propertyId) await assertPropertyAccess(req.actor!, b.propertyId);
  const where = [req.actor!.role === 'admin' ? 'true' : 'r.property_id IN (SELECT property_id FROM property_managers WHERE user_id=$1)'], vals: unknown[] = [req.actor!.id];
  if (b.propertyId) { vals.push(b.propertyId); where.push(`r.property_id=$${vals.length}`); }
  if (b.status) { vals.push(b.status); where.push(`r.status=$${vals.length}`); }
  if (b.q) { vals.push(`%${b.q}%`); where.push(`(r.reference ILIKE $${vals.length} OR EXISTS (SELECT 1 FROM reservation_guests g WHERE g.reservation_id=r.id AND g.full_name ILIKE $${vals.length}))`); }
  const total = (await q(`SELECT count(*)::int n FROM reservations r WHERE ${where.join(' AND ')}`, vals)).rows[0].n;
  vals.push(b.pageSize, (b.page - 1) * b.pageSize);
  const rows = (await q(`SELECT r.* FROM reservations r WHERE ${where.join(' AND ')} ORDER BY r.check_in DESC LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals)).rows;
  ok(res, await reservationViews(rows, req.actor!), { page: b.page, pageSize: b.pageSize, total });
}));

managerRouter.get('/dashboard', wrap(async (req, res) => {
  const pid = req.query.propertyId ? parse(uuid, req.query.propertyId) : null;
  if (pid) await assertPropertyAccess(req.actor!, pid);
  const scope = `(${req.actor!.role === 'admin' ? 'true' : 'r.property_id IN (SELECT property_id FROM property_managers WHERE user_id=$1)'}) AND ($2::uuid IS NULL OR r.property_id=$2)`;
  const stats = (await q(`SELECT count(*) FILTER (WHERE status='confirmed')::int AS confirmed, count(*) FILTER (WHERE status IN ('cancelled','refund_pending','refunded','partially_refunded'))::int AS cancelled,
      COALESCE(sum(total_amount) FILTER (WHERE status IN ('confirmed','partially_refunded')),0) AS revenue,
      count(*) FILTER (WHERE status='confirmed' AND check_in = current_date)::int AS arrivals_today,
      count(*) FILTER (WHERE status='confirmed' AND check_in > current_date AND check_in <= current_date + 7)::int AS arrivals_week
    FROM reservations r WHERE ${scope}`, [req.actor!.id, pid])).rows[0];
  const occ = (await q(`SELECT COALESCE(sum(i.booked_units),0)::int booked, COALESCE(sum(i.total_units),0)::int total FROM inventory i JOIN room_types rt ON rt.id=i.room_type_id
    WHERE i.date >= current_date AND i.date < current_date + 30 AND ($3 OR rt.property_id IN (SELECT property_id FROM property_managers WHERE user_id=$1)) AND ($2::uuid IS NULL OR rt.property_id=$2)`, [req.actor!.id, pid, req.actor!.role === 'admin'])).rows[0];
  ok(res, { confirmedBookings: stats.confirmed, cancelledBookings: stats.cancelled, revenue: stats.revenue, arrivalsToday: stats.arrivals_today, arrivalsNext7Days: stats.arrivals_week, occupancyNext30DaysPct: occ.total ? Math.round((1000 * occ.booked) / occ.total) / 10 : 0 });
}));

// =====================================================================  SUPPORT
export const supportRouter = Router();
supportRouter.use(authenticate, requirePerm('support:manage', 'admin:all'));

supportRouter.get('/bookings', wrap(async (req, res) => {
  const b = parse(pageSchema.extend({ reference: z.string().max(20).optional(), q: z.string().min(2).max(80).optional(), status: z.string().max(30).optional() }), req.query);
  if (!b.reference && !b.q) throw badRequest('Provide reference or q (guest name / email)');
  const where: string[] = [], vals: unknown[] = [];
  if (b.reference) { vals.push(b.reference.toUpperCase()); where.push(`r.reference=$${vals.length}`); }
  if (b.q) { vals.push(`%${b.q}%`); where.push(`(EXISTS (SELECT 1 FROM reservation_guests g WHERE g.reservation_id=r.id AND (g.full_name ILIKE $${vals.length} OR g.email ILIKE $${vals.length})) OR EXISTS (SELECT 1 FROM users u WHERE u.id=r.user_id AND u.email ILIKE $${vals.length}))`); }
  if (b.status) { vals.push(b.status); where.push(`r.status=$${vals.length}`); }
  vals.push(b.pageSize, (b.page - 1) * b.pageSize);
  const rows = (await q(`SELECT r.* FROM reservations r WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals)).rows;
  await audit(pool, req.actor!, 'support.lookup', 'reservation', null, { reference: b.reference, hasQuery: !!b.q, results: rows.length }, req.requestId);
  ok(res, await reservationViews(rows, req.actor!)); // viewer=support => masked emails
}));

supportRouter.post('/requests', wrap(async (req, res) => {
  const b = parse(z.object({ reservationId: uuid, subject: z.string().trim().min(3).max(200), notes: z.string().max(2000).default('') }).strict(), req.body);
  const r = (await q('SELECT id,user_id FROM reservations WHERE id=$1', [b.reservationId])).rows[0];
  if (!r) throw notFound('Reservation not found');
  const row = (await q('INSERT INTO support_requests(reservation_id,user_id,agent_id,subject,notes,status) VALUES ($1,$2,$3,$4,$5,\'in_progress\') RETURNING id', [r.id, r.user_id, req.actor!.id, b.subject, b.notes])).rows[0];
  await audit(pool, req.actor!, 'support.request_created', 'support_request', row.id, { reservationId: r.id }, req.requestId);
  ok(res, { id: row.id }, undefined, 201);
}));
supportRouter.get('/requests', wrap(async (req, res) => {
  const rows = (await q(`SELECT s.id,s.subject,s.status,s.notes,s.created_at,r.reference FROM support_requests s LEFT JOIN reservations r ON r.id=s.reservation_id ORDER BY s.created_at DESC LIMIT 100`)).rows;
  ok(res, rows.map((s) => ({ id: s.id, subject: s.subject, status: s.status, notes: s.notes, reference: s.reference, createdAt: s.created_at })));
}));
supportRouter.patch('/requests/:id', wrap(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['open', 'in_progress', 'resolved']).optional(), notes: z.string().max(2000).optional() }).strict(), req.body);
  const r = await q('UPDATE support_requests SET status=COALESCE($2,status), notes=COALESCE($3,notes) WHERE id=$1', [parse(uuid, req.params.id), b.status ?? null, b.notes ?? null]);
  if (!r.rowCount) throw notFound(); ok(res, { updated: true });
}));

// =====================================================================  ADMIN
export const adminRouter = Router();
adminRouter.use(authenticate, requireRole('admin'));

adminRouter.get('/users', wrap(async (req, res) => {
  const b = parse(pageSchema.extend({ q: z.string().max(80).optional(), role: z.string().max(30).optional() }), req.query);
  const where = ['true'], vals: unknown[] = [];
  if (b.q) { vals.push(`%${b.q}%`); where.push(`(email ILIKE $${vals.length} OR full_name ILIKE $${vals.length})`); }
  if (b.role) { vals.push(b.role); where.push(`role=$${vals.length}`); }
  const total = (await q(`SELECT count(*)::int n FROM users WHERE ${where.join(' AND ')}`, vals)).rows[0].n;
  vals.push(b.pageSize, (b.page - 1) * b.pageSize);
  const rows = (await q(`SELECT id,email,full_name,role,status,created_at FROM users WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals)).rows;
  ok(res, rows.map((u) => ({ id: u.id, email: u.email, fullName: u.full_name, role: u.role, status: u.status, createdAt: u.created_at })), { page: b.page, pageSize: b.pageSize, total });
}));
adminRouter.patch('/users/:id', wrap(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ role: z.enum(['traveler', 'property_manager', 'support_agent', 'admin']).optional(), status: z.enum(['active', 'suspended']).optional() }).strict(), req.body);
  if (id === req.actor!.id) throw badRequest('You cannot change your own role or status');
  await tx(async (c) => {
    const r = await q('UPDATE users SET role=COALESCE($2,role), status=COALESCE($3,status) WHERE id=$1 RETURNING id', [id, b.role ?? null, b.status ?? null], c);
    if (!r.rowCount) throw notFound('User not found');
    if (b.status === 'suspended') await q('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id], c);
    await audit(c, req.actor!, 'user.updated', 'user', id, b, req.requestId);
  });
  ok(res, { updated: true });
}));
adminRouter.post('/property-managers', wrap(async (req, res) => {
  const b = parse(z.object({ userId: uuid, propertyId: uuid }).strict(), req.body);
  const u = (await q('SELECT role FROM users WHERE id=$1', [b.userId])).rows[0];
  if (!u) throw notFound('User not found');
  if (u.role !== 'property_manager') throw badRequest('User must have the property_manager role');
  await q('INSERT INTO property_managers(user_id,property_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [b.userId, b.propertyId]);
  await audit(pool, req.actor!, 'property_manager.assigned', 'property', b.propertyId, { userId: b.userId }, req.requestId);
  ok(res, { assigned: true }, undefined, 201);
}));

adminRouter.get('/analytics', wrap(async (req, res) => {
  const t = (await q(`SELECT (SELECT count(*)::int FROM users) users, (SELECT count(*)::int FROM properties WHERE status='active') properties,
    count(*) FILTER (WHERE status='confirmed')::int confirmed, count(*)::int total_reservations, COALESCE(sum(total_amount) FILTER (WHERE status IN ('confirmed','partially_refunded')),0) gross_revenue,
    count(*) FILTER (WHERE status IN ('cancelled','refund_pending','refunded','partially_refunded'))::int cancelled FROM reservations`)).rows[0];
  const rows = (await q(`SELECT p.destination, (SELECT min(rp.base_rate) FROM rate_plans rp JOIN room_types rt ON rt.id=rp.room_type_id WHERE rt.property_id=p.id) AS from_price, p.rating::float AS rating,
      COALESCE((SELECT sum(i.booked_units) FROM inventory i JOIN room_types rt ON rt.id=i.room_type_id WHERE rt.property_id=p.id AND i.date >= current_date AND i.date < current_date+30),0)::int AS room_nights_booked,
      COALESCE((SELECT sum(i.total_units) FROM inventory i JOIN room_types rt ON rt.id=i.room_type_id WHERE rt.property_id=p.id AND i.date >= current_date AND i.date < current_date+30),0)::int AS room_nights_available,
      (SELECT count(*)::int FROM reservations r WHERE r.property_id=p.id AND r.status='confirmed') AS bookings FROM properties p WHERE p.status='active'`)).rows.filter((r) => r.from_price);
  let destinations: unknown = [];
  try { destinations = (await postJson<any>(`${config.searchUrl}/v1/analytics/destinations`, { rows }, { name: 'Search service', requestId: req.requestId })).destinations; } catch { destinations = []; }
  ok(res, { totals: { users: t.users, activeProperties: t.properties, confirmedBookings: t.confirmed, totalReservations: t.total_reservations, cancelledBookings: t.cancelled, grossRevenue: t.gross_revenue }, destinations });
}));

adminRouter.get('/audit-logs', wrap(async (req, res) => {
  const b = parse(pageSchema.extend({ entityType: z.string().max(40).optional(), action: z.string().max(60).optional() }), req.query);
  const where = ['true'], vals: unknown[] = [];
  if (b.entityType) { vals.push(b.entityType); where.push(`entity_type=$${vals.length}`); }
  if (b.action) { vals.push(b.action + '%'); where.push(`action LIKE $${vals.length}`); }
  const total = (await q(`SELECT count(*)::int n FROM audit_logs WHERE ${where.join(' AND ')}`, vals)).rows[0].n;
  vals.push(b.pageSize, (b.page - 1) * b.pageSize);
  const rows = (await q(`SELECT * FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals)).rows;
  ok(res, rows.map((a) => ({ id: a.id, actorRole: a.actor_role, action: a.action, entityType: a.entity_type, entityId: a.entity_id, details: a.details, requestId: a.request_id, at: a.created_at })), { page: b.page, pageSize: b.pageSize, total });
}));

adminRouter.get('/payments', wrap(async (req, res) => {
  const b = parse(pageSchema.extend({ status: z.string().max(20).optional() }), req.query);
  const vals: unknown[] = [], where = ['true'];
  if (b.status) { vals.push(b.status); where.push(`p.status=$${vals.length}`); }
  vals.push(b.pageSize, (b.page - 1) * b.pageSize);
  const rows = (await q(`SELECT p.id,p.status,p.amount,p.currency,p.failure_reason,p.created_at,r.reference,r.status AS reservation_status FROM payments p JOIN reservations r ON r.id=p.reservation_id WHERE ${where.join(' AND ')} ORDER BY p.created_at DESC LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals)).rows;
  const mism = (await q('SELECT * FROM provider_reconciliation WHERE mismatch ORDER BY id DESC LIMIT 50')).rows;
  ok(res, { payments: rows.map((p) => ({ id: p.id, status: p.status, amount: p.amount, currency: p.currency.trim(), failureReason: p.failure_reason, reference: p.reference, reservationStatus: p.reservation_status, createdAt: p.created_at })), reconciliationMismatches: mism });
}));
adminRouter.post('/reconcile', wrap(async (req, res) => ok(res, await reconcileProviders(req.actor!))));
adminRouter.get('/jobs', wrap(async (req, res) => {
  const rows = (await q("SELECT id,type,status,attempts,max_attempts,last_error,run_at,created_at FROM jobs WHERE status IN ('dead','failed') ORDER BY id DESC LIMIT 100")).rows;
  ok(res, { jobs: rows, stats: await drainStats() });
}));
adminRouter.post('/jobs/:id/requeue', wrap(async (req, res) => {
  const r = await q("UPDATE jobs SET status='queued', attempts=0, run_at=now(), last_error=NULL WHERE id=$1 AND status IN ('dead','failed')", [Number(req.params.id)]);
  if (!r.rowCount) throw notFound('Job not found or not failed');
  await audit(pool, req.actor!, 'job.requeued', 'job', req.params.id, {}, req.requestId);
  ok(res, { requeued: true });
}));
adminRouter.post('/reservations/:id/retry-refund', wrap(async (req, res) => { await retryRefund(req.actor!, parse(uuid, req.params.id)); ok(res, { requeued: true }); }));
adminRouter.get('/system', wrap(async (_req, res) => {
  const probe = async (url: string) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(1500) }); return r.ok ? 'up' : 'degraded'; } catch { return 'down'; } };
  const db = await q('SELECT 1').then(() => 'up').catch(() => 'down');
  ok(res, { database: db, pricingService: await probe(`${config.pricingUrl}/health`), searchService: await probe(`${config.searchUrl}/health`), holdTtlSeconds: config.holdTtlSeconds, permissions: PERMISSIONS, env: config.env, jobs: await drainStats() });
}));

void AppError; void addDays; void nightsBetween; void maskEmail;

import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool, q } from '../src/db.js';
import { DEMO_PASSWORD, seed } from '../src/seed.js';
import { addDays, todayUtc } from '../src/lib/dates.js';
import { drain } from '../src/lib/jobs.js';
import '../src/modules/booking.js';
import '../src/modules/notify.js';
import { resetBreakers } from '../src/lib/http.js';
import { sandboxControls } from '../src/integrations/payment.js';
import { emailControls } from '../src/integrations/misc.js';
import { signWebhook } from '../src/integrations/payment.js';

export const app = createApp();
export const api = () => request(app);
export { pool, q, drain, signWebhook };

export type Seeded = Awaited<ReturnType<typeof seed>>;

export async function freshDb(): Promise<Seeded> {
  resetBreakers(); sandboxControls.outage = false; sandboxControls.refundOutage = false; emailControls.fail = false;
  return seed({ days: 90 });
}

const tokens = new Map<string, string>();
export async function login(email: string): Promise<string> {
  const r = await api().post('/api/v1/auth/login').send({ email, password: DEMO_PASSWORD });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status}`);
  return r.body.data.accessToken as string;
}
export async function tokenFor(key: 'admin' | 'support' | 'manager' | 'manager2' | 'traveler' | 'traveler2'): Promise<string> {
  const k = `${key}`;
  if (!tokens.has(k)) tokens.set(k, await login(`${key}@tripsphere.test`));
  return tokens.get(k)!;
}
export const clearTokens = () => tokens.clear();
export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

export const day = (n: number) => addDays(todayUtc(), n);

/** Creates an isolated room type with exact capacity so tests control scarcity. Returns ids. */
export async function makeRoom(propertySlug: string, units: number, rate = '100.00', opts: { maxOcc?: number; refundable?: boolean } = {}) {
  const p = (await q('SELECT id FROM properties WHERE slug=$1', [propertySlug])).rows[0];
  const rt = (await q("INSERT INTO room_types(property_id,name,base_occupancy,max_occupancy,total_units) VALUES ($1,$2,2,$3,$4) RETURNING id", [p.id, 'Test Room ' + Math.random().toString(36).slice(2, 6), opts.maxOcc ?? 3, units])).rows[0];
  const rp = (await q("INSERT INTO rate_plans(room_type_id,name,base_rate,refundable) VALUES ($1,'Test Plan',$2,$3) RETURNING id", [rt.id, rate, opts.refundable ?? true])).rows[0];
  await q("INSERT INTO inventory(room_type_id,date,total_units) SELECT $1, d::date, $2 FROM generate_series($3::date, $4::date,'1 day') d", [rt.id, units, todayUtc(), day(80)]);
  return { propertyId: p.id as string, roomTypeId: rt.id as string, ratePlanId: rp.id as string };
}

export async function holdFor(token: string, room: { roomTypeId: string; ratePlanId: string }, checkIn: number, checkOut: number, extra: object = {}, idem?: string) {
  const req = api().post('/api/v1/holds').set(auth(token));
  if (idem) req.set('Idempotency-Key', idem);
  return req.send({ roomTypeId: room.roomTypeId, ratePlanId: room.ratePlanId, checkIn: day(checkIn), checkOut: day(checkOut), units: 1, adults: 2, children: 0, ...extra });
}

export async function reserve(token: string, holdId: string, name = 'Guest One') {
  return api().post('/api/v1/reservations').set(auth(token)).send({ holdId, guests: [{ fullName: name, email: 'guest@example.test' }] });
}
export async function pay(token: string, reservationId: string, payToken = 'tok_success', key = 'idem-' + Math.random().toString(36).slice(2, 12)) {
  return api().post(`/api/v1/reservations/${reservationId}/payments`).set(auth(token)).set('Idempotency-Key', key).send({ paymentToken: payToken });
}
/** hold -> reservation -> pay, returns the reservation id */
export async function book(token: string, room: { roomTypeId: string; ratePlanId: string }, ci: number, co: number, payToken = 'tok_success') {
  const h = await holdFor(token, room, ci, co);
  if (h.status !== 201) throw new Error('hold failed ' + JSON.stringify(h.body));
  const r = await reserve(token, h.body.data.id);
  const p = await pay(token, r.body.data.id, payToken);
  return { holdId: h.body.data.id as string, reservationId: r.body.data.id as string, pay: p };
}

/** Global invariant: inventory counters always equal what active holds + confirmed reservations account for. */
export async function assertInventoryConsistent() {
  const over = await q('SELECT 1 FROM inventory WHERE held_units + booked_units > total_units OR held_units < 0 OR booked_units < 0');
  if (over.rowCount) throw new Error('inventory invariant violated: overbooked or negative row');
  const drift = await q(`
    WITH exp AS (
      SELECT h.room_type_id, d::date AS date,
        SUM(CASE WHEN h.status='active' THEN h.units ELSE 0 END)::int AS held,
        SUM(CASE WHEN h.status='converted' AND r.status IN ('confirmed') THEN h.units ELSE 0 END)::int AS booked
      FROM inventory_holds h LEFT JOIN reservations r ON r.hold_id=h.id
      CROSS JOIN LATERAL generate_series(h.check_in, h.check_out - 1, '1 day') d GROUP BY 1,2)
    SELECT i.room_type_id, i.date, i.held_units, i.booked_units, COALESCE(e.held,0) AS exp_held, COALESCE(e.booked,0) AS exp_booked
    FROM inventory i LEFT JOIN exp e ON e.room_type_id=i.room_type_id AND e.date=i.date
    WHERE i.held_units <> COALESCE(e.held,0) OR i.booked_units <> COALESCE(e.booked,0) LIMIT 5`);
  if (drift.rowCount) throw new Error('inventory drift: ' + JSON.stringify(drift.rows));
}

// Performance & query-plan evidence. Requires the stack running (scripts/dev.ps1). Usage: npx tsx apps/booking-api/scripts/perf.ts
// Writes evidence/assessment-02-backend/performance.txt, assessment-03-database/explain-analyze.txt, assessment-07-consistency/contention-benchmark.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { pool, q } from '../src/db.js';
import { signAccess } from '../src/http/auth.js';
import { addDays, todayUtc } from '../src/lib/dates.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = (f: string, text: string) => { const p = path.join(root, 'evidence', f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); console.log('wrote', f); };
const API = process.env.API ?? 'http://127.0.0.1:4000/api/v1';
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
async function timed(n: number, conc: number, fn: (i: number) => Promise<number>) {
  const lat: number[] = [], codes: Record<number, number> = {}; let next = 0; const t0 = performance.now();
  await Promise.all(Array.from({ length: conc }, async () => { while (next < n) { const i = next++; const s = performance.now(); const c = await fn(i); lat.push(performance.now() - s); codes[c] = (codes[c] ?? 0) + 1; } }));
  const wall = (performance.now() - t0) / 1000;
  return { n, conc, wall_s: +wall.toFixed(2), rps: +(n / wall).toFixed(1), p50_ms: +pct(lat, 50).toFixed(1), p95_ms: +pct(lat, 95).toFixed(1), max_ms: +Math.max(...lat).toFixed(1), codes };
}

const header = `TripSphere performance evidence — generated ${new Date().toISOString()}\nMachine: ${process.platform} node ${process.version}; API ${API}; PostgreSQL local; synthetic data. Numbers are indicative for this laptop, not a capacity claim.\n\n`;

// ---------- 1. API latency
const ci = addDays(todayUtc(), 30), co = addDays(todayUtc(), 33);
let rep = header + '== HTTP latency (real network calls to the running API) ==\n';
const search = await timed(200, 10, async (i) => (await fetch(`${API}/properties?destination=${['goa', 'lisbon', 'bali', ''][i % 4]}&checkIn=${ci}&checkOut=${co}&guests=2`)).status);
rep += `GET /properties (search + availability + ranking via FastAPI): ${JSON.stringify(search)}\n`;
const detail = await timed(100, 5, async () => (await fetch(`${API}/properties/azure-cove-resort?checkIn=${ci}&checkOut=${co}&guests=2`)).status);
rep += `GET /properties/:slug (details + 6 exact decimal quotes via pricing service): ${JSON.stringify(detail)}\n`;
const avail = await timed(200, 10, async () => (await fetch(`${API}/properties/azure-cove-resort/availability?from=${ci}&to=${addDays(ci, 30)}`)).status);
rep += `GET /properties/:slug/availability (31 days): ${JSON.stringify(avail)}\n`;

// ---------- 2. Booking write path + contention
const hash = await bcrypt.hash('x', 4);
const mkUsers = async (n: number) => { const t: string[] = []; for (let i = 0; i < n; i++) { const u = (await q("INSERT INTO users(email,password_hash,full_name,role) VALUES ($1,$2,'Perf User','traveler') RETURNING id", [`perf${Date.now()}${i}@t.test`, hash])).rows[0]; t.push(signAccess({ id: u.id, role: 'traveler' })); } return t; };
const prop = (await q("SELECT id FROM properties WHERE slug='casa-do-tejo'")).rows[0];
const mkRoom = async (units: number) => {
  const rt = (await q("INSERT INTO room_types(property_id,name,max_occupancy,total_units) VALUES ($1,'Perf Room',3,$2) RETURNING id", [prop.id, units])).rows[0];
  const rp = (await q("INSERT INTO rate_plans(room_type_id,name,base_rate) VALUES ($1,'Perf',100) RETURNING id", [rt.id])).rows[0];
  await q("INSERT INTO inventory(room_type_id,date,total_units) SELECT $1,d::date,$2 FROM generate_series($3::date,$4::date,'1 day') d", [rt.id, units, todayUtc(), addDays(todayUtc(), 60)]);
  return { rt: rt.id as string, rp: rp.id as string };
};
const hold = (tok: string, r: { rt: string; rp: string }, a: number, b: number) => fetch(`${API}/holds`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: JSON.stringify({ roomTypeId: r.rt, ratePlanId: r.rp, checkIn: addDays(todayUtc(), a), checkOut: addDays(todayUtc(), b), units: 1, adults: 2, children: 0 }) });

const big = await mkRoom(500); const users = await mkUsers(150);
const holds = await timed(150, 15, async (i) => (await hold(users[i], big, 10 + (i % 20), 12 + (i % 20))).status);
rep += `\n== Booking write path ==\nPOST /holds (distinct users, spread over 20 start dates, capacity ample): ${JSON.stringify(holds)}\n`;

const scarce = await mkRoom(20); const cu = await mkUsers(120);
const t0 = performance.now(); const codes: Record<number, number> = {};
await Promise.all(cu.map(async (t) => { const r = await hold(t, scarce, 40, 43); codes[r.status] = (codes[r.status] ?? 0) + 1; }));
const ms = performance.now() - t0;
const row = (await q('SELECT total_units, held_units, booked_units FROM inventory WHERE room_type_id=$1 AND date=$2', [scarce.rt, addDays(todayUtc(), 41)])).rows[0];
const bad = (await q('SELECT count(*)::int n FROM inventory WHERE room_type_id=$1 AND held_units > total_units', [scarce.rt])).rows[0].n;
const cont = `CONTENTION BENCHMARK — 120 concurrent users, same 3 nights, room with exactly 20 units\nresult codes: ${JSON.stringify(codes)}\nwall time: ${ms.toFixed(0)} ms (${(120 / (ms / 1000)).toFixed(0)} requests/s)\nmiddle night row: ${JSON.stringify(row)}\nrows with held_units > total_units: ${bad}\nVERDICT: ${codes[201] === 20 && row.held_units === 20 && bad === 0 ? 'PASS — exactly 20 holds granted, 100 rejected with 409, no overbooking' : 'FAIL'}\n`;
out('assessment-07-consistency/contention-benchmark.txt', header + cont);
rep += '\n' + cont;
out('assessment-02-backend/performance.txt', rep);

// ---------- 3. Query plans at scale (scratch tables; the live tables hold only a few thousand rows)
await q('DROP TABLE IF EXISTS perf_inventory');
await q('CREATE TABLE perf_inventory (LIKE inventory INCLUDING ALL)');
await q(`WITH rooms AS (SELECT gen_random_uuid() AS id FROM generate_series(1,2000)) INSERT INTO perf_inventory SELECT rooms.id, d::date, 10, (random()*3)::int, (random()*3)::int FROM rooms CROSS JOIN generate_series(current_date, current_date+364, '1 day') d`);
await q('ANALYZE perf_inventory');
const plans: string[] = [`EXPLAIN (ANALYZE, BUFFERS) evidence — scratch table perf_inventory: ${(await q('SELECT count(*)::int n FROM perf_inventory')).rows[0].n} rows (2000 room types x 365 nights)\n`];
const room = (await q('SELECT room_type_id FROM perf_inventory LIMIT 1')).rows[0].room_type_id;
const explain = async (title: string, sql: string, params: unknown[]) => { const r = await q('EXPLAIN (ANALYZE, BUFFERS) ' + sql, params); plans.push(`--- ${title}\n${sql}\n${r.rows.map((x) => x['QUERY PLAN']).join('\n')}\n`); };
await explain('Availability read used by search/detail (PK range scan on (room_type_id,date))', 'SELECT room_type_id, date, GREATEST(total_units-held_units-booked_units,0) FROM perf_inventory WHERE room_type_id = ANY($1) AND date >= $2 AND date < $3', [[room], ci, co]);
await explain('Hold lock query (FOR UPDATE, ordered by date)', 'SELECT date FROM perf_inventory WHERE room_type_id=$1 AND date >= $2 AND date < $3 ORDER BY date FOR UPDATE', [room, ci, co]);
await explain('Guarded decrement (the UPDATE that enforces capacity)', 'UPDATE perf_inventory SET held_units = held_units + 1 WHERE room_type_id=$1 AND date >= $2 AND date < $3 AND total_units - held_units - booked_units >= 1', [room, ci, co]);
await q('DROP TABLE perf_inventory');
await explain('Traveler booking list (index reservations_user_idx)', 'SELECT * FROM reservations WHERE user_id=(SELECT id FROM users LIMIT 1) ORDER BY created_at DESC LIMIT 20', []);
await explain('Expired-hold sweep (partial index holds_active_expiry_idx)', "SELECT id FROM inventory_holds WHERE status='active' AND expires_at < now() ORDER BY expires_at LIMIT 100", []);
await explain('Job claim (partial index jobs_runnable_idx)', "SELECT id FROM jobs WHERE status IN ('queued','failed') AND run_at <= now() ORDER BY run_at, id LIMIT 1", []);
plans.push('NOTE: the last three run against the live dev DB which is small, so the planner may legitimately choose sequential scans; the first three demonstrate index use at realistic scale.\n');
out('assessment-03-database/explain-analyze.txt', plans.join('\n'));
await pool.end();

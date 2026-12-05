// Synthetic demo data only. Run: npm run seed  (resets all data)
import bcrypt from 'bcryptjs';
import { pool, q } from './db.js';
import { PERMISSIONS } from './lib/rbac.js';
import { addDays, todayUtc } from './lib/dates.js';
import { inventoryProvider } from './integrations/misc.js';

export const DEMO_PASSWORD = 'Passw0rd!demo';

const PROPS = [
  { name: 'Azure Cove Resort', dest: 'Goa', city: 'Goa', country: 'India', type: 'resort', stars: 5, rating: 9.1, reviews: 842, cur: 'INR', tax: 0.12, tz: 'Asia/Kolkata', lat: 15.4909, lng: 73.8278, am: ['wifi', 'pool', 'spa', 'beach', 'breakfast', 'parking'],
    desc: 'Beachfront resort with infinity pool, spa and sunset terrace.', rooms: [['Garden Room', 2, 3, 12, 8500], ['Ocean View Suite', 2, 4, 6, 15500], ['Family Villa', 4, 6, 3, 24000]] },
  { name: 'Casa do Tejo', dest: 'Lisbon', city: 'Lisbon', country: 'Portugal', type: 'hotel', stars: 4, rating: 8.7, reviews: 515, cur: 'EUR', tax: 0.06, tz: 'Europe/Lisbon', lat: 38.7139, lng: -9.1394, am: ['wifi', 'breakfast', 'bar', 'air-conditioning'],
    desc: 'Boutique hotel in Alfama with river views and tiled facades.', rooms: [['Classic Double', 2, 2, 10, 145], ['River Terrace Room', 2, 3, 5, 210]] },
  { name: 'Ubud Jungle Retreat', dest: 'Bali', city: 'Ubud', country: 'Indonesia', type: 'villa', stars: 5, rating: 9.4, reviews: 301, cur: 'USD', tax: 0.1, tz: 'Asia/Makassar', lat: -8.5069, lng: 115.2625, am: ['wifi', 'pool', 'spa', 'breakfast', 'yoga'],
    desc: 'Private pool villas surrounded by rice terraces and rainforest.', rooms: [['Pool Villa', 2, 3, 8, 220], ['Two-Bedroom Villa', 4, 5, 3, 380]] },
  { name: 'Shinjuku Skyline Hotel', dest: 'Tokyo', city: 'Tokyo', country: 'Japan', type: 'hotel', stars: 4, rating: 8.4, reviews: 1290, cur: 'JPY', tax: 0.1, tz: 'Asia/Tokyo', lat: 35.6938, lng: 139.7034, am: ['wifi', 'gym', 'restaurant', 'air-conditioning'],
    desc: 'High-rise hotel minutes from Shinjuku station with city views.', rooms: [['Standard Twin', 2, 2, 20, 18000], ['Executive King', 2, 3, 8, 26000]] },
  { name: 'Le Petit Marais', dest: 'Paris', city: 'Paris', country: 'France', type: 'apartment', stars: 3, rating: 8.9, reviews: 233, cur: 'EUR', tax: 0.1, tz: 'Europe/Paris', lat: 48.8566, lng: 2.3622, am: ['wifi', 'kitchen', 'air-conditioning'],
    desc: 'Charming serviced apartments in the heart of Le Marais.', rooms: [['Studio', 2, 2, 6, 130], ['One-Bedroom Apartment', 2, 4, 4, 190]] },
  { name: 'Desert Rose Camp', dest: 'Jaipur', city: 'Jaipur', country: 'India', type: 'hostel', stars: 2, rating: 7.8, reviews: 96, cur: 'INR', tax: 0.12, tz: 'Asia/Kolkata', lat: 26.9124, lng: 75.7873, am: ['wifi', 'breakfast', 'parking'],
    desc: 'Friendly courtyard hostel with rooftop views of the Pink City.', rooms: [['Dorm Bed (6)', 1, 1, 12, 900], ['Private Room', 2, 2, 5, 2800]] },
  { name: 'Marina Bay Tower', dest: 'Dubai', city: 'Dubai', country: 'UAE', type: 'hotel', stars: 5, rating: 8.8, reviews: 960, cur: 'USD', tax: 0.1, tz: 'Asia/Dubai', lat: 25.0805, lng: 55.1403, am: ['wifi', 'pool', 'gym', 'spa', 'restaurant', 'beach'],
    desc: 'Luxury tower on the marina with panoramic gulf views.', rooms: [['Deluxe Room', 2, 3, 15, 260], ['Marina Suite', 3, 4, 5, 520]] },
];

export async function seed(opts: { days?: number; reset?: boolean } = {}) {
  const days = opts.days ?? 240;
  if (opts.reset !== false) {
    await q(`TRUNCATE users, properties, role_permissions, jobs, audit_logs, provider_reconciliation, payment_events, sandbox_provider_payments, sandbox_provider_inventory RESTART IDENTITY CASCADE`);
  }
  for (const [role, perms] of Object.entries(PERMISSIONS)) for (const p of perms) await q('INSERT INTO role_permissions(role,permission) VALUES ($1,$2)', [role, p]);

  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  // Hosted deployments set STAFF_PASSWORD so privileged accounts never use the public demo password.
  const staffHash = process.env.STAFF_PASSWORD ? await bcrypt.hash(process.env.STAFF_PASSWORD, 10) : hash;
  const users: Record<string, string> = {};
  for (const [key, email, name, role] of [
    ['admin', 'admin@tripsphere.test', 'Alex Admin', 'admin'], ['support', 'support@tripsphere.test', 'Sam Support', 'support_agent'],
    ['manager', 'manager@tripsphere.test', 'Morgan Manager', 'property_manager'], ['manager2', 'manager2@tripsphere.test', 'Max Manager', 'property_manager'],
    ['traveler', 'traveler@tripsphere.test', 'Taylor Traveler', 'traveler'], ['traveler2', 'traveler2@tripsphere.test', 'Riley Traveler', 'traveler'],
  ] as const) users[key] = (await q('INSERT INTO users(email,password_hash,full_name,role) VALUES ($1,$2,$3,$4) RETURNING id', [email, role === 'traveler' ? hash : staffHash, name, role])).rows[0].id;

  const start = todayUtc();
  const props: Record<string, { id: string; rooms: { id: string; plans: string[] }[] }> = {};
  for (const [pi, p] of PROPS.entries()) {
    const slug = p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
    const pid = (await q(`INSERT INTO properties(name,slug,description,destination,city,country,address,lat,lng,property_type,star_rating,rating,review_count,amenities,currency,tax_rate,timezone)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`, [p.name, slug, p.desc, p.dest, p.city, p.country, `${10 + pi} Example Street, ${p.city}`, p.lat, p.lng, p.type, p.stars, p.rating, p.reviews, p.am, p.cur, p.tax, p.tz])).rows[0].id;
    await q('INSERT INTO cancellation_policies(property_id,name,free_until_days,late_fee_percent,noshow_fee_percent) VALUES ($1,$2,$3,$4,100)', [pid, pi % 2 ? 'Flexible' : 'Moderate', pi % 2 ? 2 : 5, pi % 2 ? 50 : 100]);
    props[slug] = { id: pid, rooms: [] };
    for (const [name, base, max, units, rate] of p.rooms as [string, number, number, number, number][]) {
      const rid = (await q('INSERT INTO room_types(property_id,name,description,base_occupancy,max_occupancy,total_units) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [pid, name, `${name} at ${p.name}`, base, max, units])).rows[0].id;
      const flex = (await q(`INSERT INTO rate_plans(room_type_id,name,base_rate,extra_adult_fee,child_fee,refundable,breakfast) VALUES ($1,'Flexible',$2,$3,$4,true,false) RETURNING id`, [rid, rate, Math.round(rate * 0.15), Math.round(rate * 0.07)])).rows[0].id;
      const nr = (await q(`INSERT INTO rate_plans(room_type_id,name,base_rate,extra_adult_fee,child_fee,discount_percent,refundable,breakfast) VALUES ($1,'Non-refundable + Breakfast',$2,$3,$4,10,false,true) RETURNING id`, [rid, rate, Math.round(rate * 0.15), Math.round(rate * 0.07)])).rows[0].id;
      for (const plan of [flex, nr]) {
        await q("INSERT INTO seasonal_rules(rate_plan_id,name,start_date,end_date,multiplier) VALUES ($1,'Holiday peak','2026-12-20','2027-01-05',1.35), ($1,'Summer high','2027-06-01','2027-08-31',1.2)", [plan]);
      }
      await q(`INSERT INTO inventory(room_type_id,date,total_units) SELECT $1, d::date, $2 FROM generate_series($3::date, ($3::date + $4::int), '1 day') d`, [rid, units, start, days]);
      await inventoryProvider.setTotalUnits(rid, units);
      props[slug].rooms.push({ id: rid, plans: [flex, nr] });
    }
  }
  const slugs = Object.keys(props);
  await q('INSERT INTO property_managers(user_id,property_id) VALUES ($1,$2),($1,$3),($4,$5)', [users.manager, props[slugs[0]].id, props[slugs[1]].id, users.manager2, props[slugs[2]].id]);
  return { users, props, start, end: addDays(start, days) };
}

if (process.argv[1]?.endsWith('seed.ts')) {
  seed().then((r) => { console.log(`seeded ${Object.keys(r.props).length} properties; demo password: ${DEMO_PASSWORD}`); return pool.end(); }).catch((e) => { console.error(e); process.exit(1); });
}

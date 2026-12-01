import { z } from 'zod';
import { q } from '../db.js';
import { config } from '../config.js';
import { badRequest, notFound } from '../errors.js';
import { addDays, nightsBetween, todayUtc } from '../lib/dates.js';
import { postJson, UpstreamClientError } from '../lib/http.js';
import { isoDate, pageSchema } from '../http/util.js';
import { log } from '../logger.js';
import { quoteStay } from './quotes.js';
import { sweepIfStale } from './booking.js';

export const searchSchema = pageSchema.extend({
  destination: z.string().trim().max(100).optional(),
  checkIn: isoDate.optional(), checkOut: isoDate.optional(),
  guests: z.coerce.number().int().min(1).max(40).default(2),
  rooms: z.coerce.number().int().min(1).max(10).default(1),
  minPrice: z.coerce.number().min(0).optional(), maxPrice: z.coerce.number().min(0).optional(),
  type: z.string().max(200).optional(), amenities: z.string().max(300).optional(),
  minRating: z.coerce.number().min(0).max(10).default(0),
  sort: z.enum(['recommended', 'price_asc', 'price_desc', 'rating']).default('recommended'),
});

const csv = (s?: string) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

/** Gathers AUTHORITATIVE properties + per-night availability (3 queries, no N+1), delegates aggregation/ranking to the search service. */
export async function searchProperties(raw: z.infer<typeof searchSchema>, requestId?: string) {
  const checkIn = raw.checkIn ?? addDays(todayUtc(), 7);
  const checkOut = raw.checkOut ?? addDays(checkIn, 2);
  nightsBetween(checkIn, checkOut);
  if (checkIn < addDays(todayUtc(), -1)) throw badRequest('Check-in date is in the past');
  if (raw.minPrice !== undefined && raw.maxPrice !== undefined && raw.minPrice > raw.maxPrice) throw badRequest('minPrice cannot exceed maxPrice');

  await sweepIfStale();
  const props = (await q(`SELECT id,name,slug,destination,city,country,property_type,star_rating,rating,review_count,amenities,currency,lat,lng,description
    FROM properties WHERE status='active' AND ($1::text IS NULL OR destination ILIKE '%'||$1||'%' OR city ILIKE '%'||$1||'%' OR name ILIKE '%'||$1||'%') ORDER BY id LIMIT 500`, [raw.destination || null])).rows;
  if (!props.length) return { items: [], total: 0, degraded: false, checkIn, checkOut };
  const ids = props.map((p) => p.id);
  const rooms = (await q(`SELECT rt.id AS room_type_id, rt.property_id, rt.name, rt.max_occupancy, rp.id AS rate_plan_id, rp.base_rate
    FROM room_types rt JOIN LATERAL (SELECT id, base_rate FROM rate_plans WHERE room_type_id=rt.id AND status='active' ORDER BY base_rate LIMIT 1) rp ON true
    WHERE rt.property_id = ANY($1) AND rt.status='active'`, [ids])).rows;
  const inv = (await q(`SELECT room_type_id, date, GREATEST(total_units-held_units-booked_units,0) AS available_units FROM inventory
    WHERE room_type_id = ANY($1) AND date >= $2 AND date < $3`, [rooms.map((r) => r.room_type_id), checkIn, checkOut])).rows;
  const invBy = new Map<string, { date: string; available_units: number }[]>();
  for (const r of inv) { (invBy.get(r.room_type_id) ?? invBy.set(r.room_type_id, []).get(r.room_type_id)!).push({ date: r.date, available_units: r.available_units }); }
  const roomsBy = new Map<string, any[]>();
  for (const r of rooms) (roomsBy.get(r.property_id) ?? roomsBy.set(r.property_id, []).get(r.property_id)!).push({ ...r, nights: invBy.get(r.room_type_id) ?? [] });

  const payload = {
    check_in: checkIn, check_out: checkOut, guests: raw.guests, rooms: raw.rooms, sort: raw.sort, page: raw.page, page_size: raw.pageSize,
    filters: { min_price: raw.minPrice, max_price: raw.maxPrice, property_types: csv(raw.type), amenities: csv(raw.amenities), min_rating: raw.minRating },
    properties: props.map((p) => ({ id: p.id, name: p.name, destination: p.destination, property_type: p.property_type, rating: Number(p.rating), review_count: p.review_count, amenities: p.amenities, rooms: roomsBy.get(p.id) ?? [] })),
  };
  const meta = new Map(props.map((p) => [p.id, p]));
  try {
    const out = await postJson<any>(`${config.searchUrl}/v1/search`, payload, { name: 'Search service', requestId });
    return {
      total: out.total, nights: out.nights, degraded: false, checkIn, checkOut,
      items: out.results.map((r: any) => { const p = meta.get(r.property.id); return { ...publicProperty(p), fromPrice: r.from_price, currency: p.currency.trim(), score: r.score, rooms: r.rooms.map((x: any) => ({ roomTypeId: x.room_type_id, name: x.name, ratePlanId: x.rate_plan_id, baseRate: x.base_rate, available: Math.min(x.available_units, 9), maxOccupancy: x.max_occupancy })) }; }),
    };
  } catch (e) {
    if (e instanceof UpstreamClientError) throw badRequest('Invalid search parameters', e.body);
    // Graceful degradation: basic availability filter without ranking, clearly flagged.
    log.warn('search service unavailable; serving degraded results');
    return { ...degradedSearch(payload, meta), degraded: true, checkIn, checkOut };
  }
}

function degradedSearch(payload: any, meta: Map<string, any>) {
  const need = nightsBetween(payload.check_in, payload.check_out).length;
  let items = payload.properties.map((p: any) => {
    const ok = p.rooms.filter((r: any) => r.nights.length === need && Math.min(...r.nights.map((n: any) => n.available_units)) >= payload.rooms && r.max_occupancy * payload.rooms >= payload.guests);
    if (!ok.length) return null;
    ok.sort((a: any, b: any) => Number(a.base_rate) - Number(b.base_rate));
    const pm = meta.get(p.id);
    return { ...publicProperty(pm), fromPrice: ok[0].base_rate, currency: pm.currency.trim(), score: null, rooms: ok.map((x: any) => ({ roomTypeId: x.room_type_id, name: x.name, ratePlanId: x.rate_plan_id, baseRate: x.base_rate, available: Math.min(...x.nights.map((n: any) => n.available_units), 9), maxOccupancy: x.max_occupancy })) };
  }).filter(Boolean);
  items.sort((a: any, b: any) => Number(b.rating) - Number(a.rating));
  const start = (payload.page - 1) * payload.page_size;
  return { total: items.length, items: items.slice(start, start + payload.page_size) };
}

const publicProperty = (p: any) => ({ id: p.id, name: p.name, slug: p.slug, destination: p.destination, city: p.city, country: p.country, propertyType: p.property_type, starRating: p.star_rating, rating: Number(p.rating), reviewCount: p.review_count, amenities: p.amenities, lat: p.lat, lng: p.lng, description: p.description });

export async function propertyDetails(id: string, opts: { checkIn?: string; checkOut?: string; guests: number; units: number }, requestId?: string) {
  const p = (await q("SELECT * FROM properties WHERE (id::text=$1 OR slug=$1) AND status='active'", [id])).rows[0];
  if (!p) throw notFound('Property not found');
  await sweepIfStale();
  const rooms = (await q(`SELECT rt.*, COALESCE(json_agg(json_build_object('id',rp.id,'name',rp.name,'baseRate',rp.base_rate,'refundable',rp.refundable,'breakfast',rp.breakfast,'discountPercent',rp.discount_percent) ORDER BY rp.base_rate) FILTER (WHERE rp.id IS NOT NULL),'[]') AS rate_plans
    FROM room_types rt LEFT JOIN rate_plans rp ON rp.room_type_id=rt.id AND rp.status='active' WHERE rt.property_id=$1 AND rt.status='active' GROUP BY rt.id ORDER BY rt.name`, [p.id])).rows;
  const policy = (await q('SELECT name,free_until_days,late_fee_percent,noshow_fee_percent FROM cancellation_policies WHERE property_id=$1', [p.id])).rows[0] ?? null;
  const out: any = { ...publicProperty(p), currency: p.currency.trim(), taxRate: p.tax_rate, timezone: p.timezone, address: p.address, cancellationPolicy: policy };
  let avail = new Map<string, number>();
  if (opts.checkIn && opts.checkOut) {
    const n = nightsBetween(opts.checkIn, opts.checkOut).length;
    const inv = (await q(`SELECT room_type_id, count(*)::int AS nights, MIN(GREATEST(total_units-held_units-booked_units,0))::int AS avail FROM inventory
      WHERE room_type_id = ANY($1) AND date >= $2 AND date < $3 GROUP BY room_type_id`, [rooms.map((r) => r.id), opts.checkIn, opts.checkOut])).rows;
    avail = new Map(inv.filter((r) => r.nights === n).map((r) => [r.room_type_id, r.avail]));
  }
  out.rooms = await Promise.all(rooms.map(async (r) => {
    const available = opts.checkIn ? (avail.get(r.id) ?? 0) : null;
    const plans = await Promise.all(r.rate_plans.map(async (rp: any) => {
      if (!opts.checkIn || !opts.checkOut || !available || available < opts.units) return { ...rp, quote: null };
      try { return { ...rp, quote: (await quoteStay({ roomTypeId: r.id, ratePlanId: rp.id, checkIn: opts.checkIn, checkOut: opts.checkOut, units: opts.units, adults: Math.min(opts.guests, r.max_occupancy * opts.units), children: 0 }, requestId)).quote }; }
      catch (e: any) { if (e.status === 503) return { ...rp, quote: null, quoteError: 'pricing_unavailable' }; return { ...rp, quote: null }; }
    }));
    return { id: r.id, name: r.name, description: r.description, bedType: r.bed_type, baseOccupancy: r.base_occupancy, maxOccupancy: r.max_occupancy, available, bookable: available !== null && available >= opts.units, ratePlans: plans };
  }));
  return out;
}

export async function popularDestinations() {
  const rows = (await q(`SELECT p.destination, p.country, count(*)::int AS properties, round(avg(p.rating),2) AS avg_rating,
      min((SELECT min(rp.base_rate) FROM rate_plans rp JOIN room_types rt ON rt.id=rp.room_type_id WHERE rt.property_id=p.id)) AS from_price, min(p.currency) AS currency
    FROM properties p WHERE p.status='active' GROUP BY p.destination, p.country ORDER BY count(*) DESC, p.destination`)).rows;
  return rows.map((r) => ({ destination: r.destination, country: r.country, properties: r.properties, avgRating: Number(r.avg_rating), fromPrice: r.from_price, currency: r.currency.trim() }));
}

export async function similarProperties(id: string, requestId?: string) {
  const rows = (await q(`SELECT p.id,p.name,p.slug,p.destination,p.property_type,p.amenities,p.rating,p.currency,
    (SELECT min(rp.base_rate) FROM rate_plans rp JOIN room_types rt ON rt.id=rp.room_type_id WHERE rt.property_id=p.id) AS from_price FROM properties p WHERE p.status='active'`)).rows.filter((r) => r.from_price);
  const target = rows.find((r) => r.id === id || r.slug === id);
  if (!target) throw notFound('Property not found');
  const mk = (r: any) => ({ id: r.id, destination: r.destination, property_type: r.property_type, amenities: r.amenities, from_price: r.from_price });
  try {
    const out = await postJson<any>(`${config.searchUrl}/v1/recommend`, { target: mk(target), candidates: rows.map(mk), limit: 4 }, { name: 'Search service', requestId });
    const by = new Map(rows.map((r) => [r.id, r]));
    return out.recommendations.map((r: any) => ({ id: r.id, slug: by.get(r.id).slug, name: by.get(r.id).name, destination: by.get(r.id).destination, fromPrice: by.get(r.id).from_price, currency: by.get(r.id).currency.trim(), rating: Number(by.get(r.id).rating), score: r.score, reasons: r.reasons }));
  } catch { return []; }
}

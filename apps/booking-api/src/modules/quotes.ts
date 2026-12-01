import { q } from '../db.js';
import { config } from '../config.js';
import { badRequest, notFound } from '../errors.js';
import { nightsBetween, todayIn } from '../lib/dates.js';
import { postJson, UpstreamClientError } from '../lib/http.js';

export interface StayInput { roomTypeId: string; ratePlanId: string; checkIn: string; checkOut: string; units: number; adults: number; children: number }

/** Loads authoritative rate data from the DB, then asks the pricing service for the exact price. */
export async function quoteStay(s: StayInput, requestId?: string) {
  const nights = nightsBetween(s.checkIn, s.checkOut);
  const r = await q(`SELECT rp.*, rt.property_id, rt.max_occupancy, rt.base_occupancy, rt.status AS rt_status, rt.name AS room_name, p.currency, p.tax_rate, p.timezone, p.status AS p_status, p.name AS property_name
    FROM rate_plans rp JOIN room_types rt ON rt.id=rp.room_type_id JOIN properties p ON p.id=rt.property_id
    WHERE rp.id=$1 AND rp.room_type_id=$2`, [s.ratePlanId, s.roomTypeId]);
  const rp = r.rows[0];
  if (!rp || rp.status !== 'active' || rp.rt_status !== 'active' || rp.p_status !== 'active') throw notFound('Rate plan not available');
  if (s.checkIn < todayIn(rp.timezone)) throw badRequest('Check-in date is in the past');
  if (s.adults + s.children > rp.max_occupancy * s.units) throw badRequest(`Room capacity exceeded (max ${rp.max_occupancy} guests per room)`);
  const rules = await q('SELECT name,start_date,end_date,multiplier FROM seasonal_rules WHERE rate_plan_id=$1', [s.ratePlanId]);
  try {
    const quote = await postJson<any>(`${config.pricingUrl}/v1/quote`, {
      currency: rp.currency.trim(), nights: nights.map((d) => ({ date: d, base_rate: rp.base_rate })), seasonal_rules: rules.rows,
      adults: s.adults, children: s.children, units: s.units, base_occupancy: rp.base_occupancy,
      extra_adult_fee: rp.extra_adult_fee, child_fee: rp.child_fee, discount_percent: rp.discount_percent, tax_rate: rp.tax_rate,
    }, { name: 'Pricing service', requestId });
    return { quote, propertyId: rp.property_id as string, propertyName: rp.property_name as string, roomName: rp.room_name as string, ratePlan: rp, nights };
  } catch (e) {
    if (e instanceof UpstreamClientError) throw badRequest('Pricing rejected the request', e.body);
    throw e;
  }
}

export async function cancellationQuote(res: { total_amount: string; currency: string; check_in: string; policy_snapshot: any }, at: Date, requestId?: string) {
  const p = res.policy_snapshot;
  return postJson<{ tier: string; fee: string; refund: string; fee_percent: string; free_cancellation_deadline: string }>(`${config.pricingUrl}/v1/cancellation-fee`, {
    currency: res.currency.trim(), total_amount: res.total_amount, check_in: res.check_in, cancelled_at: at.toISOString(), timezone: p.timezone,
    free_until_days: p.free_until_days, late_fee_percent: p.late_fee_percent, noshow_fee_percent: p.noshow_fee_percent, refundable: p.refundable,
  }, { name: 'Pricing service', requestId });
}

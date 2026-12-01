import { q } from '../db.js';
import { maskEmail } from '../http/util.js';
import type { Actor } from '../http/auth.js';

/** Builds the API representation of a reservation, adapting detail to the viewer (least privilege). */
export async function reservationViews(rows: any[], viewer: Actor) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [guests, pays, refunds, hist] = await Promise.all([
    q('SELECT reservation_id, full_name, email, is_primary FROM reservation_guests WHERE reservation_id = ANY($1) ORDER BY is_primary DESC', [ids]),
    q('SELECT reservation_id, id, status, amount, currency, failure_reason, created_at FROM payments WHERE reservation_id = ANY($1) ORDER BY created_at', [ids]),
    q('SELECT reservation_id, status, amount, created_at FROM refunds WHERE reservation_id = ANY($1) ORDER BY created_at DESC', [ids]),
    q('SELECT reservation_id, from_status, to_status, actor_role, reason, created_at FROM reservation_status_history WHERE reservation_id = ANY($1) ORDER BY id', [ids]),
  ]);
  const names = await q(`SELECT r.id, p.name AS property_name, p.city, p.country, p.timezone, rt.name AS room_name, rp.name AS rate_plan_name, u.full_name AS booker_name, u.email AS booker_email
    FROM reservations r JOIN properties p ON p.id=r.property_id JOIN room_types rt ON rt.id=r.room_type_id JOIN rate_plans rp ON rp.id=r.rate_plan_id JOIN users u ON u.id=r.user_id WHERE r.id = ANY($1)`, [ids]);
  const nm = new Map(names.rows.map((n) => [n.id, n]));
  const group = (rs: any[], id: string) => rs.filter((x) => x.reservation_id === id);
  return rows.map((r) => {
    const n = nm.get(r.id);
    const isOwner = viewer.id === r.user_id;
    const showFullPII = isOwner || viewer.role === 'admin' || viewer.role === 'property_manager';
    return {
      id: r.id, holdId: r.hold_id, reference: r.reference, status: r.status, checkIn: r.check_in, checkOut: r.check_out, units: r.units, adults: r.adults, children: r.children,
      total: r.total_amount, tax: r.tax_amount, currency: r.currency.trim(), quote: r.quote,
      cancellationPolicy: r.policy_snapshot, cancelledAt: r.cancelled_at, cancellationFee: r.cancellation_fee, refundAmount: r.refund_amount, createdAt: r.created_at,
      property: { id: r.property_id, name: n.property_name, city: n.city, country: n.country, timezone: n.timezone }, room: n.room_name, ratePlan: n.rate_plan_name,
      bookedBy: viewer.role === 'traveler' ? undefined : { name: n.booker_name, email: showFullPII ? n.booker_email : maskEmail(n.booker_email) },
      guests: group(guests.rows, r.id).map((g) => ({ fullName: g.full_name, email: showFullPII ? g.email : maskEmail(g.email), primary: g.is_primary })),
      payments: group(pays.rows, r.id).map((p) => ({ id: p.id, status: p.status, amount: p.amount, currency: p.currency.trim(), failureReason: p.failure_reason, createdAt: p.created_at })),
      refund: group(refunds.rows, r.id)[0] ? { status: group(refunds.rows, r.id)[0].status, amount: group(refunds.rows, r.id)[0].amount } : null,
      history: group(hist.rows, r.id).map((h) => ({ from: h.from_status, to: h.to_status, by: h.actor_role, reason: h.reason, at: h.created_at })),
    };
  });
}

import { q } from '../db.js';

/** MAPS / GEOCODING — MOCK. Static city table; a real adapter (e.g. a geocoding API) would implement the same interface. */
export interface Geocoder { geocode(query: string): Promise<{ lat: number; lng: number } | null> }
const CITIES: Record<string, [number, number]> = {
  goa: [15.2993, 74.124], lisbon: [38.7223, -9.1393], bali: [-8.4095, 115.1889], tokyo: [35.6762, 139.6503],
  paris: [48.8566, 2.3522], dubai: [25.2048, 55.2708], 'new york': [40.7128, -74.006], jaipur: [26.9124, 75.7873],
};
export const geocoder: Geocoder = {
  async geocode(query) {
    const k = query.trim().toLowerCase();
    const hit = Object.entries(CITIES).find(([name]) => k.includes(name));
    return hit ? { lat: hit[1][0], lng: hit[1][1] } : null;
  },
};

/** EMAIL — MOCK. "Sending" succeeds without leaving the process; the notifications table is the delivery log. */
export const emailControls = { fail: false };
export const emailSender = {
  async send(_to: string, _subject: string, _body: string) {
    if (emailControls.fail) throw new Error('email provider unavailable');
    return { messageId: 'mock-' + Date.now() };
  },
};

/** HOTEL INVENTORY PROVIDER — MOCK. Source of "provider total units" for reconciliation. */
export const inventoryProvider = {
  async getTotalUnits(roomTypeId: string): Promise<number | null> {
    const r = await q('SELECT total_units FROM sandbox_provider_inventory WHERE room_type_id=$1', [roomTypeId]);
    return r.rowCount ? r.rows[0].total_units : null;
  },
  async setTotalUnits(roomTypeId: string, n: number) {
    await q('INSERT INTO sandbox_provider_inventory(room_type_id,total_units) VALUES ($1,$2) ON CONFLICT (room_type_id) DO UPDATE SET total_units=$2', [roomTypeId, n]);
  },
};

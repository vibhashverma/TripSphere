import { badRequest } from '../errors.js';

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse YYYY-MM-DD as a UTC calendar date (no local timezone drift). */
export function parseDate(s: string): Date {
  if (!ISO_DATE.test(s)) throw badRequest('Dates must be YYYY-MM-DD');
  const d = new Date(s + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw badRequest(`Invalid date ${s}`);
  return d;
}
export const fmtDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => fmtDate(new Date(parseDate(s).getTime() + n * 86400000));
export const todayUtc = () => fmtDate(new Date());

export function nightsBetween(checkIn: string, checkOut: string): string[] {
  const a = parseDate(checkIn), b = parseDate(checkOut);
  const n = Math.round((b.getTime() - a.getTime()) / 86400000);
  if (n < 1) throw badRequest('check-out must be after check-in');
  if (n > 30) throw badRequest('Maximum stay is 30 nights');
  return Array.from({ length: n }, (_, i) => addDays(checkIn, i));
}

/** Property-local "today" so a traveler in a timezone ahead of UTC can still book "today". */
export function todayIn(tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch { return todayUtc(); }
}

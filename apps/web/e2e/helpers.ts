import path from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';

export const EVIDENCE = path.resolve(__dirname, '../../../evidence');
export const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
export const PASSWORD = 'Passw0rd!demo';

export const shot = (page: Page, folder: string, name: string, fullPage = false) => page.screenshot({ path: path.join(EVIDENCE, folder, name), fullPage });

export async function loginUi(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

export async function apiLogin(request: APIRequestContext, email: string): Promise<string> {
  const r = await request.post(`${API}/api/v1/auth/login`, { data: { email, password: PASSWORD } });
  return (await r.json()).data.accessToken;
}

const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
export { day };

/** Creates a confirmed booking through the public API (used to set up staff scenarios). */
export async function apiBooking(request: APIRequestContext, token: string, slug: string, ci: number, co: number) {
  const h = { Authorization: `Bearer ${token}` };
  const d = await (await request.get(`${API}/api/v1/properties/${slug}`, { params: { checkIn: day(ci), checkOut: day(co) } })).json();
  const room = d.data.rooms.find((r: any) => r.bookable);
  const hold = await (await request.post(`${API}/api/v1/holds`, { headers: h, data: { roomTypeId: room.id, ratePlanId: room.ratePlans[0].id, checkIn: day(ci), checkOut: day(co), units: 1, adults: 2, children: 0 } })).json();
  const res = await (await request.post(`${API}/api/v1/reservations`, { headers: h, data: { holdId: hold.data.id, guests: [{ fullName: 'E2E Guest', email: 'guest@example.test' }] } })).json();
  const pay = await (await request.post(`${API}/api/v1/reservations/${res.data.id}/payments`, { headers: { ...h, 'Idempotency-Key': `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}` }, data: { paymentToken: 'tok_success' } })).json();
  return { id: res.data.id as string, reference: res.data.reference as string, status: pay.data.reservation.status as string };
}

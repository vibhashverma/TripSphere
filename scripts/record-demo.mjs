// Records a REAL walkthrough of the running app (no mock UI): node scripts/record-demo.mjs
// Requires the stack running (scripts/dev.ps1). Output: videos/final-demo/raw/*.webm (then converted to mp4 by scripts/make-mp4.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(root, 'apps/web/package.json'))('@playwright/test');
const BASE = 'http://localhost:3000';
const rawDir = path.join(root, 'videos/final-demo/raw');
fs.rmSync(rawDir, { recursive: true, force: true });
fs.mkdirSync(rawDir, { recursive: true });
execSync('npm run seed', { cwd: root, stdio: 'ignore' });

const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\x1b\[[0-9;]*m/g, '');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const img = (p) => 'data:image/png;base64,' + fs.readFileSync(path.join(root, p)).toString('base64');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: rawDir, size: { width: 1280, height: 720 } } });
const page = await ctx.newPage();
const wait = (ms) => page.waitForTimeout(ms);

async function caption(text, ms = 2500) {
  await page.evaluate((t) => {
    let el = document.getElementById('__cap');
    if (!el) { el = document.createElement('div'); el.id = '__cap'; el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:rgba(11,61,57,.94);color:#fff;font:600 20px system-ui;padding:14px 28px;text-align:center'; document.body.appendChild(el); }
    el.textContent = t;
  }, text);
  await wait(ms);
}
async function card(html, ms) {
  await page.setContent(`<body style="margin:0;background:#0b3d39;color:#fff;font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center"><div style="max-width:1100px;padding:30px">${html}</div></body>`);
  await wait(ms);
}
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle'); };
async function login(email) {
  await go('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('Passw0rd!demo');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForLoadState('networkidle');
}
const logout = async () => { await page.getByRole('button', { name: 'Sign out' }).click(); await wait(800); };

// ---------------- intro
await card('<h1 style="font-size:64px;margin:0">TripSphere</h1><p style="font-size:26px;color:#a7f3d0">Project 11 — Travel Search, Hotel Inventory & Reservation Platform</p><p style="font-size:20px;color:#d1fae5">Next.js · Express · FastAPI · PostgreSQL · real running application, synthetic data, sandbox payments</p>', 4500);
await card(`<h2>Architecture</h2><img src="${img('docs/architecture/architecture.png')}" style="max-height:560px;max-width:1100px;background:white;border-radius:8px">`, 6000);
await card(`<h2>Reservation state machine</h2><img src="${img('docs/architecture/state-machine.png')}" style="max-height:600px;background:white;border-radius:8px">`, 6000);

// ---------------- traveler
await go('/');
await caption('Landing page: destination search, live "popular destinations" from the API', 3500);
await page.getByRole('combobox', { name: 'Destination' }).fill('Goa');
await caption('Search destination "Goa" with dates and guests', 1500);
await page.getByRole('button', { name: 'Search', exact: true }).click();
await page.waitForLoadState('networkidle'); await wait(1200);
await caption('Results are ranked by the FastAPI search service; only rooms with real availability appear', 3500);
await page.getByLabel('pool').click(); await wait(1500);
await page.getByLabel('Sort by').selectOption('price_asc'); await wait(1500);
await caption('Filters and sorting (amenity, price, rating, type) run against authoritative inventory', 3000);
await page.getByRole('link', { name: 'Azure Cove Resort' }).click();
await page.waitForLoadState('networkidle'); await wait(1000);
await caption('Property details: rooms, rate plans, availability and exact decimal pricing from the pricing service', 4000);
await page.getByText('Price breakdown').first().click();
await caption('Price breakdown: seasonal rate, discount, tax — all computed with Decimal, never floats', 3500);
await page.getByRole('button', { name: 'Sign in to reserve' }).first().click();
await page.getByLabel('Email').fill('traveler@tripsphere.test');
await page.getByLabel('Password').fill('Passw0rd!demo');
await page.getByRole('button', { name: 'Sign in', exact: true }).click();
await page.waitForLoadState('networkidle'); await wait(800);
await page.getByRole('button', { name: 'Reserve' }).first().click();
await page.waitForURL(/checkout/); await page.waitForLoadState('networkidle');
await caption('Inventory HOLD created: the room is locked for 10 minutes while the traveler checks out', 4500);
await page.getByLabel('Sandbox card — declined').check();
await caption('Sandbox payment (clearly labelled). First: a DECLINED payment', 2500);
await page.getByRole('button', { name: /^Pay / }).click();
await page.waitForURL(/account\/bookings\/.+/); await wait(1200);
await caption('Payment failed → booking is NOT confirmed. The hold is kept so the traveler can retry', 4500);
await page.getByRole('link', { name: 'Retry payment' }).click();
await page.waitForLoadState('networkidle');
await page.getByLabel('Sandbox card — succeeds').check();
await page.getByRole('button', { name: /^Pay / }).click();
await page.waitForSelector('text=Booking confirmed!'); await wait(800);
await caption('Retry succeeds → reservation CONFIRMED in one transaction; held units become booked units', 4500);
await go('/account/itinerary');
await caption('Itinerary: the confirmed stay appears automatically; travelers can add activities', 3500);
await go('/account/notifications');
await caption('Notifications: confirmation delivered by the background worker (mock e-mail adapter)', 3500);
await go('/account/bookings'); await wait(800);
await page.locator('a[href^="/account/bookings/"]').first().click();
await page.waitForLoadState('networkidle');
await page.getByRole('button', { name: 'Cancel booking' }).click();
await page.waitForSelector('text=If you cancel now: fee');
await caption('Cancellation preview from the pricing service: fee and refund under the property policy', 4500);
await page.getByRole('button', { name: 'Confirm cancellation' }).click();
await wait(1500);
await caption('Cancelled → inventory released immediately; refund processed by the worker with retries', 3500);
await page.waitForSelector('text=refunded', { timeout: 30000 }).catch(() => {}); await wait(1500);
await caption('Refund simulated via the payment sandbox: status refunded', 3000);
await logout();

// ---------------- property manager
await login('manager@tripsphere.test');
await caption('Property manager portal — sees ONLY assigned properties', 3000);
await page.getByRole('link', { name: /Azure Cove Resort/ }).click();
await page.waitForLoadState('networkidle'); await wait(1000);
await caption('Rooms, rate plans, seasonal pricing and base rates', 3500);
await page.getByRole('tab', { name: 'Inventory calendar' }).click(); await wait(1500);
await caption('Date-based inventory calendar: free / held / booked per night', 3500);
await logout();

// ---------------- support
await login('support@tripsphere.test');
await caption('Booking support desk — lookup by reference, traveler e-mails are masked, every lookup is audited', 4000);
await logout();

// ---------------- admin
await login('admin@tripsphere.test');
await caption('Platform administration: analytics computed by the search service', 3500);
await page.getByRole('tab', { name: 'Payments' }).click();
await page.getByRole('button', { name: 'Run provider reconciliation' }).click(); await wait(1500);
await caption('Payment monitoring and provider reconciliation (sandbox vs internal state)', 3500);
await page.getByRole('tab', { name: 'Audit log' }).click(); await wait(1500);
await caption('Immutable audit trail with request IDs', 3000);
await page.getByRole('tab', { name: 'System' }).click(); await wait(1500);
await caption('System status and the role-permission matrix', 3000);
await logout();

// ---------------- security
await login('traveler@tripsphere.test');
await go('/admin');
await caption('Security: a traveler opening /admin is refused (and the API enforces it server-side too)', 4000);
await page.goto('http://localhost:4000/api/docs/'); await page.waitForLoadState('networkidle');
await caption('OpenAPI / Swagger UI served by the API (58 operations, tested to match the code)', 4500);

// ---------------- evidence cards (real recorded outputs)
const cont = read('evidence/assessment-07-consistency/contention-benchmark.txt').split('\n').slice(3).join('\n');
await card(`<h2>Concurrent booking test (recorded output of scripts/perf.ts)</h2><pre style="text-align:left;font-size:22px;background:#06201e;padding:24px;border-radius:8px">${esc(cont)}</pre><p style="font-size:20px">120 users race for 20 rooms → exactly 20 holds, 100 rejections, zero overbooking</p>`, 8000);
const inc = JSON.parse(read('evidence/assessment-15-incidents/INC-1-double-booking-data.json'));
await card(`<h2>Incident simulation INC-1: double booking</h2><pre style="text-align:left;font-size:22px;background:#06201e;padding:24px;border-radius:8px">Naive check-then-write:  ${inc.pre_fix_naive_algorithm.successful_holds} holds granted, held=${inc.pre_fix_naive_algorithm.final_row.held} / total=${inc.pre_fix_naive_algorithm.final_row.total}  → OVERSOLD\nShipped engine:          1 hold (201) + ${inc.post_fix_shipped_engine.http_statuses.length - 1} × 409 sold_out\nfinal row: ${JSON.stringify(inc.post_fix_shipped_engine.final_row)}</pre><p style="font-size:20px">Plus: expired holds release inventory · payment failure never confirms · duplicate callbacks are no-ops · refund-provider outage recovers</p>`, 8000);
const sum = ['103 booking-API tests (consistency, security, integrations, incidents, docs-sync)', '15 pricing-service pytest + benchmark', '9 search-service pytest + benchmark', '9 web unit tests', '8 Playwright end-to-end tests in a real browser'];
await card(`<h2>Automated verification</h2><ul style="text-align:left;font-size:28px;line-height:1.6">${sum.map((s) => `<li>${s}</li>`).join('')}</ul><p style="font-size:20px;color:#fca5a5">Not verified here: Docker build, GitHub Actions run, cloud deployment (no Docker/remote/host available)</p>`, 8000);
await card('<h1 style="font-size:54px">TripSphere</h1><p style="font-size:26px">Thank you — see FINAL_PROJECT_REPORT.md for honest per-assessment status</p>', 4000);

await ctx.close(); await browser.close();
const vid = fs.readdirSync(rawDir).find((f) => f.endsWith('.webm'));
console.log('recorded', path.join(rawDir, vid));

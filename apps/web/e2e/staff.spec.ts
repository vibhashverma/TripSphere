import { expect, test } from '@playwright/test';
import { apiBooking, apiLogin, loginUi, shot } from './helpers';

test('property manager: dashboard, scoped properties, inventory calendar, reservations', async ({ page, request }) => {
  const trav = await apiLogin(request, 'traveler@tripsphere.test');
  await apiBooking(request, trav, 'azure-cove-resort', 20, 22);
  await loginUi(page, 'manager@tripsphere.test');
  await expect(page).toHaveURL(/\/manager/);
  await expect(page.getByRole('heading', { name: 'Property portal' })).toBeVisible();
  await expect(page.getByText('Azure Cove Resort')).toBeVisible();
  await expect(page.getByText('Ubud Jungle Retreat')).toHaveCount(0); // not assigned to this manager
  await shot(page, 'assessment-01-frontend', 'property-manager-dashboard.png', true);

  await page.getByRole('link', { name: /Azure Cove Resort/ }).click();
  await expect(page.getByRole('heading', { name: 'Garden Room' })).toBeVisible();
  await shot(page, 'assessment-01-frontend', 'manager-rooms-rates.png', true);
  await page.getByRole('tab', { name: 'Inventory calendar' }).click();
  await expect(page.getByRole('grid', { name: 'Inventory calendar' })).toBeVisible();
  await shot(page, 'assessment-01-frontend', 'inventory-calendar.png', true);

  // lowering inventory below booked is refused with a clear message (server-side rule)
  await page.getByLabel('Total units').fill('0');
  await page.getByLabel('From', { exact: true }).fill(new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10));
  await page.getByLabel('To (inclusive)').fill(new Date(Date.now() + 21 * 864e5).toISOString().slice(0, 10));
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText(/Cannot reduce below units already held or booked/)).toBeVisible();
  await page.getByLabel('Total units').fill('11');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Inventory updated.')).toBeVisible();

  await page.goto('/manager/reservations');
  await expect(page.getByRole('heading', { name: 'Reservations' })).toBeVisible();
  await expect(page.getByRole('cell', { name: /^TS-/ }).first()).toBeVisible();
  await shot(page, 'assessment-01-frontend', 'manager-reservations.png');
});

test('support agent: lookup by reference shows masked traveler data and payment status', async ({ page, request }) => {
  const trav = await apiLogin(request, 'traveler2@tripsphere.test');
  const b = await apiBooking(request, trav, 'casa-do-tejo', 25, 27);
  await loginUi(page, 'support@tripsphere.test');
  await expect(page).toHaveURL(/\/support/);
  await page.getByLabel(/Reference/).fill(b.reference);
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByText(b.reference).first()).toBeVisible();
  await expect(page.getByText(/g\*\*\*@example\.test/)).toBeVisible();
  await expect(page.getByText('guest@example.test')).toHaveCount(0);
  await expect(page.getByText('succeeded').first()).toBeVisible();
  await shot(page, 'assessment-04-security', 'support-masked-lookup.png', true);
  // no manager/admin access
  await page.goto('/admin');
  await expect(page.getByText('You do not have access to this area')).toBeVisible();
});

test('admin: analytics, users, payments, audit log and system status', async ({ page }) => {
  await loginUi(page, 'admin@tripsphere.test');
  await expect(page.getByRole('heading', { name: 'Platform administration' })).toBeVisible();
  await expect(page.getByText('Destination analytics')).toBeVisible();
  await shot(page, 'assessment-01-frontend', 'admin-dashboard.png', true);
  await page.getByRole('tab', { name: 'Users' }).click();
  await expect(page.getByText('traveler@tripsphere.test')).toBeVisible();
  await page.getByRole('tab', { name: 'Payments' }).click();
  await expect(page.getByText('Recent payments (sandbox)')).toBeVisible();
  await page.getByRole('button', { name: 'Run provider reconciliation' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Checked \d+ payments/ })).toBeVisible();
  await shot(page, 'assessment-08-integrations', 'admin-payment-monitoring.png', true);
  await page.getByRole('tab', { name: 'Audit log' }).click();
  await expect(page.getByText(/reservation\.|hold\./).first()).toBeVisible();
  await shot(page, 'assessment-04-security', 'admin-audit-log.png');
  await page.getByRole('tab', { name: 'System' }).click();
  await expect(page.getByText('Pricing service')).toBeVisible();
  await shot(page, 'assessment-09-docker', 'system-status.png');
});

test('access control in the UI: guests are sent to sign-in; wrong roles see an access message', async ({ page }) => {
  await page.goto('/account/bookings');
  await expect(page).toHaveURL(/\/login\?next=/);
  await loginUi(page, 'traveler@tripsphere.test');
  await page.goto('/manager');
  await expect(page.getByText('You do not have access to this area')).toBeVisible();
  await page.goto('/admin');
  await expect(page.getByText('You do not have access to this area')).toBeVisible();
});

test('keyboard & a11y basics: skip link first in tab order, form fields have labels', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  for (const l of ['Destination', 'Check-in', 'Check-out', 'Guests']) await expect(page.getByLabel(l).first()).toBeVisible();
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Enter a valid email')).toBeVisible();
});

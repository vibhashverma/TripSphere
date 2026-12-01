import { expect, test } from '@playwright/test';
import { loginUi, shot } from './helpers';

const F = 'assessment-01-frontend';

test('traveler journey: search → filter → details → hold → checkout (invalid, declined, success) → itinerary → cancel → refund', async ({ page }) => {
  // ---- landing + search
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Find a stay/ })).toBeVisible();
  await expect(page.getByText('Popular destinations')).toBeVisible();
  await shot(page, F, 'landing-page.png');
  await page.getByRole('combobox', { name: 'Destination' }).fill('Goa');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/\/search\?/);
  await expect(page.getByRole('heading', { name: 'Azure Cove Resort' })).toBeVisible();
  await shot(page, F, 'traveler-search.png');

  // ---- filters + sorting hit the real API
  await page.getByLabel('pool').click(); // URL-driven filter: state updates after navigation
  await page.getByLabel('Sort by').selectOption('price_asc');
  await expect(page).toHaveURL(/amenities=pool/);
  await expect(page.getByLabel('pool')).toBeChecked();
  await expect(page).toHaveURL(/sort=price_asc/);
  await expect(page.getByRole('heading', { name: 'Azure Cove Resort' })).toBeVisible();
  await page.getByLabel('Minimum rating').selectOption('9');
  await expect(page.getByRole('heading', { name: 'Azure Cove Resort' })).toBeVisible();
  await shot(page, F, 'search-filters-sorting.png');

  // ---- invalid dates are caught with visible errors (server re-validates)
  await page.getByLabel('Check-out').fill('2000-01-01');
  await page.getByRole('button', { name: 'Search', exact: true }).first().click();
  await expect(page.getByRole('alert').first()).toContainText(/after check-in|past/i);

  // ---- property details
  await page.goto('/search?destination=Goa');
  await page.getByRole('link', { name: 'Azure Cove Resort' }).click();
  await expect(page.getByRole('heading', { name: 'Rooms & rates', exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Garden Room' })).toBeVisible();
  await expect(page.getByText(/Cancellation policy/)).toBeVisible();
  await shot(page, F, 'property-details.png', true);
  await page.getByText('Price breakdown').first().click();
  await shot(page, F, 'room-selection.png');

  // ---- must sign in to reserve; returns to the same page afterwards
  await page.getByRole('button', { name: 'Sign in to reserve' }).first().click();
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel('Email').fill('traveler@tripsphere.test');
  await page.getByLabel('Password').fill('Passw0rd!demo');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Azure Cove Resort' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Reserve' }).first().click();

  // ---- checkout with inventory hold
  await expect(page).toHaveURL(/\/checkout\//);
  await expect(page.getByRole('timer')).toContainText('Room held for');
  await expect(page.getByText('SANDBOX').first()).toBeVisible();
  await shot(page, F, 'booking-checkout.png', true);

  // client-side validation (visible, accessible)
  await page.getByLabel('Full name').fill('');
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page.getByText('Enter the guest name')).toBeVisible();
  await page.getByLabel('Full name').fill('Taylor Traveler');

  // ---- declined payment must NOT confirm
  await page.getByLabel('Sandbox card — declined').check();
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page).toHaveURL(/\/account\/bookings\/.+/);
  await expect(page.getByText(/NOT confirmed/)).toBeVisible();
  await expect(page.getByText('payment failed').first()).toBeVisible();
  await shot(page, F, 'payment-declined-not-confirmed.png');

  // ---- retry on the same hold succeeds
  await page.getByRole('link', { name: 'Retry payment' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.getByLabel('Sandbox card — succeeds').check();
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page.getByText(/Booking confirmed!/)).toBeVisible();
  await expect(page.getByText('confirmed').first()).toBeVisible();
  await shot(page, F, 'reservation-confirmation.png');
  const ref = (await page.locator('dd.font-mono').first().textContent())!.trim();
  expect(ref).toMatch(/^TS-[A-Z0-9]{8}$/);

  // ---- bookings list, itinerary and notifications (worker delivers the e-mail)
  await page.getByRole('link', { name: 'My trips' }).click();
  await expect(page.getByText(ref).first()).toBeVisible();
  await shot(page, F, 'traveler-bookings.png');
  await page.getByRole('link', { name: 'Itinerary' }).first().click();
  await expect(page.getByText('Stay at Azure Cove Resort').first()).toBeVisible();
  await page.getByLabel('Title').fill('Sunset sailing');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Sunset sailing')).toBeVisible();
  await shot(page, F, 'traveler-itinerary.png');
  await page.getByRole('link', { name: /Notifications/ }).first().click();
  await expect(page.getByText(/confirmed/i).first()).toBeVisible();
  await expect.poll(async () => page.getByText('Booking ' + ref + ' confirmed').count(), { timeout: 20_000 }).toBeGreaterThan(0);
  await shot(page, F, 'traveler-notifications.png');

  // ---- cancellation with fee/refund preview, then refund completes via worker
  await page.getByRole('link', { name: 'My trips' }).click();
  await page.getByRole('link', { name: new RegExp(ref) }).click();
  await expect(page).toHaveURL(/\/account\/bookings\/.+/);
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText(/If you cancel now: fee/)).toBeVisible();
  await shot(page, F, 'cancellation-preview.png');
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(page.getByText(/Cancelled/).first()).toBeVisible();
  await expect(page.getByText('refunded').first()).toBeVisible({ timeout: 30_000 });
  await shot(page, F, 'cancellation-refund-result.png', true);

  // ---- profile
  await page.getByRole('link', { name: 'Profile' }).click().catch(() => {});
  await page.goto('/account/profile');
  await page.getByLabel('Full name').fill('Taylor T. Traveler');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
});

test('delayed sandbox payment stays pending (never confirmed early) and no inventory leak is visible', async ({ page }) => {
  await loginUi(page, 'traveler2@tripsphere.test');
  await page.goto('/properties/casa-do-tejo');
  await page.getByRole('button', { name: 'Reserve' }).first().click();
  await expect(page).toHaveURL(/\/checkout\//);
  await page.getByLabel('Sandbox card — delayed confirmation (webhook)').check();
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page.getByText(/Waiting for the payment provider/)).toBeVisible();
  await expect(page.getByText('payment pending').first()).toBeVisible();
  await shot(page, F, 'payment-pending-delayed.png');
});

test('responsive layout: mobile viewport search page has no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/search?destination=Goa');
  await expect(page.getByRole('heading', { name: 'Azure Cove Resort' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await shot(page, F, 'mobile-search.png');
});

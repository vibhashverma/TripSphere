# Assessment 01 — Travel frontend

**Status: Completed and verified**

Search, filters, sorting, property details, room/rate selection, date inputs, checkout with hold timer and sandbox payment, traveler account (bookings, itinerary, notifications, profile), manager portal, support desk, admin console. 8 Playwright E2E + 9 unit tests.

## Checklist
- [x] All screens call the real API
- [x] Loading / empty / error states
- [x] Keyboard + skip link + labelled fields
- [x] Mobile viewport has no horizontal overflow

## Known limitations
- Native date inputs (no custom range calendar)
- No interactive map (OpenStreetMap link only)
- Review counts are sample data; no review submission
- Tokens in localStorage (D-11)

## Evidence inventory (files that exist in this folder)
- `admin-dashboard.png` (52139 bytes)
- `booking-checkout.png` (66340 bytes)
- `cancellation-preview.png` (68225 bytes)
- `cancellation-refund-result.png` (77974 bytes)
- `e2e-results.txt` (1376 bytes)
- `inventory-calendar.png` (75003 bytes)
- `landing-page.png` (258894 bytes)
- `manager-reservations.png` (37248 bytes)
- `manager-rooms-rates.png` (122689 bytes)
- `mobile-search.png` (30862 bytes)
- `payment-declined-not-confirmed.png` (63728 bytes)
- `payment-pending-delayed.png` (53829 bytes)
- `property-details.png` (238830 bytes)
- `property-manager-dashboard.png` (47697 bytes)
- `reservation-confirmation.png` (67176 bytes)
- `room-selection.png` (78652 bytes)
- `search-filters-sorting.png` (81940 bytes)
- `traveler-bookings.png` (67406 bytes)
- `traveler-itinerary.png` (60046 bytes)
- `traveler-notifications.png` (64062 bytes)
- `traveler-search.png` (81527 bytes)
- `web-unit-tests.txt` (598 bytes)

All evidence is produced by running the code/tests in this repository (see `reports/testing/`). Nothing here is hand-fabricated.

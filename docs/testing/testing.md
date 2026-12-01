# Testing (Assessments 01, 07, 12)

| Suite | Count | What it proves | Run |
|---|---|---|---|
| `booking-flow.test.ts` | 14 | search/filter/sort/validation, full lifecycle hold→pay→confirm→itinerary→cancel→refund, idempotent cancel | `npm -w apps/booking-api test` |
| `consistency.test.ts` | 22 | **capstone**: 15 concurrent users for the last room → 1 winner; overlap and back-to-back dates; partial-availability rollback; expiry; payment failure; late payment; duplicate webhooks; concurrent payments/cancels; restart-safe jobs; idempotent holds; DB CHECK as last defence |
| `security.test.ts` | 33 | see docs/security |
| `integrations.test.ts` | 17 | webhook signatures, ambiguous timeout, outage, reconciliation, refund dead-letter + recovery, pricing/search/e-mail outages, manager/admin features |
| `incidents.test.ts` | 11 | 5 incident simulations; writes evidence JSON |
| `api-docs.test.ts` | 6 | OpenAPI/Postman ↔ mounted routes |
| pricing-service pytest | 15 | decimals, seasons, weekend, occupancy, discount cap, zero-decimal currency, timezone cancellation boundary (Asia/Tokyo), validation |
| search-service pytest | 9 | min-over-nights availability, capacity, filters, Bayesian ranking, pagination, validation, recommend, analytics |
| web unit (Vitest+RTL) | 9 | form validation, money formatting, accessible errors, pager |
| Playwright E2E | 8 | full traveler journey incl. declined→retry→confirm→cancel→refund, manager inventory (server rejects unsafe change), support masking, admin, access control, keyboard/skip-link, mobile overflow |

Assessment 12 checklist mapping: *overlapping dates* (consistency: partial/contained/back-to-back), *timezone boundaries* (pricing `test_cancel_timezone_boundary`; hold dates are calendar dates evaluated in the property's timezone for "today"), *expired holds*, *payment failures*, *cancellations*, *duplicate callbacks*, *inventory consistency* (`assertInventoryConsistent()` recomputes expected held/booked from holds+reservations after tests and compares to counters).

Each test file re-seeds the test database; files run sequentially (shared DB). The harness starts the FastAPI services itself and verifies service identity via `/health` (so a stranger process on the same port is never used).

Honest gaps: no load test beyond `scripts/perf.ts`; timezone behaviour is tested at pricing-service level and via property-local "today", not with a frozen clock at API level; E2E runs in Chromium only; CI execution not demonstrated (no GitHub remote).

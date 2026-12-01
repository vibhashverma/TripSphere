## 1. Cover

**TripSphere** — Project 11 · Travel Search, Hotel Inventory & Reservation Platform. A complete explanation of what was built, how it works, how it was verified, and what is *not* done. Synthetic data only; payments are a sandbox.

## 2. Table of contents
Generated automatically on the previous page of the PDF; this file's numbered sections 1–82 follow the required outline.

## 3. Executive summary
TripSphere lets travelers search destinations, compare rooms and rate plans, **hold** inventory, pay in a sandbox, cancel under a property policy and manage an itinerary; property managers, support agents and administrators have portals. The system is a Next.js frontend, an Express business API on PostgreSQL, two stateless FastAPI services (pricing, search) and a worker. Its defining property is **no double booking**: capacity is enforced by row locking plus a database CHECK constraint and proven by concurrency tests (22 consistency tests, a 120-users-vs-20-rooms benchmark). Verified: 103 API tests, 15 pricing, 9 search, 9 web unit, 8 Playwright E2E. **Not done**: real third-party integrations (mocked), Docker build, CI run, cloud deployment.

## 4. Problem statement
Hotel inventory is a scarce, time-based resource that many people compete for while payments are slow, fallible and asynchronous. A platform must never sell the same room-night twice, must free rooms whose checkout was abandoned, must never confirm a booking whose payment failed, and must stay correct when providers time out, repeat callbacks or go down.

## 5. Business objectives
Accurate availability; trustworthy pricing (exact decimals); fast checkout with a guaranteed hold; fair cancellation and refunds; safe handling of traveler data; operational control for staff (inventory, rates, reservations, support, audit).

## 6. User roles
Traveler, Property manager, Booking support agent, Platform administrator (matrix in section 25).

## 7. Functional requirements
Destination/property search with dates, guests, filters, sorting and pagination; property details with room types, rate plans, exact price breakdown and cancellation policy; inventory holds with expiry; reservations with guests; sandbox payment; cancellation with fee/refund; itinerary; notifications; manager inventory/rates/reservations/dashboard; support lookup and requests; admin users, roles, analytics, audit, payments, jobs, system.

## 8. Non-functional requirements
Security (server-side authorization, validation, secret hygiene), reliability (timeouts, retries, idempotency, restart safety), performance (pagination, indexes, no N+1), accessibility (semantic controls, keyboard, visible validation), maintainability (modules, typed contracts, migrations), observability (JSON logs, request IDs, health, metrics), data integrity (constraints, transactions, state machine, audit).

## 9. Architecture
![architecture](../../docs/architecture/architecture.png)

## 10. Architecture diagram
See the figure above; sources are `docs/architecture/*.mmd`, rendered by `scripts/render-diagrams.mjs`.

## 11. Service boundaries
The API owns all authoritative data. pricing-service and search-service are **stateless**: they receive the rows they need per request, so they cannot hold a second, drifting copy. The worker runs sweeps and jobs by calling the API's domain functions. Adapters isolate providers.

## 12. Technology stack and reasons
Next.js App Router (required UI stack, server-side routing, standalone Docker output); Express (primary API); FastAPI + Pydantic (strict validation, Decimal support, OpenAPI); PostgreSQL (transactions, row locks, CHECK, partial indexes); raw SQL via `pg` for explicit locking (D-01); Vitest/Supertest/pytest/Playwright for the test pyramid; Tailwind + TanStack Query + zod for UI.

## 13. Project structure
Monorepo: `apps/{web,booking-api,pricing-service,search-service,worker}`, `database/migrations`, `docs`, `evidence`, `reports`, `scripts`, `docker`, `.github`.

## 14. Database design
28 tables in 3 migrations. Highlights: `inventory` (per room-type-night counters), `inventory_holds`, `reservations` (+guests, status history), `payments`, `payment_events` (unique provider event id), `refunds` (unique per payment), `jobs`, `audit_logs`, `provider_reconciliation`, mock `sandbox_provider_*`.

## 15. ER diagram
![er](../../docs/architecture/er-diagram.png)

## 16. Reservation lifecycle
![sequence](../../docs/architecture/booking-sequence.png)
Search → select room/rate → **hold** → reservation (`payment_pending`) → payment → **confirmed** → (cancel → refund) or expiry.

## 17. State machine
![state](../../docs/architecture/state-machine.png)
Transitions live in `TRANSITIONS{}`; invalid moves return 409 `invalid_transition`; every move is stored in `reservation_status_history` with actor and reason. The frontend cannot set a status.

## 18. Inventory model
One row per room type per night: `total_units`, `held_units` (checkouts in progress), `booked_units` (confirmed). Available = total − held − booked. Managers set totals per date range but never below held+booked.

## 19. Inventory holds
`POST /holds` re-prices through the pricing service, then in one transaction locks the nights (`FOR UPDATE ORDER BY date`), performs a guarded `UPDATE … WHERE free >= n` that must touch **every** night, and inserts the hold (expiry now()+10 min) with the quote locked in. A user may have 3 active holds (anti-denial).

## 20. Hold expiration
The worker sweeps every 10 s (`SKIP LOCKED`, safe with many workers). Read paths and `sold_out` also trigger throttled sweeps, so a stopped worker never shows stale "sold out" (INC-2). A hold with a payment in flight (<5 min) is not expired.

## 21. Concurrency protection
Pessimistic row locks in a fixed order (hold → reservation → inventory/payment), automatic retry on deadlock/serialization errors, advisory lock for idempotent holds, partial unique indexes (one succeeded payment per reservation).

## 22. Double-booking prevention
Three layers: (1) ordered locks + guarded update; (2) `CHECK (held_units + booked_units <= total_units)`; (3) tests that recompute expected counters from holds/reservations. Evidence: 15 racers → 1 winner; 120 racers vs 20 rooms → 20/100/0; naive algorithm oversold 12/1 in INC-1.

## 23. Authentication
bcrypt passwords; 15-minute JWT; rotating opaque refresh tokens stored hashed; reuse of a rotated token revokes all sessions; logout revokes; suspension is immediate because status/role are re-read from the DB per request.

## 24. RBAC
Permission map in code and mirrored into `role_permissions`; `requirePerm`/`requireRole` middleware plus resource checks in handlers.

## 25. Traveler data security
| Capability | Traveler | Manager | Support | Admin |
|---|---|---|---|---|
| Own bookings | ✔ | — | — | — |
| Bookings at assigned properties | — | ✔ | — | — |
| Any booking | — | — | ✔ (masked e-mail) | ✔ |
| Inventory/rates | — | assigned | — | any |
| Users/audit/payments | — | — | — | ✔ |
Other users' bookings return 404 (no existence oracle); e-mails are masked for support; logs redact PII.

## 26. Property management
Create property (mock geocoder fills coordinates), rooms, rate plans, seasonal rules, cancellation policy (applies to new bookings; reservations snapshot their policy), inventory calendar, reservations with search, dashboard KPIs.

## 27. Search
`GET /properties` gathers properties, cheapest rate per room and per-night availability in three queries (no N+1) and delegates aggregation/ranking to the search service; paginated and filterable.

## 28. Availability
A room is bookable only if **every** night has ≥ requested units and capacity fits; missing inventory rows mean "not sellable". Details show per-room availability and never present sold-out rooms as bookable.

## 29. Search ranking
`score = 0.5·quality + 0.3·value + 0.2·amenity_fit`; quality = Bayesian average rating (prior 7.5, weight 20 reviews); value = 1 − price percentile within the result set; deterministic tie-break on name. Not personalised, not ML.

## 30. Recommendation algorithm
Similar properties: 0.35 same destination + 0.25 price closeness + 0.25 amenity Jaccard + 0.15 same type; reasons are returned with each result.

## 31. Pricing engine
Pure Decimal functions in `pricing.py`; every quote returns per-night lines, subtotal, discount, tax and total.

## 32. Seasonal rates
Date-range multipliers per rate plan; if several overlap, the highest multiplier wins (documented).

## 33. Occupancy pricing
Extra adults beyond base occupancy and children pay per-night fees; multiplied by rooms.

## 34. Discounts
Rate-plan discount + 5% long-stay (≥7 nights), capped at 50%, applied to the subtotal.

## 35. Taxes
Property tax rate applied to the discounted amount, rounded half-up to the currency exponent.

## 36. Cancellation fees
Free until local midnight starting (check-in − N days) in the **property's timezone**; then a late-fee percentage; no-show percentage from check-in day; non-refundable plans pay 100%. Tested at a Tokyo boundary (14:59Z free, 15:01Z late).

## 37. Currency precision
No floats anywhere in money paths: DB `NUMERIC(12,2)` returned as strings, Python `Decimal`, JPY/KRW/VND zero-decimal. Invariant `total = subtotal − discount + tax` is checked in the benchmark.

## 38. Reservation workflow
`POST /reservations` is idempotent per hold; creates guests, status history, snapshot of the policy and a secure reference `TS-XXXXXXXX` (32^8 space, CSPRNG).

## 39. Payment sandbox
Tokens `tok_success|decline|delayed|timeout`; card numbers are rejected; the amount is taken from the server-side reservation; provider charge is idempotent on the payment id. **Mock**: no PSP exists behind it.

## 40. Payment callback handling
Signed webhook (HMAC-SHA256 over `t.rawBody`, 5-minute tolerance, timing-safe). Event id is unique, so duplicates are no-ops; unknown payments are recorded; amount/currency are verified.

## 41. Reconciliation
Admin "Run reconciliation" and the `reconcile_payment` job compare provider state to ours (payments and inventory totals), apply provider truth for pending payments, and record mismatches in `provider_reconciliation`.

## 42. Cancellation
Fee/refund from the pricing service first (outage ⇒ 503, nothing changes); then one transaction releases inventory, removes the itinerary stay, creates the refund and queues the job. Idempotent: concurrent cancels release once.

## 43. Refunds
Asynchronous job with provider idempotency key, exponential backoff, dead-letter to `refund_failed`, admin retry. Partial refunds yield `partially_refunded`.

## 44. Itinerary
Confirmed stays appear automatically (unique per reservation) and vanish on cancellation; travelers add activities/transport/notes.

## 45. Notification system
Notifications are inserted with the state change and delivered by a job via the (mock) e-mail adapter with retry; the table is the delivery log; dedupe keys prevent duplicates.

## 46. Maps/geocoding integration
Geocoder adapter (static city table). **Mock.** The UI links to OpenStreetMap; no embedded map.

## 47. Hotel inventory integration
Inventory-provider adapter (**mock**) feeds drift detection: mismatches are recorded, never silently overwritten.

## 48. Mock vs real integrations
Everything provider-facing is mocked and labelled: payment sandbox, geocoding, e-mail, hotel inventory. What is real is the integration *machinery*: timeouts, retries, circuit breaker, signatures, idempotency, reconciliation.

## 49. Frontend
![landing](../../evidence/assessment-01-frontend/landing-page.png)
![search](../../evidence/assessment-01-frontend/traveler-search.png)
![property](../../evidence/assessment-01-frontend/property-details.png)
![checkout](../../evidence/assessment-01-frontend/booking-checkout.png)
![confirmation](../../evidence/assessment-01-frontend/reservation-confirmation.png)
![manager](../../evidence/assessment-01-frontend/inventory-calendar.png)
![admin](../../evidence/assessment-01-frontend/admin-dashboard.png)
![support](../../evidence/assessment-04-security/support-masked-lookup.png)

## 50. Backend APIs
58 operations (Auth, Search, Booking, Payments, Cancellation, Itinerary, Notifications, Property manager, Support, Admin, Sandbox). Consistent `{data, meta}` / `{error:{code,message,requestId}}`, versioned under `/api/v1`, Swagger at `/api/docs`.
![swagger](../../evidence/assessment-13-api-docs/swagger-ui.png)

## 51. FastAPI services
pricing: `/v1/quote`, `/v1/cancellation-fee`; search: `/v1/search`, `/v1/recommend`, `/v1/analytics/destinations`. Pydantic validation (422), request-id middleware, health/ready, pytest + benchmarks (0.19 ms/quote; 29 ms to rank 1000 properties).

## 52. Database transactions
`tx()` wraps BEGIN/COMMIT with rollback and retry on `40001/40P01`. External calls never run inside state-changing transactions (except none), so a slow provider cannot hold locks.

## 53. Redis/jobs
Jobs run on PostgreSQL (`SKIP LOCKED`, enqueue in the same transaction, backoff, dead state, stale-lock reclaim). **Redis is not used** (D-03); it is provisioned only under a compose profile.

## 54. Idempotency
Hold (user+key, advisory lock), reservation (unique hold), payment (unique reservation+key), webhook (unique event id), refund (unique payment), job (dedupe key), cancel (state-based replay).

## 55. Docker
Dockerfiles (non-root, healthchecks), compose (private network, volumes, mem limits, one-shot migrate), prod overlay with Caddy. **Not built or run — Docker is not installed on the author's machine.**

## 56. Windows local setup without Docker
`scripts/dev.ps1` installs dependencies, starts a project-local PostgreSQL cluster (port 5440), migrates, seeds and starts all five processes; `scripts/stop.ps1` stops them. This is how everything here was verified.

## 57. Git collaboration
Semantic commits, `main`, a feature branch merged with `--no-ff`, annotated tag `v1.0.0`, CODEOWNERS, PR template, branch-protection recipe. **PRs and protection not demonstrated (no remote).**

## 58. CI/CD
`ci.yml` (pytest, API suites with Postgres service, web build, Playwright, image builds + Trivy), `security.yml` (gitleaks, audits, CodeQL), `release.yml` (GHCR, staging, approval-gated production). **Never executed.**

## 59. API documentation
OpenAPI + Postman are generated from a single endpoint table; a test fails if any mounted route is undocumented or any documented route is missing.

## 60. Security
See sections 23–25 and `docs/security/security.md` (33 tests). A real bug found by tests: refresh-token reuse revocation was rolled back by the exception; fixed.

## 61. Testing
Pyramid: unit (pricing, search, web), API/integration (Supertest against real Postgres and real FastAPI services), concurrency, security, E2E (Playwright), regression (incidents). Totals: 103 + 15 + 9 + 9 + 8.

## 62. Concurrency testing
15 simultaneous users for one room; 24 concurrent holds on overlapping ranges; 6 concurrent cancels; 3 concurrent payments with different keys; 4 concurrent identical webhooks; 5 concurrent identical idempotent holds; 3 sweepers at once. Oracle: `assertInventoryConsistent()`.

## 63. Performance benchmarks
Indicative, laptop, synthetic: search p50 72 ms / p95 502 ms (10 concurrent); availability p50 24 ms; holds 109 req/s p95 211 ms; contention 120 vs 20 → 1.3 s. EXPLAIN ANALYZE at 730,000 rows: availability read 0.1 ms via the primary-key index.

## 64. Deployment
**Not deployed** (no host, domain or credentials). Runbook and overlay are prepared but unverified (`docs/deployment/deployment.md`).

## 65. Monitoring
`/health`, `/ready`, Prometheus-text `/metrics`, JSON logs with request IDs, admin system page. No external monitoring stack was set up.

## 66. Backups
`docker/backup.ps1` creates a custom-format dump and **verifies restore** into a scratch DB by comparing row counts (PASS, evidence file).

## 67. Incident simulations
INC-1 double booking, INC-2 stale inventory, INC-3 payment mismatch, INC-4 cancellation failure, INC-5 provider outage — each reproduced with data written to `evidence/assessment-15-incidents/`.

## 68. Root cause analyses
In `docs/incidents/incident-rcas.md`. Two were real defects in the first implementation (stale inventory; payment confirmed without amount verification) and were fixed with regression tests and migration 003.

## 69. All 15 assessments and completion statuses
| # | Assessment | Status |
|---|---|---|
| 01 | Travel frontend | Completed and verified |
| 02 | Booking backend APIs | Completed and verified |
| 03 | Reservation database | Completed and verified |
| 04 | Booking security | Completed and verified |
| 05 | Python pricing engine | Completed and verified |
| 06 | FastAPI search/recommendation | Completed and verified |
| 07 | Reservation consistency engine | Completed and verified |
| 08 | Travel integrations | **Mocked** (adapters tested) |
| 09 | Docker travel stack | Partially verified (no-Docker run verified; Docker not run) |
| 10 | Git collaboration | Partially completed |
| 11 | Travel CI/CD | Implemented but not run |
| 12 | Reservation testing | Completed and verified |
| 13 | API documentation | Completed and verified |
| 14 | Production deployment | **Not completed — blocked** |
| 15 | Incident simulation | Completed and verified |

## 70. Capstone verification
Overlapping dates, last-room race, expired holds, failed payments, duplicate callbacks, cancellation release and restart-safe jobs are each covered by named tests (`evidence/capstone/`).

## 71. Screenshots
Located in `evidence/assessment-*/` (20 frontend screenshots, Swagger, admin pages), produced by Playwright runs.

## 72. Demo video
`videos/final-demo/TripSphere_Project_Demo.mp4` — a real browser session of the running app with captions plus evidence cards read from the actual output files. Length 3:04 (shorter than the suggested 8–15 minutes); recorded by `scripts/record-demo.mjs`.

## 73. Challenges and solutions
Race conditions (locking + CHECK); ambiguous payment timeouts (idempotency + reconciliation, no blind retry); lost/duplicate callbacks (unique event ids); stale read models (sweep-on-read); money precision (Decimal/NUMERIC); port clashes with other local projects (8101/8102 + identity-checking health probe); unknown system DB password (project-local cluster); a mid-session file truncation caused by an encoding error (restored; commits made afterwards).

## 74. Known limitations
Mocked providers; Redis unused; tokens in localStorage; in-memory rate limiting; no CSP/MFA; native date inputs; no interactive map; timezone behaviour not frozen-clock tested at API level; Docker/CI/deployment unverified; demo shorter than target.

## 75. Mocked integrations
Payment sandbox, geocoding, e-mail, hotel-inventory provider (all behind `src/integrations`, labelled in code, UI and docs).

## 76. Future improvements
See `TODO.md`: real PSP test mode, remote + CI, Docker verification, VM deployment with HTTPS and monitoring, httpOnly cookies/CSP, Redis rate limiting, per-room assignment, richer calendar/map.

## 77. Interview preparation
Be ready to: trace *search → hold → pay → confirm* from browser to the `inventory` rows; explain why `FOR UPDATE ORDER BY date` avoids deadlocks; why the CHECK exists even though code guards; why late payments are refunded; why idempotency uses unique constraints; what is mocked; make a small change (e.g. change hold TTL, add a transition, add a filter) and add a test.

## 78. 30-second explanation
"TripSphere is a hotel booking platform. Travelers search real availability, hold a room for ten minutes, pay in a sandbox and get a confirmed booking; staff manage inventory and support. The hard part is correctness: row locks and a database constraint make double booking impossible, expired holds free rooms, and a failed or duplicated payment can never confirm or duplicate a booking — all proven by concurrency tests."

## 79. 2-minute explanation
The browser talks to a Next.js UI, which calls an Express API. PostgreSQL is the only source of truth. Two small FastAPI services are stateless: one prices stays with exact decimals (seasons, taxes, discounts, cancellation fees in the property's timezone), the other aggregates availability and ranks results. When a traveler picks a room, the API creates a *hold*: in one transaction it locks that room's nightly inventory rows in date order and increments `held_units` only if capacity remains for every night; a CHECK constraint backs this up. Payment is a sandbox. The result of any payment — the synchronous response, a signed webhook or a reconciliation job — goes through one function that confirms the booking only if the payment succeeded, the amount matches and the hold is still live; otherwise it refunds. A worker expires holds, sends notifications and retries refunds. Everything provider-facing is mocked and labelled; what is real is the timeouts, retries, idempotency and reconciliation. I proved it with 150+ automated tests, a 120-vs-20 contention benchmark and five incident simulations — two of which exposed real gaps I fixed.

## 80. 5-minute technical architecture explanation
1. **Boundaries**: API owns data; Python services are pure/stateless; worker is a consumer; adapters wrap providers.
2. **Inventory**: counters per room-type-night; available = total − held − booked.
3. **Hold**: lock rows (ordered), guarded update, rollback unless all nights succeed; quote frozen in the hold; TTL 10 min; 3-hold cap.
4. **Payment**: payment row first (amount from DB), provider call outside any transaction with idempotency key = payment id; ambiguous timeouts are *not* retried — reconciled by key.
5. **Single outcome function**: lock hold → reservation → payment; confirm moves held→booked; mismatch/late ⇒ refund path.
6. **Expiry**: worker + sweep-on-read; payment-in-flight grace.
7. **Cancellation**: fee first, then one transaction; refund async with retry/dead-letter/admin recovery.
8. **Idempotency & duplicates**: unique constraints everywhere.
9. **Security**: JWT + DB re-check, RBAC + resource checks, masked PII, HMAC webhooks.
10. **Verification**: oracle `assertInventoryConsistent`, concurrency tests, incident drills, EXPLAIN at scale.
11. **Trade-offs**: raw SQL, pessimistic locks, Postgres queue instead of Redis — see DECISIONS.md.

## 81. Technical interview questions and answers
**Q: How do you prevent two users booking the last room?** Ordered `SELECT FOR UPDATE` on the stay's nightly rows, guarded `UPDATE … WHERE free >= n` which must hit every night, plus a CHECK constraint; losers get 409 and the transaction rolls back.
**Q: Why lock in date order?** Two overlapping stays acquire locks in the same order, so they queue rather than deadlock.
**Q: Payment succeeds after the hold expired?** Never confirm; mark late payment, refund in full via job, notify, record reconciliation.
**Q: Provider times out on charge?** The outcome is unknown; don't retry the charge; keep payment pending; reconcile using the provider idempotency key.
**Q: Duplicate webhooks?** `UNIQUE(provider, event_id)` plus idempotent outcome function.
**Q: Why not Redis locks?** The database must be the arbiter anyway; a second lock service adds failure modes without removing the need for the constraint.
**Q: Why a Postgres job queue?** Jobs are enqueued atomically with the state change; Redis wasn't available; trade-off is throughput.
**Q: How is money kept exact?** NUMERIC in DB, strings over the wire, Decimal in Python, no floats; half-up rounding per night line.
**Q: What would you change for production?** Real PSP, httpOnly cookies + CSP, Redis rate limiting, remote CI, deployed monitoring, per-room assignment.
**Q: What is mocked?** Payment, geocoding, e-mail, hotel inventory providers.
**Q: Biggest bug found?** Payment amount was not verified before confirming; and refresh-token reuse revocation was rolled back by the thrown error.

## 82. Conclusion
The core of TripSphere — consistent inventory, correct pricing, safe payments and cancellations, secure access, documented and tested APIs — is implemented and verified with real evidence. The honest gaps are integration realism, container/CI execution, deployment and a longer demo. They are listed in the final report so a reviewer can distinguish completed work from mocks and unverified artefacts.

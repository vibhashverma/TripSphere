# TripSphere architecture

Diagrams (source `.mmd`, rendered `.png/.svg` in `docs/architecture/`): `architecture`, `er-diagram`, `state-machine`, `booking-sequence`.

![architecture](docs/architecture/architecture.png)

## Service boundaries and data ownership

| Service | Owns (authoritative) | Never does |
|---|---|---|
| **booking-api** (Express) | Every business entity in PostgreSQL: users, properties, room types, rate plans, inventory, holds, reservations, payments, refunds, jobs, audit. All authorization. | Compute prices itself (asks pricing) or rank results (asks search) |
| **pricing-service** (FastAPI) | *Nothing persistent.* Pure functions: nightly rate → seasonal → weekend → occupancy → discount → tax; cancellation fee by policy and property-local time | Read the DB; it only receives rule data in the request |
| **search-service** (FastAPI) | *Nothing persistent.* Availability aggregation, filtering, ranking, similarity, destination analytics over data the API sends | Store inventory (so it cannot drift from the system of record) |
| **worker** | Nothing; runs hold-expiry sweeps and the Postgres job queue (e-mail, refunds, payment reconciliation) | Bypass the API's domain functions |
| **Integration adapters** (`src/integrations`) | Provider-facing code: payment sandbox, geocoder, e-mail, hotel-inventory provider. **All are mocks** (see report) | — |
| **web** (Next.js) | UI state only. Reservation/payment status is never decided client-side | Hold secrets |

Rationale for stateless Python services: "avoid duplicating authoritative business data across services". The API passes the rows it just read, so results are always consistent with the DB.

## Consistency design (the core)

* `inventory(room_type_id, date)` holds `total_units, held_units, booked_units` with `CHECK (held_units + booked_units <= total_units)` — overbooking is impossible at the database level.
* **Hold** (`createHold`): in one transaction lock the stay's inventory rows `FOR UPDATE ORDER BY date`, run a guarded `UPDATE … WHERE total−held−booked >= n`, and require *every* night to be updated, else roll back. Overlapping stays contend on the same date rows (lock order = date order → no deadlocks). Per-user active-hold cap prevents inventory-denial abuse.
* **Confirm** (`applyPaymentOutcome`): the single function that turns a payment result into state. Locks hold → reservation → payment, then either `held→booked` + `confirmed` (only if payment succeeded **and** the hold is live and the amount matches) or a full refund path. Used by the synchronous charge response, signed webhooks and reconciliation, so duplicates/reorderings converge.
* **Expiry**: worker sweep every 10 s (`SKIP LOCKED`) **and** opportunistic sweeps on read paths and on `sold_out`, so a stopped worker cannot show stale "sold out" (found via INC-2).
* **Cancel**: fee/refund computed first (pricing outage ⇒ 503, no state change), then one transaction: `confirmed→cancelled`, `booked−=n`, itinerary removal, refund row + job. The refund itself is asynchronous with retries, dead-letter (`refund_failed`) and admin recovery.
* **Idempotency** by natural unique constraints, which are atomic with the state change: hold `(user, Idempotency-Key)` + advisory lock; reservation `UNIQUE(hold_id)`; payment `UNIQUE(reservation, key)`; webhook `UNIQUE(provider, event_id)`; refund `UNIQUE(payment_id)`; job `dedupe_key`.
* Lock order is always **hold → reservation → inventory/payment**; transactions retry on `40001/40P01`.

State machine: see `state-machine.png`; transitions are enforced by `TRANSITIONS{}` in `modules/booking.ts` and logged to `reservation_status_history`.

## Security model (summary — details in docs/security/security.md)

JWT access (15 min) + rotating opaque refresh tokens with reuse detection; the user's role/status is re-read from the DB on every request (suspension is immediate); permission map in `lib/rbac.ts` mirrored to `role_permissions`; resource checks (ownership, `property_managers` assignment) in handlers; 404 (not 403) for other people's bookings; support sees masked e-mail; webhooks HMAC-signed with timestamp tolerance; no card data ever; structured logs scrub PII.

## Observability

JSON logs with `requestId` (accepted from `x-request-id` or generated, echoed in every response and error body), `/health`, `/ready` (DB), `/metrics` (Prometheus text), audit log, graceful shutdown (SIGTERM drains HTTP, closes pool; worker stops loop).

## Known boundaries

Redis unused; payment/e-mail/maps/inventory providers are mocks; no real map tiles; single-region, single-DB; rate limiting is per-process memory.

# Incident simulations and RCAs (Assessment 15)

Method: faults are **injected** into the running system (`tests/incidents.test.ts`); each test reproduces, inspects data, asserts the fix, and writes its own evidence file to `evidence/assessment-15-incidents/`. Honesty note: INC-1 is reproduced with a *naive reference algorithm* (a scratch table) — the shipped code never contained that bug. **INC-2 and INC-3(a) were genuine gaps in the first implementation, found while preparing these simulations and fixed here.** INC-3(b), INC-4, INC-5 demonstrate designed defences.

---
## INC-1 Double booking
* **Symptom**: two users hold/book the last room for overlapping nights.
* **Reproduce**: 12 concurrent check-then-write requests on a table without locks/CHECK → 12 holds granted, `held=12, total=1` (`INC-1-double-booking-data.json`).
* **Root cause**: time-of-check/time-of-use race — capacity read, then (after an I/O pause) written, with nothing serializing contenders or constraining the result.
* **Fix (shipped design)**: ordered `SELECT … FOR UPDATE` on the stay's inventory rows + guarded `UPDATE … WHERE free >= n` requiring every night to update + `CHECK (held+booked <= total)`. Same load → exactly 1×201 and 11×409 `sold_out`; 120-user/20-room benchmark → 20/100/0 overbooked.
* **Regression tests**: `INC-1` tests; `consistency.test.ts` (15 racers, overlaps, back-to-back, rollback, raw `UPDATE` rejected by constraint).
* **Prevention**: invariant lives in the DB; CODEOWNERS review for `booking.ts`; `assertInventoryConsistent()` recomputes counters from holds/reservations in tests.
* **Recovery if it ever recurred**: constraint would reject the write (409); a drift query (see `assertInventoryConsistent`) finds inconsistent nights; fix counters from holds/reservations in a transaction.

## INC-2 Stale inventory (real defect, fixed)
* **Symptom**: rooms shown "sold out" for dates whose holds expired minutes ago.
* **Reproduce**: expire a hold (time), worker not running → `held_units` still 1; detail endpoint reported `bookable:false` (`INC-2-stale-inventory-data.json`).
* **Root cause**: releasing expired holds depended solely on the background sweeper; read paths trusted counters.
* **Fix**: `sweepIfStale()` (throttled 2 s, indexed partial scan on `holds_active_expiry_idx`) on search and detail, plus opportunistic expiry inside `createHold` when `sold_out`.
* **Regression**: `INC-2` tests (detail + search see the room again). **Prevention**: sweeper still runs every 10 s; alert on `queued` jobs/stale holds.

## INC-3 Payment mismatch (real defect (a), fixed)
* **(a) Wrong amount**: provider reports success but a different amount. *Before*: webhook confirmed the booking without comparing amounts. *Now*: reservation → `payment_failed (amount_mismatch)`, never confirmed, collected amount auto-refunded, `provider_reconciliation` row + audit + notification, traveler can still pay correctly on the live hold (`INC-3-payment-mismatch-data.json`). Required migration `003` (refund unique per **payment**, not per reservation).
* **(b) Lost webhook**: provider settled, callback never arrived → reservation `payment_pending` while customer is charged. Resolved by the `reconcile_payment` job (provider lookup by idempotency key) or admin "Run reconciliation" → `confirmed` (`INC-3b-lost-webhook-data.json`).
* **Regression**: INC-3 tests incl. malformed amount → 400 and matching amount still confirms.
* **Prevention**: single `applyPaymentOutcome`; amount/currency verification on webhook and reconciliation; mismatch table visible in Admin → Payments.

## INC-4 Cancellation failure
* **Symptom**: refund provider down when a traveler cancels.
* **Behaviour**: cancellation commits (status, room released, itinerary) and **does not depend on the provider**; refund job retries with exponential backoff (5 attempts) then dead-letters → reservation `refund_failed`, visible in Admin → Jobs; admin `retry-refund` re-queues; provider-side idempotency key prevents double refunds (`INC-4-cancellation-failure-data.json`).
* **Pricing outage during cancel**: fails closed (503), no partial state; retry works after recovery.
* **Root-cause class / prevention**: external call must not sit inside the state-changing transaction; refunds are idempotent and recoverable; alert on dead jobs.

## INC-5 Provider outage
* **Payment provider down**: payment recorded `failed (provider_unavailable)`, traveler sees 503 "you have not been charged", provider never charged, booking not confirmed; recovery needs no manual repair (`INC-5-provider-outage-data.json`).
* **Pricing down**: holds refused (never sell without a price); circuit breaker opens after 5 failures and fails in <300 ms. **Search down**: degraded, unranked but correct availability, flagged `degraded:true` and shown in the UI (`INC-5b-dependency-outage-data.json`).
* **Ambiguous timeout** (`tok_timeout`): charge is *not* retried; reconcile job queries the provider by idempotency key.

# Design decisions and trade-offs

| ID | Decision | Why | Trade-off / alternative |
|---|---|---|---|
| D-01 | **Raw SQL with `pg`** (no ORM) | Correctness depends on explicit `FOR UPDATE`, guarded `UPDATE … WHERE`, partial indexes and `ON CONFLICT`; an ORM would hide exactly what must be reviewed | More boilerplate; no generated types. Prisma/Drizzle would suit simple CRUD |
| D-02 | **Pessimistic row locking** over serializable isolation | Contention is per room/night; short transactions; deterministic lock order; easy to explain and test | Hot rooms serialize. Alternative: `SERIALIZABLE` + retries (more aborts under load) |
| D-03 | **Postgres job queue, Redis unused** | Jobs are enqueued in the *same transaction* as the state change (no dual-write gap); Redis is not installed on the dev machine and would add an unverified dependency | Lower throughput than BullMQ. Redis is provisioned under a compose profile for future caching; **the brief lists Redis as "may be used"** |
| D-04 | Counters (`held/booked`) per room-type-night instead of per-physical-room rows | O(nights) updates, simple CHECK invariant | No room-number assignment. A `rooms` table can be added without changing the invariant |
| D-05 | **Hold TTL 10 min, kept after a declined payment** (up to 3 attempts) | Better UX; bounded abuse | Slightly longer inventory lock |
| D-06 | Payment in flight blocks expiry for 5 min | Avoid releasing a room while money may arrive | If the provider never answers, reconciliation resolves it; late success ⇒ auto-refund |
| D-07 | **Late success after expiry is refunded, never confirmed** | Prevents selling a room that may already be re-sold | Rare traveler annoyance; notified |
| D-08 | Python services stateless | No duplicated authoritative data | Extra payload per request (≤500 properties) |
| D-09 | Weekend uplift Fri/Sat, highest seasonal multiplier wins, ROUND_HALF_UP per night line | Explicit, documented, testable | Region-specific weekend rules would be configuration |
| D-10 | Indicative "from price" used for ranking/sorting; exact price from pricing service at detail/hold | Search must be fast | Sorting by price can differ slightly from final totals (stated in UI) |
| D-11 | Tokens: access in memory/localStorage, refresh in localStorage, no cookies | Simple cross-origin local dev; no CSRF surface | XSS-readable. Production should use httpOnly refresh cookie + strict CSP |
| D-12 | 404 instead of 403 for other users' bookings/references | No existence oracle | Slightly less explicit errors |
| D-13 | Idempotency via unique constraints rather than a stored-response cache | Atomic with state change; no crash window | Replays return current state, not the byte-identical original response |
| D-14 | Ports 8101/8102 for Python services | 8001/8002 were occupied by another local project | — |
| D-15 | Project-local PostgreSQL cluster on 5440 | System instance's password unknown; avoids touching it | Extra process; documented in `scripts/dev.ps1` |
| D-16 | OpenAPI + Postman **generated** from one endpoint table, with a test asserting it matches mounted Express routes | Docs cannot silently drift | Schemas for some bodies are generic |
| D-17 | Native `<input type="date">` | Accessible, keyboard friendly, zero dependency | No custom range-calendar widget |
| D-18 | Mock providers behind adapters; sandbox state in `sandbox_provider_*` tables | Lets reconciliation and outages be tested honestly | Not a real integration (labelled everywhere) |

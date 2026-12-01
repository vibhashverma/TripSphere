# Assessment 07 — Reservation consistency engine

**Status: Completed and verified**

Row-locking holds, expiry (worker + opportunistic), confirm, cancel, idempotency, state machine; 22 consistency tests; 120-vs-20 contention benchmark PASS.

## Checklist
- [x] Concurrent last-room test
- [x] Expiry
- [x] Payment failure
- [x] Rollback
- [x] Duplicates

## Known limitations
- Hot-room contention serializes (D-02)

## Evidence inventory (files that exist in this folder)
- `consistency-test-results.txt` (4682 bytes)
- `contention-benchmark.txt` (582 bytes)

All evidence is produced by running the code/tests in this repository (see `reports/testing/`). Nothing here is hand-fabricated.

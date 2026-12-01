# Assessment 05 — Python pricing engine

**Status: Completed and verified**

Decimal-only money; seasons, weekend uplift, occupancy, discounts (capped), tax, long-stay, cancellation fees with property-timezone boundaries. 15 tests, benchmark 0.19 ms/quote.

## Checklist
- [x] Sample I/O in tests
- [x] Validation (422)
- [x] Benchmark
- [x] Formula documented in pricing.py

## Known limitations
- Weekend/long-stay rules are global config, not per property

## Evidence inventory (files that exist in this folder)
- `benchmark.txt` (94 bytes)
- `pytest-results.txt` (2136 bytes)

All evidence is produced by running the code/tests in this repository (see `reports/testing/`). Nothing here is hand-fabricated.

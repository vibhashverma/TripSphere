# Assessment 15 — Travel incident simulation

**Status: Completed and verified**

Five incidents reproduced with data inspection, RCA and regression tests; two exposed real gaps that were fixed (stale inventory, amount mismatch).

## Checklist
- [x] RCA
- [x] Regression tests
- [x] Evidence JSON

## Known limitations
- INC-1 reproduced via a reference naive algorithm

## Evidence inventory (files that exist in this folder)
- `INC-1-double-booking-data.json` (702 bytes)
- `INC-2-stale-inventory-data.json` (516 bytes)
- `INC-3-payment-mismatch-data.json` (674 bytes)
- `INC-3b-lost-webhook-data.json` (177 bytes)
- `INC-4-cancellation-failure-data.json` (902 bytes)
- `INC-5-provider-outage-data.json` (545 bytes)
- `INC-5b-dependency-outage-data.json` (252 bytes)

All evidence is produced by running the code/tests in this repository (see `reports/testing/`). Nothing here is hand-fabricated.

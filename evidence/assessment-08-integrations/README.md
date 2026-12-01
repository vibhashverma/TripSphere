# Assessment 08 — Travel integrations

**Status: Mocked (adapter architecture implemented and tested)**

Payment sandbox, geocoder, e-mail and hotel-inventory provider are **mocks** behind adapters. Real here: HMAC webhook verification, duplicate protection, timeouts/retries/breaker, ambiguous-timeout handling, reconciliation (payments + inventory drift), outage behaviour.

## Checklist
- [x] Webhook security
- [x] Timeouts/retries
- [x] Reconciliation
- [x] Clear mock labelling

## Known limitations
- **No real third-party provider is integrated**
- Mock provider state lives in sandbox_* tables

## Evidence inventory (files that exist in this folder)
- `admin-payment-monitoring.png` (49403 bytes)
- `integrations-test-results.txt` (3602 bytes)

All evidence is produced by running the code/tests in this repository (see `reports/testing/`). Nothing here is hand-fabricated.

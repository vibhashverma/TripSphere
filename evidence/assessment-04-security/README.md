# Assessment 04 — Booking security

**Status: Completed and verified**

Ownership, masked PII, manager scoping, payment verification, signed webhooks, reference-lookup hardening, refresh-token rotation/reuse detection. 33 security tests + E2E.

## Checklist
- [x] Cross-user tests
- [x] Property-level tests
- [x] Payment manipulation tests
- [x] No PII/stack leakage

## Known limitations
- HS256 shared secret; no MFA/CSP; tokens in localStorage

## Evidence inventory (files that exist in this folder)
- `admin-audit-log.png` (58587 bytes)
- `security-test-results.txt` (5690 bytes)
- `support-masked-lookup.png` (59024 bytes)

All evidence is produced by running the code/tests in this repository (see `reports/testing/`). Nothing here is hand-fabricated.

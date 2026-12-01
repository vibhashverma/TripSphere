# Capstone — no double booking

**Status: Completed and verified**

- Two users cannot reserve the same room for overlapping dates: `capstone-double-booking-test.txt` (22 passing tests incl. 15 concurrent racers, overlap matrix, rollback), `contention-benchmark.txt` (120 users vs 20 rooms → 20 holds, 100×409, 0 overbooked).
- Expired holds release inventory: tests "expired holds release inventory" + INC-2.
- Payment failure never leaves a confirmed booking: tests "payment failure must not leave a confirmed booking" + INC-3/INC-5.
- Controlled-failure drill (evaluator-style): see `docs/incidents/incident-rcas.md` — reproduce → inspect → root cause → fix → regression test → prevention.

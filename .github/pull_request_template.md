## What & why
<!-- One or two sentences. Link the issue: Closes #123 -->

## Type
- [ ] feat  - [ ] fix  - [ ] docs  - [ ] test  - [ ] chore  - [ ] refactor

## Checklist
- [ ] Tests added/updated and passing locally (`npm -w apps/booking-api test`, `pytest`, Playwright if UI changed)
- [ ] API change? Updated `docs/api/build-api-docs.mjs` and regenerated `openapi.yaml` (the docs-sync test enforces this)
- [ ] No secrets, tokens or real personal data committed
- [ ] Input validated server-side; authorization enforced server-side

## Booking-state / inventory / payment changes (CODEOWNERS review required)
- [ ] I did **not** change a reservation transition, inventory counter logic, payment outcome handling or cancellation/refund logic
- [ ] OR: I added/updated a concurrency or regression test and described the invariant I preserved (I1–I4 in `modules/booking.ts`)

## How I tested

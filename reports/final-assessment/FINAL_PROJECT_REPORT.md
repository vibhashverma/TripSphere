# TripSphere — Final Project Report (Project 11)

Honest status vocabulary: **Completed and verified** · **Implemented but not fully verified** · **Mocked** · **Partially completed** · **Not completed** · **Blocked**.

## 1. Overview
Travel search, hotel inventory, holds, reservations, sandbox payments, cancellations/refunds, itineraries, and portals for travelers, property managers, support agents and administrators. Synthetic data; no real payments.

## 2. Architecture and stack
Next.js 15 / React 19 / TypeScript / Tailwind / TanStack Query / zod → Express 4 booking API (JWT, RBAC) → PostgreSQL (system of record, raw SQL, 3 migrations) · FastAPI pricing + search services (stateless) · Postgres-backed worker · mock provider adapters. Diagrams: `docs/architecture/`. Decisions: `DECISIONS.md`.

## 3. Verified results (all executed in this environment)
| Suite | Result |
|---|---|
| Booking API (Vitest + Supertest, real Postgres + real FastAPI) | **103 passed** — evidence `reports/testing/api-vitest-verbose.txt` |
| Pricing service (pytest) / benchmark | **15 passed** / 0.19 ms per 14-night quote |
| Search service (pytest) / benchmark | **9 passed** / 29 ms to rank 1000 properties |
| Web unit (Vitest + RTL) | **9 passed** |
| Playwright E2E (Chromium, real stack) | **8 passed** — screenshots in `evidence/assessment-01-frontend/` |
| Contention benchmark | 120 users vs 20 rooms → 20×201, 100×409, 0 overbooked |
| Backup + restore validation | PASS (`evidence/assessment-14-deployment/`) |
| Production web build | succeeds |
| TypeScript typecheck | clean (API and web) |

Bugs found *by* the tests and fixed: refresh-token reuse revocation rolled back by the thrown error; stale "sold out" with the worker down (INC-2); payment confirmed without amount verification (INC-3a); filter race in the UI (stale search params); stale cached booking status after payment retry.

## 4. Assessment statuses and self-estimate
Self-estimates are **my own conservative estimates, not evaluator scores**, using the brief's 100-point rubric (functional 30 / architecture 25 / quality 15 / testing 15 / docs 15) with explicit deductions for anything unverified or mocked.

| # | Assessment | Status | Self-estimate /100 | Main deductions |
|---|---|---|---|---|
| 01 | Travel frontend | Completed and verified | 88 | native date inputs, no map |
| 02 | Booking backend APIs | Completed and verified | 90 | — |
| 03 | Reservation database | Completed and verified | 90 | no per-room assignment |
| 04 | Booking security | Completed and verified | 88 | localStorage tokens, no CSP/MFA |
| 05 | Python pricing engine | Completed and verified | 90 | global (not per-property) rules |
| 06 | FastAPI search/recommendation | Completed and verified | 87 | indicative-price ranking |
| 07 | Reservation consistency engine | Completed and verified | 94 | — |
| 08 | Travel integrations | **Mocked** | 72 | no real provider integrated |
| 09 | Docker travel stack | Completed and verified (on Azure VM) | 80 | not run locally; Redis unused |
| 10 | Git collaboration | Partially completed | 55 | no remote: no PRs/protection |
| 11 | Travel CI/CD | Implemented, not run | 55 | workflows never executed |
| 12 | Reservation testing | Completed and verified | 88 | API-level frozen-clock timezone tests missing |
| 13 | API documentation | Completed and verified | 90 | some generic body schemas |
| 14 | Production deployment | Partially completed | 70 | deployed with HTTPS; no scheduled backups, monitoring or automated deploy |
| 15 | Incident simulation | Completed and verified | 90 | INC-1 via reference algorithm |
| | **Total** | | **1,227 / 1,500 (82%)** (rows 09 and 14 revised after deployment) | |

**Critical-failure check** (the brief says a high total cannot hide these): no known unresolved security or data-integrity failure; the inventory invariant is enforced by the database and tested. The weak scores come from unverified delivery items (Docker, CI, deployment, Git remote) and mocks, not from correctness defects.

**Capstone**: Completed and verified (`evidence/capstone/`).

## 5. Real vs mock integrations
| Integration | Status |
|---|---|
| Payment | **Mock sandbox** (state in `sandbox_provider_*`); real: HMAC webhooks, idempotency, timeouts, reconciliation |
| Maps/geocoding | **Mock** static city table; UI links to OpenStreetMap |
| E-mail | **Mock**; notifications table is the delivery log |
| Hotel inventory provider | **Mock**; drift detection real |
| Redis | **Not used** (jobs on Postgres) |

## 6. How to run
See `README.md`. Windows without Docker: `powershell -ExecutionPolicy Bypass -File scripts/dev.ps1 -Seed`. Docker: `docker compose up -d --build` (**unverified**).

## 7. Demo credentials and URLs
Password for all: `Passw0rd!demo`. `traveler@tripsphere.test`, `traveler2@…`, `manager@…`, `manager2@…`, `support@…`, `admin@…` (all `@tripsphere.test`). Web `http://localhost:3000` · API `http://localhost:4000/api/v1` · Swagger `http://localhost:4000/api/docs` · Postgres (local only) `127.0.0.1:5440`. Sandbox tokens: `tok_success`, `tok_decline`, `tok_delayed`, `tok_timeout`.

## 8. Deliverable locations
GitHub URL: **none — no remote configured**. Local repo: `main`, tag `v1.0.0`. Explanation PDF: `reports/project-explanation/TripSphere_Complete_Project_Explanation.pdf` (24 pages; `.md` source alongside). Demo video: `videos/final-demo/TripSphere_Project_Demo.mp4` (3:04, recorded from the real app; shorter than the 8–15 min target). Evidence: `evidence/assessment-01…15/`, `evidence/capstone/`. API docs: `docs/api/openapi.yaml`, `docs/api/TripSphere.postman_collection.json`. Incidents: `docs/incidents/incident-rcas.md`.

## 9. Known limitations
Mocked providers; Redis unused; tokens in localStorage; in-memory rate limiting; no CSP/MFA; native date inputs; no interactive map; hold TTL fixed by env; single region; sandbox endpoints exist outside production; Next.js dev indicator visible in the recorded video (dev server used).

## 10. Deployment status and remaining blockers
**Deployed** to an Azure VM: https://tripsphere-4225fe.indiasouthcentral.cloudapp.azure.com (see `docs/deployment/azure.md`, evidence `evidence/assessment-14-deployment/azure-deployment.txt`). Open: scheduled backups, monitoring, automated deploy, real provider credentials. Earlier statements in this report about Docker never being built refer to the pre-deployment state. See `TODO.md`.

## 11. Process notes
A tool-encoding mishap truncated `booking.ts` once mid-session; it was restored from the working context and re-verified by the full suite before being committed (commit `463c721`). Ports 8001/8002 and 4000 on the dev machine are shared with another local project; TripSphere uses 8101/8102 and its health probes verify service identity.

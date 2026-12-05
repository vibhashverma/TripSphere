# TripSphere — Project 11: Travel Search, Hotel Inventory & Reservation Platform

Search destinations and properties, compare rooms and rate plans, **hold** inventory, pay in a **sandbox**, cancel with policy-based fees and refunds, manage itineraries. Property staff, support agents and administrators have their own portals. All data is synthetic; no real payments.

## Live demo

**https://tripsphere-4225fe.indiasouthcentral.cloudapp.azure.com**

Hosted on an Azure VM (details: [docs/deployment/azure.md](docs/deployment/azure.md)). Sign in as `traveler@tripsphere.test` / `Passw0rd!demo`; staff accounts use a private password on the hosted site. Payments, e-mail, maps and the hotel provider are mocks. The VM may be paused to save cost.

> Honest status of every assessment: [`reports/final-assessment/FINAL_PROJECT_REPORT.md`](reports/final-assessment/FINAL_PROJECT_REPORT.md). Project status: [`PROJECT_STATUS.md`](PROJECT_STATUS.md).

| Layer | Tech |
|---|---|
| Web | Next.js 15 (App Router), React 19, TypeScript, Tailwind v4, TanStack Query, zod |
| Business API | Node 22, Express 4, REST `/api/v1`, zod validation, JWT + rotating refresh tokens, RBAC + resource-level authorization |
| Python services | FastAPI + Pydantic + pytest: **pricing-service** (Decimal money) and **search-service** (availability aggregation, ranking, recommendations, analytics) |
| Data | PostgreSQL (system of record, raw SQL via `pg`, SQL migrations). Jobs run on Postgres (`SKIP LOCKED`). Redis is optional/unused — see DECISIONS D-03 |
| Tests | Vitest + Supertest, pytest + HTTPX/TestClient, React Testing Library, Playwright |
| DevOps | Dockerfiles + Compose (running on the Azure VM), GitHub Actions (not yet fully green), PowerShell scripts for no-Docker local run |

## Run it locally on Windows — no Docker needed

Prerequisites: **Node 22+**, **Python 3.11+**, **PostgreSQL 16+ installed** (only the binaries are used; the project starts its *own* cluster on port 5440 so no system password is needed). Redis is not required.

```powershell
git clone <repo> TripSphere; cd TripSphere
powershell -ExecutionPolicy Bypass -File scripts/dev.ps1 -Seed     # installs deps, creates DBs, migrates, seeds, starts all services
# Web http://localhost:3000   API http://localhost:4000   Swagger http://localhost:4000/api/docs
powershell -ExecutionPolicy Bypass -File scripts/stop.ps1           # stop services (add -Db to stop Postgres)
```

What `dev.ps1` does, step by step (you can run these yourself):

```powershell
Copy-Item .env.example .env                  # placeholder dev values only
npm install                                  # Node deps (workspaces)
python -m pip install -r apps/pricing-service/requirements.txt   # fastapi, pydantic, pytest, httpx, tzdata
# PostgreSQL: initdb -D .pgdata -U tripsphere -A trust ; postgres -D .pgdata -p 5440 ; createdb tripsphere, tripsphere_test
npm run migrate                              # database/migrations/*.sql, tracked in schema_migrations
npm run seed                                 # 7 properties, 6 users, 240 days of inventory (RESETS data)
# services:  uvicorn app.main:app --port 8101 (pricing) / 8102 (search);  npm run api;  npm run worker;  npm run web
```

Ports 8101/8102 are used (not 8001/8002) to avoid clashing with other local projects.

**Demo accounts** (password `Passw0rd!demo`): `traveler@tripsphere.test`, `traveler2@…`, `manager@…` (Azure Cove + Casa do Tejo), `manager2@…` (Ubud), `support@…`, `admin@…`.
**Sandbox payment tokens:** `tok_success`, `tok_decline`, `tok_delayed` (outcome arrives by signed webhook), `tok_timeout` (ambiguous; reconciled by the worker).

## Tests

```powershell
npm -w apps/booking-api test          # 103 tests; spawns pricing/search itself; uses DB tripsphere_test
cd apps/pricing-service; python -m pytest -q; python benchmark.py
cd apps/search-service;  python -m pytest -q; python benchmark.py
npm -w apps/web test                  # 9 unit tests
cd apps/web; npx playwright install chromium; npx playwright test   # 8 E2E tests (reseeds the dev DB; stack must be running)
npx tsx apps/booking-api/scripts/perf.ts                       # latency, contention benchmark, EXPLAIN ANALYZE evidence
node docs/api/build-api-docs.mjs      # regenerate OpenAPI + Postman after changing the endpoint table
```

## Docker (verified on the Azure VM with the `docker-compose.azure.yml` overlay; not run on the author's own machine)

```bash
cp .env.example .env     # set POSTGRES_PASSWORD, JWT_*_SECRET, PAYMENT_WEBHOOK_SECRET
docker compose up -d --build                                             # postgres, migrate, pricing, search, api, worker, web
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d    # + Caddy HTTPS reverse proxy, no host ports but 80/443
```

## Repository map

```
apps/web  booking-api  pricing-service  search-service  worker     services
database/migrations                                                 001 schema, 002 sandbox provider tables (MOCK), 003 refund-per-payment
docs/architecture  api  security  testing  deployment  incidents    diagrams (.mmd/.png), OpenAPI+Postman, RCAs
evidence/assessment-01..15  capstone                                real test outputs, screenshots, benchmarks, incident data
reports/  videos/final-demo/                                        final report, explanation PDF, demo video
scripts/  docker/  .github/                                         dev scripts, backup, CI/CD
```

Key documents: [ARCHITECTURE.md](ARCHITECTURE.md) · [DECISIONS.md](DECISIONS.md) · [docs/security/security.md](docs/security/security.md) · [docs/testing/testing.md](docs/testing/testing.md) · [docs/deployment/deployment.md](docs/deployment/deployment.md) · [docs/incidents/incident-rcas.md](docs/incidents/incident-rcas.md) · [docs/git-workflow.md](docs/git-workflow.md)

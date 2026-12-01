# Deployment (Assessment 14) — STATUS: **NOT DEPLOYED**

No cloud VM, domain, DNS or registry credentials were available, and Docker is not installed on the development machine. Therefore **nothing in this document has been executed against a public host**. What *is* verified is listed first.

## Verified locally
* Production build of the web app (`npm -w apps/web run build` succeeds; standalone output).
* Logical backup + **restore validation** on PostgreSQL: `docker/backup.ps1` → `evidence/assessment-14-deployment/backup-restore-validation.txt` (row counts identical after restore: PASS).
* Migrations are forward-only SQL files applied transactionally and tracked in `schema_migrations`.
* Production safety switch: the API refuses to start in `NODE_ENV=production` with placeholder secrets.

## Prepared but unverified
| Item | File |
|---|---|
| Container images | `apps/*/Dockerfile` (non-root, healthchecks, graceful shutdown) |
| Compose stack (private network, DB not published, volumes, mem limits) | `docker-compose.yml` |
| HTTPS reverse proxy (Caddy, automatic certs, HSTS) | `docker-compose.prod.yml`, `docker/Caddyfile` |
| CI/CD with staging + manual production approval | `.github/workflows/release.yml` (needs `STAGING_*`/`PRODUCTION_*` vars/secrets and a `production` environment with required reviewers) |

## Runbook (to execute on a VM with a domain)
1. Provision Ubuntu VM, open 80/443 only; point `SITE_DOMAIN` and `API_DOMAIN` A-records at it.
2. `git clone`, `cp .env.example .env`; set strong `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `PAYMENT_WEBHOOK_SECRET` (`openssl rand -base64 48`), `NEXT_PUBLIC_API_URL=https://$API_DOMAIN/api/v1`, `WEB_ORIGIN=https://$SITE_DOMAIN`, `NODE_ENV=production`.
3. `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`; confirm `docker compose ps` healthy; `curl https://$API_DOMAIN/ready`.
4. Environment separation: use a separate `.env`, volume and domain per environment (staging/production); never share secrets.
5. Backups: cron `pg_dump -Fc` nightly to off-host storage; monthly restore drill (see `docker/backup.ps1 -Action verify` for the procedure).
6. Monitoring: scrape `/metrics`; alert on `/ready` failures, dead jobs (`GET /admin/jobs`), and reconciliation mismatches; ship JSON logs (carry `requestId`).
7. Production hardening still required: httpOnly refresh cookie + CSP (D-11), Redis-backed rate limiting, remove `/sandbox/*` (already disabled when `NODE_ENV=production`), real payment/e-mail providers with their own security review.

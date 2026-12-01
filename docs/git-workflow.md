# Git collaboration (Assessment 10)

**Branching**: trunk-based with short-lived feature branches `feat/*`, `fix/*`, `docs/*`; `main` is the protected default branch. Releases are annotated semver tags `vX.Y.Z` which trigger `.github/workflows/release.yml`.

**Semantic commits** (Conventional Commits): `feat(scope): …`, `fix(scope): …`, `test:`, `docs:`, `ci:`, `chore:`. Booking-state, inventory, payment or migration changes use `fix(booking)`/`feat(booking)` and must reference the invariant touched (I1–I4).

**Reviewed booking-state changes**: `.github/CODEOWNERS` assigns `modules/booking.ts`, `integrations/`, `database/migrations/` and the consistency tests to `@tripsphere/booking-core`; the PR template has a mandatory section for these changes; CI must pass the consistency suite.

**Branch protection to apply on GitHub (Settings → Branches → `main`)**: require PR with ≥1 approval and Code Owner review; require status checks `python-services`, `api`, `web`, `e2e`, `images`, `secrets`, `codeql`; require linear history; block force-push and deletion; dismiss stale approvals. `gh` equivalent:
```bash
gh api -X PUT repos/OWNER/REPO/branches/main/protection --input - <<'JSON'
{"required_status_checks":{"strict":true,"contexts":["api","web","e2e","python-services (pricing-service)","python-services (search-service)"]},"enforce_admins":true,
 "required_pull_request_reviews":{"required_approving_review_count":1,"require_code_owner_reviews":true,"dismiss_stale_reviews":true},"restrictions":null,"required_linear_history":true,"allow_force_pushes":false,"allow_deletions":false}
JSON
```

**What was actually done here**: a local repository with semantic commits, a `main` branch, a feature branch merged with `--no-ff`, and annotated tag `v1.0.0` (see `evidence/assessment-10-git/git-log.txt`). **Not done**: no GitHub remote existed, so pull requests, protected-branch enforcement, issue tracking and CI runs were **not demonstrated** — the files above are ready to use once a remote is connected.

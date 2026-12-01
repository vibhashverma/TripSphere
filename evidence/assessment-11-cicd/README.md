# Assessment 11 — Travel CI/CD

**Status: Implemented but not run**

ci.yml (pytest, API suites with Postgres service, web build, Playwright, image builds + Trivy), security.yml (gitleaks, npm/pip audit, CodeQL), release.yml (GHCR push, staging, approval-gated production). YAML parses.

## Checklist
- [x] Workflow files

## Known limitations
- **Never executed on GitHub Actions**; deploy jobs need host secrets

## Evidence inventory (files that exist in this folder)
- `workflow-validation.txt` (324 bytes)

All evidence is produced by running the code/tests in this repository (see `reports/testing/`). Nothing here is hand-fabricated.

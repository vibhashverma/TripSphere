# Security (Assessment 04 and cross-cutting)

## Role / permission matrix
Source of truth: `apps/booking-api/src/lib/rbac.ts` (mirrored to table `role_permissions` by the seed; viewable in Admin → System).

| Capability | Traveler | Property manager | Support agent | Admin |
|---|---|---|---|---|
| Search / property details | ✔ | ✔ | ✔ | ✔ |
| Hold, reserve, pay (own) | ✔ | — | — | — |
| Read booking | own | properties **assigned** | any (masked e-mail) | any |
| Cancel booking | own | assigned properties | any | any |
| Manage property, rooms, inventory, rates | — | assigned only | — | any |
| Look up by reference / name | — | within assigned | ✔ (audited) | ✔ |
| Users, roles, audit log, payments monitor, reconcile, job recovery | — | — | — | ✔ |

## Controls and where they are tested (`tests/security.test.ts`, 33 tests)
* **Authentication**: bcrypt (cost 10), uniform login error + dummy hash comparison (no user enumeration), password policy, JWT HS256 15 min with issuer check, `alg:none`/tampered/expired/forged tokens rejected, **DB role overrides token claim**, suspended users blocked instantly, refresh rotation with **reuse detection revoking the family** (a real bug was found here by the tests: the revocation was rolled back by the thrown error; fixed by committing before rejecting).
* **Booking ownership**: other travelers get 404 on read/cancel/pay/quote/by-reference; enumeration-resistant; lists are scoped by token; holds are owner-only.
* **Staff permissions**: manager B cannot read or change manager A's rooms, inventory, rate plans, property or reservations (403); inventory cannot be reduced below held+booked (409); admin cannot change own role; manager assignment requires the manager role.
* **Payment verification**: client can never send an amount or status (strict schemas → 400); amount is read from the server-side reservation; webhook HMAC-SHA256 over `t.rawBody`, 5-minute tolerance, timing-safe compare; missing/wrong/tampered/stale signatures change nothing; unknown provider refs are recorded not applied; **amount/currency mismatch never confirms** (INC-3).
* **Traveler data**: support sees masked e-mail; only owner/admin/assigned manager see full guest e-mail; no password hash in any response; logger redacts `email/phone/token/password/secret/card…` keys.
* **Input hardening**: zod schemas on every endpoint (strict where mass-assignment matters), 100 KB body limit, SQL parameterization everywhere (injection test), `helmet` headers, CORS allow-list, rate limits on auth and reference lookup, no stack traces/SQL in errors (tested).
* **Secrets**: `.env` ignored; `.env.example` placeholders only; production refuses to start with placeholder secrets (`config.ts`); gitleaks in CI.
* **No card data**: only sandbox tokens; real card numbers are rejected with 400.

## Known limitations
HS256 shared secret (no key rotation); tokens in localStorage (D-11); rate limiter is in-memory (use Redis/edge in production); no MFA; no CSP header configured on the Next.js app; sandbox endpoints exist when `NODE_ENV != production`.

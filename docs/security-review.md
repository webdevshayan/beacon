# Beacon adversarial security review — 2026-12-31

Method: the v0.8.0 build was run locally (`next start`, `file:` SQLite, mock OpenRouter from `test/e2e/mock-llm.mjs`) with two real accounts and two workspaces provisioned through the app's own no-JS form-POST flow (the `test/e2e/run.mjs` rig approach). Every attack below was executed over HTTP against the running server; foreign-id form submissions replay the rendered `$ACTION_*` fields exactly like the e2e rig. The builder's 13 ownership tests were treated as a floor — every attack here goes beyond them. Confirmed holes were fixed in-tree (commits `0002088`, `cd6fd4a`, `af53e9f`, `438149f`, `d736aaa`); anything not fixed inline is filed as a GitHub issue.

Verdict legend: **PASS** = attack repelled, no data/behavior leak; **FIXED** = attack succeeded, hole closed in this review; **ISSUE** = attack partially succeeds within documented bounds, tracked on GitHub.

## S1/S2 — cross-workspace IDOR (beyond the builder's suite)

| Attack | Result |
|---|---|
| A opens `/dashboard/runs/{B-run-id}` (RSC) | **PASS** — 404, body contains no B strings |
| A opens `/dashboard/runs/{plausible-ULID}` and `/dashboard/runs/` (empty) | **PASS** — 404 / no data |
| A `removeDomain` form replay with B's domain id | **PASS** — 200 ok-shape, B's domain row survives in DB (0 rows affected) |
| A `removeCompetitor` with B's competitor id | **PASS** — row survives |
| A `deactivateQuery` with B's query id | **PASS** — row stays `active=1` |
| A `regenerateReport` with B's run id | **PASS** — no report row created for B (count unchanged) |
| A dispatch form with extra `workspaceId`/`id` body fields | **PASS** — ignored (Zod strip); run is A-scoped |
| A settings form with foreign `workspaceId` + cap 999999 | **PASS** — extra field ignored; cap > 100000 cents rejected by Zod, A's cap unchanged |
| Empty id, 26-char garbage, 5000-char id through delete actions | **PASS** — Zod rejects, no crash |
| A GET `/api/reports/{B-report-id}/pdf` | **PASS** — 404, byte-identical to the unknown-id 404 page |
| Anon GET `/api/reports/{A-report-id}/pdf` | **PASS** — 401 |
| B's private slug on `/r/{slug}` (anon, as A, and as B itself) | **PASS** — 404 in all three cases, no owner bypass on the public route |
| `/api/og/{B-private-slug}` vs `/api/og/{unknown}` | **PASS** — byte-identical generic fallback PNG |
| `/r/{B-private-slug}/opengraph-image` | **PASS** — generic fallback (200 PNG, zero tenant data) |
| Slug re-assignment | **PASS** — no route or action mutates `reports.slug`; slugs are minted only by `generateSlug()` server-side |

## S3/S4 — public slug surface

| Attack | Result |
|---|---|
| Sequential/short guesses (`/r/1`, `/r/2`, `/r/aaaa`, `/r/AAAA`) | **PASS** — 404 |
| Encoded/traversal (`%2e%2e%2fdashboard`, `..%2Fdashboard`, `%252e%252e%252f…`, `....//dashboard`) | **PASS** — 404, no dashboard content |
| `/r/../dashboard` and `/r/%2e%2e/dashboard` | **PASS** — no dashboard render |
| `/r/` and `/r` (empty slug) | **PASS** — 308→404 chain, no content |
| Unicode slug, `%20`, 1000-char slug, case-mutated and last-char-mutated variants of a live slug | **PASS** — 404 |
| Timing uniformity private vs nonexistent | **PASS** — median 404 latency delta < 25 ms (same SELECT, same generic 404 page) |
| Slug entropy (S4 claim) | **PASS** — 100 000 `generateSlug()` outputs: 100 000 unique, uniform 2-char prefix distribution, all 22-char base64url; all 20 DB report slugs conform |

## S5 — cost sabotage

| Attack | Result |
|---|---|
| `monthlyCostCapCents = 0` then dispatch | **PASS** — BudgetError shape, **no run row, no ledger row** (budget check strictly pre-dispatch/pre-LLM) |
| Sequential cap exhaustion (cap = spent + ~1 estimate) | **PASS** — 1st dispatch creates the run, 2nd is refused pre-dispatch |
| 6 concurrent dispatches with exactly one estimate of headroom | **ISSUE #42** — all 6 passed the cap check on the same `spent` snapshot; run_key dedup merged 2 pairs (4 runs). Overshoot bounded by `RUN_DISPATCH_LIMIT` (12/h) × per-run estimate |
| Same-second dispatch replay (run_key idempotency) | **PASS** — concurrent identical dispatches merge into one run row |
| Per-workspace dispatch flood (16 attempts) | **PASS** — 12 runs created, attempts 13-16 refused (`rate_limits` count persisted) |
| Limiter consumed on blocked/idempotent dispatch | **ISSUE #43** — counter burns without a run; self-DoS only, key is per-workspace |

## S6 — rate limits

| Attack | Result |
|---|---|
| 31 requests/min from one IP to `/r/{slug}` | **PASS** — 429 on request 31 + `Retry-After` (32s) |
| Restart persistence (kill + restart server, re-hammer) | **PASS** — immediate 429 with correct remaining window (DB-backed UPSERT) |
| XFF spoofing to escape the bucket | **PASS** — distinct IPs get distinct buckets; the original IP stays limited |
| **Unauthenticated `POST /api/internal/rate-limit` burning an arbitrary (ip, path) bucket** | **FIXED (0002088)** — was: 35 calls put a victim IP into 429 and exposed bucket counts as an oracle; now 403 without the AUTH_SECRET-derived internal token (middleware sends it, route compares timing-safely) |
| Per-path limiter buckets (`/r/{slug}` → 30/min *per slug*) | **FIXED (0002088)** — keys are now path classes (`r`, `api/og`) |

## S7 — auth/session

| Attack | Result |
|---|---|
| Session token tampering (last-segment flip) | **PASS** — JWE decrypt fails → redirect to `/signin`; PDF route 401 |
| Garbage tokens (`garbage`, `x.y.z`, `alg:none` header), empty cookie | **PASS** — all fail closed to redirect |
| Cookie structure | **PASS** — session cookie is 5-segment JWE (`dir` + `A256CBC-HS512`), payload unreadable client-side; no bare JWT |
| Cookie flags | **PASS** — `HttpOnly`, `SameSite=lax`, `Path=/`, ~30d expiry. `Secure` absent locally because `NEXTAUTH_URL` is http; NextAuth switches to `__Secure-` + `Secure` under https (production Vercel URL) |
| Action POST with foreign `Origin: https://evil.example` | **PASS** — rejected (browser CSRF blocked) |
| Action POST with **no** Origin header + valid cookie | **ISSUE #44** — executes; only reachable by non-browser clients already holding the cookie (≡ session theft) |
| Wrong-password vs nonexistent-user sign-in | **PASS** — uniform status, no timing oracle (both do scrypt or neither) |

## S12 — injection

| Attack | Result |
|---|---|
| SQL strings through `addDomain` (`'; DROP TABLE…`, `' OR '1'='1`, `UNION/**/SELECT`, NUL byte) | **PASS** — `hostInput` regex rejects; nothing stored |
| SQL string through `addQuery` template | **PASS** — stored as inert text; templates never reach SQL (grep confirms zero `${}` interpolation into any `execute()` across `src/`; all statements are Drizzle-bound or static) |
| 5000-char template / 5k-char id / 2 MB junk field | **PASS** — Zod max-length rejects; no crash |
| `__proto__`/`constructor.prototype` in the onboarding JSON payload | **PASS** — Zod strips unknown keys; workspace created with session-derived `ownerEmail` (not the payload's), `Object.prototype` verified clean |
| Wrong types (host as object, queries as string) | **PASS** — Zod rejects (`invalid_type`) |
| Rate-limit endpoint body fuzz (null, numbers, 100 KB strings, 1e9 limit, nested `__proto__`) | **PASS** — 400/200, never 5xx, prototype clean |
| Server Action body > 1 MB | **ISSUE #45** — Next's default limit: client sees 500 (server logs 413); fails closed |

## S7-cross-cutting — headers

| Check | Result |
|---|---|
| Security headers on every response | **FIXED (cd6fd4a)** — the config shipped `headers() => []`: no XFO/nosniff/CSP/HSTS/Referrer-Policy/Permissions-Policy. Now set globally (XFO DENY, nosniff, strict-origin-when-cross-origin, CSP `default-src 'self'` + `frame-ancestors 'none'`, HSTS, Permissions-Policy) and asserted in e2e |

## Environment/config conformance

| Check | Result |
|---|---|
| README env table vs `.env.example` vs `lib/env.ts` | **FIXED (cd6fd4a)** — README said AUTH_SECRET ≥ 32 bytes while env.ts enforced min(16); env.ts now enforces 32 (CI/e2e secrets already ≥ 32, only the two vitest helper defaults needed a bump — a strengthening). `.env.example` gained `AUTH_TRUST_HOST` and `LLM_BASE_URL`, which env.ts reads but the example omitted; README table updated to match |

## Files

- Fixes: commits `0002088` (internal-token + key classes), `cd6fd4a` (headers + secret min), `af53e9f` (SEO — see docs/perf-seo-review.md), `438149f` (perf), `d736aaa` (e2e coverage).
- Issues: #42 (cap TOCTOU), #43 (limiter burn on no-op), #44 (no-Origin action POST), #45 (1 MB body → 500), #46 (`results.id` not ULID), #47 (unbounded scores snapshot load).

## Environment note

The production deployment runs in degraded mode (per-instance ephemeral file DB — Turso not provisioned). All rate-limit and budget guarantees above are **per-instance** in that mode: the DB-backed limiter survives *restart* (verified) but is not shared across instances. This is a deployment gap, not a code gap — Turso provisioning collapses the two instances onto one table and restores the full guarantee.

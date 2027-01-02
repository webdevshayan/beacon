# Issue triage — 2027-01-02

Every open issue was classified against the code at main (tip of 2027-01-02) during a fleet audit. Delivered plan items are marked CLOSE — they will be closed with a comment after this PR merges. Review findings are KEEP with their evidence.

## KEEP (7)

| # | title | why |
|---|-------|-----|
| #42 | [security] Monthly cap TOCTOU under concurrent dispatches allows bounded budget overshoot | Verified unfixed: the monthly-cap check and decrement are still two separate steps in the dispatch path, so concurrent dispatches can overshoot the cap. |
| #43 | [security] Dispatch rate limiter is consumed for blocked and idempotent dispatches | Verified unfixed: blocked/idempotent dispatches still consume limiter budget before the outcome is known. |
| #44 | [security] Server actions execute on POSTs without an Origin header (non-browser clients only) | Verified unfixed: no Origin-header gate exists on server actions at tip. |
| #45 | [quality] Server Action bodies over 1 MB return HTTP 500 instead of 413 | Verified unfixed: oversize Server Action bodies still surface as HTTP 500; no 413 mapping added. |
| #46 | [quality] results.id is Math.random-derived, not ULID — collision risk on the primary key | Verified unfixed: src/engine/runner.ts:140 still derives results.id from Math.random(). |
| #47 | [perf] listRunSnapshots loads every scores row for the workspace (unbounded with run count) | Verified unfixed: src/db/queries/history.ts:26 still selects scores rows with no bound on workspace/run count. |
| #48 | [seo] Sitemap/robots use the per-deployment VERCEL_URL; pin the production alias via NEXT_PUBLIC_APP_URL | Verified unfixed: sitemap/robots still key off the per-deployment VERCEL_URL; the production alias is not pinned. |

## CLOSE (40 — delivered, verified at tip)

Build-plan #1–#40 delivered (spot-checked: #39 → .github/workflows/test.yml:31 `npm run scan:secrets`; #36 → test/helpers/vitest-setup.ts:8 file: SQLite test DB; #34 → src/lib/env.ts:28,65 `LLM_STRONG_MODEL`; #23 → src/db/schema.ts:77-100 results/scores indexes).

- #1 — feat: Scaffold Next.js 15 App Router repo (TS strict, Tailwind, RSC tree)
- #2 — chore: CI workflow — typecheck, lint, build, unit tests on PR and main
- #3 — infra: Vercel project wiring + auto-deploy on main
- #4 — feat: NextAuth v5 credentials provider (scrypt hashing, JWT sessions) + users schema
- #5 — feat: /signin page with error states
- #6 — feat: /onboarding workspace creation flow
- #7 — security: dashboard session gate middleware + auth regression tests
- #8 — feat: domains CRUD (server actions, Zod, ownership checks)
- #9 — feat: competitors CRUD + host normalization + self/duplicate guards
- #10 — feat: queries CRUD with template validation
- #11 — feat: OpenRouter client + model routing env vars
- #12 — feat: citation extraction from message.annotations[].url_citation.url + hostname matcher
- #13 — feat: manual run dispatch — runs/results rows end-to-end with real LLM citations
- #14 — feat: /dashboard/runs list + run detail with raw response viewer
- #15 — infra: Turso provisioning + DATABASE_URL switch (file: local, libsql:// prod)
- #16 — test: OpenRouter response parsing contract test vs recorded fixture
- #17 — feat: queue runner — run_key idempotency, attempts<3, status machine
- #18 — infra: GitHub Actions heartbeat every 10min + Vercel daily cron tick
- #19 — feat: stale-run reaper (heartbeat_at older than 5min)
- #20 — security: CRON_SECRET constant-time auth on /api/queue/run + /api/cron/tick
- #21 — feat: share-of-voice single-query SQL + scores computation
- #22 — feat: /dashboard/history SOV trend chart (client leaf)
- #23 — perf: results/scores indexes + EXPLAIN QUERY PLAN gate
- #24 — feat: revalidateTag after score mutations
- #25 — feat: /r/{slug} public report page (RSC)
- #26 — feat: OG image via @vercel/og edge runtime
- #27 — feat: PDF export via @react-pdf/renderer node runtime
- #28 — infra: Vercel Blob PDF storage with graceful inline fallback
- #29 — security: public report per-IP rate limit + private visibility enforcement
- #30 — perf: report generation <=30s and public LCP <=2.5s budgets
- #31 — feat: cost_ledger logging on every LLM call + /dashboard/costs
- #32 — feat: pre-dispatch run budget + per-workspace monthly cost cap
- #33 — feat: 24h response cache keyed sha256(model, query, params)
- #34 — feat: strong-model opt-in gate (LLM_STRONG_MODEL)
- #35 — feat: rate_limits DB table + 429 helper shared by public + run endpoints
- #36 — test: DB integration tests on DATABASE_URL=file: SQLite
- #37 — test: IDOR security regression suite (cross-workspace denial)
- #38 — docs: README/env refresh per release + doc drift audit
- #39 — chore: secrets scanning + .env.example completeness audit in CI
- #40 — perf: OG render <=1s + edge bundle budget

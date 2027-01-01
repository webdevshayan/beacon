# Beacon Release Plan

Eight milestone releases, smallest-first, each independently deployable and verifiable against the live Vercel URL. Issue numbers refer to `webdevshayan/beacon#N` (backlog created 2026-12-31, #1–#40). Every release ends with: CI green (#2), secrets scan green (#39), `docs/release-plan.md` acceptance evidence appended (#38), tag `vX.Y.Z` pushed.

## v0.1.0 — Scaffold + CI
**Ships**: Next.js 15 App Router scaffold (TS strict, Tailwind, RSC tree per `docs/architecture.md` §3), CI workflow, Vercel project wiring + auto-deploy, full docs set, `.env.example`.
**Issues**: #1 (scaffold), #2 (CI), #3 (Vercel wiring), #39 (secrets scan in CI).
**Acceptance**:
- [ ] `npm run typecheck`, `lint`, `build` all green in CI on PR and main
- [ ] PR opens a Vercel preview; merge to main deploys production
- [ ] Committing a fake `sk-or-` token fails CI (#39)
- [ ] `docs/*` committed and linked from README
**Verify deployed**: `curl -s https://beacon-liard-eight.vercel.app/` returns the landing HTML; no `/api` yet.

## v0.2.0 — Auth + onboarding
**Ships**: NextAuth v5 credentials provider (scrypt, JWT sessions), users schema, `/signin`, `/onboarding` (workspace + domain + competitors + queries in one tx), dashboard session gate.
**Issues**: #4 (auth core), #5 (signin), #6 (onboarding), #7 (session gate + auth tests).
**Acceptance**:
- [ ] Signup/signin/signout flow works end-to-end on preview
- [ ] Passwords stored as `scrypt$N$r$p$salt$dk`; JWT signed with `AUTH_SECRET`
- [ ] Unauthenticated `/dashboard` redirects to `/signin`
- [ ] Onboarding tx rolls back on partial failure
**Verify deployed**: `curl -s -o /dev/null -w "%{http_code}" https://beacon-liard-eight.vercel.app/dashboard` -> `307` (redirect to signin).

## v0.3.0 — Domains + competitors + queries
**Ships**: domains CRUD, competitors CRUD (normalization + self/duplicate guards), queries CRUD with template validation.
**Issues**: #8 (domains), #9 (competitors), #10 (queries).
**Acceptance**:
- [ ] Hosts normalize (`www.acme.com` -> `acme.com`), `UNIQUE(workspace_id, host)` holds
- [ ] Own domain rejected as competitor; malformed hosts rejected by Zod
- [ ] Template must contain a placeholder; inactive queries excluded later
- [ ] Cross-workspace ids unreachable (IDOR suite #37 red/green evidence)
**Verify deployed**: signed-in session, server action round-trip via dashboard UI; DB shows normalized rows.

## v0.4.0 — Manual run end-to-end with real LLM citations
**Ships**: OpenRouter client + model routing, citation extraction from `message.annotations[].url_citation.url`, manual "Run audit" producing runs/results rows with raw responses, runs list + detail pages, Turso/`DATABASE_URL` switch.
**Issues**: #11 (client + routing), #12 (citation extraction), #13 (manual dispatch E2E), #14 (runs UI), #15 (Turso wiring), #16 (parsing contract test).
**Acceptance**:
- [ ] Real `perplexity/sonar` call yields annotations parsed into `domain_present`/`citations_count`/`position`
- [ ] `raw_response` stored verbatim; contract test (#16) passes offline in CI
- [ ] `DATABASE_URL=file:` works locally/CI, `libsql://` on Vercel
- [ ] Failed query marks run `failed` with error text
**Verify deployed**: trigger run in dashboard; `curl -s https://beacon-liard-eight.vercel.app/dashboard/runs` (session) shows the run; DB row count `results == queries × (1 + competitors)`.

## v0.5.0 — Cron + idempotency + retry
**Ships**: queue runner (`run_key` UNIQUE idempotency, attempts<3, status machine), Actions heartbeat every 10min + Vercel daily tick, stale-run reaper, CRON_SECRET constant-time auth, DB integration tests on `file:` SQLite.
**Issues**: #17 (runner), #18 (pulse workflows), #19 (reaper), #20 (cron auth), #36 (DB integration tests).
**Acceptance**:
- [ ] Double-dispatch of the same `run_key` creates exactly one run
- [ ] Killing a run mid-flight: next heartbeat (<=10min) requeues it via reaper
- [ ] Missing/wrong `CRON_SECRET` -> 401 before any DB work; `timingSafeEqual` in code review
- [ ] Integration suite green in CI with only `DATABASE_URL=file:/tmp/test.db`
**Verify deployed**:
```bash
curl -s -X POST https://beacon-liard-eight.vercel.app/api/queue/run                                # 401
curl -s -X POST https://beacon-liard-eight.vercel.app/api/queue/run -H "Authorization: Bearer $CRON_SECRET"
# -> {"picked":0,...} then with a queued run -> picked:1, succeeded:1
```

## v0.6.0 — Share-of-voice SQL + history chart
**Ships**: canonical single SOV query (window function, SQLite dialect) writing `scores`, `/dashboard/history` trend chart (client leaf), indexes + EXPLAIN QUERY PLAN gate, `revalidateTag` after score mutations.
**Issues**: #21 (SOV SQL + scores), #22 (history chart), #23 (indexes + plan gate), #24 (revalidateTag).
**Acceptance**:
- [ ] SOV computed by exactly one statement; matches manual fixture computation; no `::float` anywhere
- [ ] `EXPLAIN QUERY PLAN` gate in CI shows index usage (no full scan at 10k results)
- [ ] New run -> scores appear on history without reload (tag invalidation works)
- [ ] `UNIQUE(run_id, domain)` makes re-scoring idempotent
**Verify deployed**: two runs on different days; history chart shows both points; DB `scores` rows equal `runs × domains`.

## v0.7.0 — Public report + OG + PDF
**Ships**: `/r/{slug}` public report page, OG image via `@vercel/og` edge, PDF export via `@react-pdf/renderer` node runtime, Vercel Blob with graceful inline fallback, public per-IP rate limiting + visibility enforcement, performance budgets, IDOR regression suite completed.
**Issues**: #25 (public page), #26 (OG), #27 (PDF), #28 (Blob + fallback), #29 (rate limit + visibility), #30 (perf budgets), #40 (OG <=1s), #37 (IDOR suite final scope).
**Acceptance**:
- [ ] Random 22-char slugs; sequential/guessable/private -> 404 on page, PDF, and OG alike
- [ ] PDF <=30s; OG p95 <=1s; public LCP <=2.5s measured (evidence in this file)
- [ ] Blob missing -> inline streaming works, no user-visible error
- [ ] 31st request/min from one IP -> 429 + `Retry-After`
- [ ] #37 suite green: every path denies cross-workspace access
**Verify deployed**:
```bash
curl -s -o /dev/null -w "%{http_code}" https://beacon-liard-eight.vercel.app/r/{public_slug}      # 200
curl -s -o /dev/null -w "%{http_code}" https://beacon-liard-eight.vercel.app/r/unknownslug        # 404
curl -s -I https://beacon-liard-eight.vercel.app/r/{public_slug}/opengraph-image | head -1        # 200, image/png
curl -s -o /tmp/r.pdf -w "%{http_code}" -H "Cookie: <session>" \
  https://beacon-liard-eight.vercel.app/api/reports/{id}/pdf                                      # 200 application/pdf
```

## v0.8.0 — Cost guardrails + costs dashboard
**Ships**: `cost_ledger` on every call + `/dashboard/costs`, pre-dispatch run budget + per-workspace monthly cap, 24h response cache, strong-model opt-in gate, shared `rate_limits` helper, docs/env refresh.
**Issues**: #31 (ledger + costs page), #32 (budgets + caps), #33 (response cache), #34 (strong-model gate), #35 (rate limiter), #38 (docs/env refresh).
**Acceptance**:
- [ ] Failed and cache-hit calls both appear in ledger (audit completeness)
- [ ] Run exceeding `RUN_BUDGET_USD` or monthly cap rejected **before any LLM call**
- [ ] Cache hit within 24h skips OpenRouter (0 cost, `cache_hit` ledger row); TTL expiry enforced
- [ ] Default runs never use `LLM_STRONG_MODEL`; opt-in requires explicit price confirmation
- [ ] `/dashboard/costs` matches ledger sums exactly
**Verify deployed**: trigger a run twice within TTL -> second shows `cache_hit`; set cap to $0.01 -> dispatch rejected with budget message before any spend in ledger.

## Sequencing constraints

- #37 (IDOR suite) starts in v0.3.0 and grows with each surface; final full scope lands with v0.7.0.
- #15 (Turso) must precede the first production run (v0.4.0); local dev always uses `file:`.
- #18 (heartbeat) is prerequisite for v0.5.0 verification; #3 (Vercel wiring) for everything.
- Performance budgets #30/#40 are release-blocking, measured on staging URLs and recorded here.

---

## Acceptance evidence (build log, 2026-12-31)

| Check | Result |
|---|---|
| `npx tsc --noEmit` (TS strict + `noUncheckedIndexedAccess`) | clean |
| `npm run lint` (eslint flat config incl. RSC-boundary `no-restricted-imports`) | clean |
| `npm run build` (Next 15.5 production build) | green |
| `npm test` (vitest, offline, `file:` SQLite per-file isolation) | 105 tests / 14 files green |
| `npm run check:query-plan` (#23) | SOV statement uses `SEARCH results USING INDEX idx_results_run`; queue picker uses `idx_runs_status_queued`; no full scans at 10k rows |
| `npm run scan:secrets` (#39) | clean (105 tracked files; committing a fake `sk-or-` token fails CI) |
| `npm run test:e2e` (offline; fixture-backed mock OpenRouter; real server, real forms) | 38 checks green |

E2E coverage highlights (all over plain HTTP, no-JS form replay):
signup -> session cookie -> onboarding one-tx (host normalization verified in DB) -> manual dispatch (inline drain -> `succeeded`) -> `results == queries x (1+competitors)` -> scores (fixture SOV 1.0 for the cited domain) -> runs list/detail with raw_response -> `/api/queue/run` 401/401/200{idempotent} -> private report 404, public report 200 with fixture data -> edge OG + `/api/og` PNG (generic fallback for foreign slugs, zero tenant data) -> PDF 401/200 `application/pdf` (payload starts `%PDF-`) -> 31st request/min from one IP -> 429 + `Retry-After` -> ledger shows real fixture cost (387 micros per sonar call).

## Engine-vs-spec deviations (documented, deliberate)

1. **OG engine import**: `next/og` (the `@vercel/og` engine bundled with Next) instead of importing `@vercel/og` directly — same satori/wasm renderer, one less dependency to pin.
2. **History chart**: small hand-rolled client SVG leaf (`components/charts/SovTrend.tsx`) instead of recharts — fewer deps, smaller bundle, same RSC-leaf contract.
3. **Edge OG data access**: `opengraph-image.tsx` is edge-runtime; it resolves slugs via `@libsql/client/web` against `libsql://` in production, and renders the generic (tenant-data-free) fallback when the DB is a local `file:` path — edge runtime cannot open local SQLite. The node `/api/og/{slug}` mirror always renders the branded image (e2e verifies both).
4. **Blob signed URLs**: Vercel Blob public URLs are unguessable random tokens rather than short-TTL signatures; the PDF route still requires session + ownership BEFORE minting/redirecting, and inline streaming (the default without a token) is the fully gated path.
5. **Public rate limiting**: enforced in edge middleware via the node-runtime `/api/internal/rate-limit` endpoint (edge cannot open SQLite); the limiter itself is the DB-backed single-UPSERT per S6.
6. **Canonical SOV statement**: implemented verbatim plus two projected aggregates (`SUM(hits) AS hits, SUM(total) AS total`) in the outer SELECT so the `scores` upsert can store hits/total — still exactly one statement with the same CTE and window function.

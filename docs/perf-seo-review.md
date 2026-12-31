# Beacon performance & SEO review — 2026-12-31

Method: production build (`next build` → `next start -p 3100`) against a `file:` SQLite DB, mock OpenRouter (`test/e2e/mock-llm.mjs`). Latencies are medians/p95 over 10 sequential requests with a fresh XFF IP per `/r/*` sample so the public rate limiter never 429s a sample.

## Measured numbers vs targets

| Surface | Target | Measured (median) | Measured (p95) | Verdict |
|---|---|---|---|---|
| `/r/{slug}` total | report ≤ 30 s | **16 ms** | 20 ms | PASS |
| `/r/{slug}` TTFB (raw socket) | LCP ≤ 2.5 s | **14 ms** | 21 ms | PASS |
| `/r/{slug}` page weight | — | 27.0 KB (inline SVG, zero client JS on the route) | — | PASS |
| `/api/og/{slug}` (node mirror) | ≤ 1 s | **117 ms** | 231 ms | PASS |
| `/r/{slug}/opengraph-image` (edge) | ≤ 1 s | **105 ms** | 241 ms | PASS |
| `/` landing | — | 5 ms | 53 ms | PASS |
| `/dashboard` | — | 15 ms | 39 ms | PASS |
| `/dashboard/runs` | — | 14 ms | 19 ms | PASS |
| `/dashboard/costs` | — | 17 ms | 24 ms | PASS |
| `/dashboard/domains` | — | 13 ms | 16 ms | PASS |
| Run pipeline (dispatch → drain → score → report, 3 cache-miss queries via mock LLM) | ≤ 30 s | **76 ms** wall (real sonar ≈ 2-5 s/call → 3 queries ≈ 6-15 s, inside budget) | — | PASS |
| `scripts/check-query-plan.mjs` (10k-row gate) | no SCAN | `SEARCH results USING INDEX idx_results_run`, `SEARCH runs USING INDEX idx_runs_status_queued` — zero full scans | — | PASS |

Note: locally the edge `opengraph-image` renders the generic fallback by design (`lib/og/edge-data.ts` short-circuits non-`libsql://` URLs so the edge bundle never touches a file DB); the node mirror at `/api/og/{slug}` renders the real tenant payload and is what the ≤1 s budget was measured against.

## Fixes applied this review

1. **`perf: dedupe public report loader with React cache` (`438149f`)** — `generateMetadata` and the `/r/{slug}` page both called `loadPublicReportBySlug`, running `buildReportData` (5 queries) twice per render. Wrapped in React `cache()`: `/r/{slug}` median 27 ms → **16 ms**, p95 76 ms → **20 ms**.
2. SEO work (`af53e9f`) adds ~2.1 KB of meta markup to the public page; total weight remains 27 KB and all numbers above are post-fix.

## Remaining gaps (filed, not fixed inline)

- **#47 [perf]** — `listRunSnapshots` loads every `scores` row for the workspace instead of only the last N succeeded runs. Linear growth with run count; harmless at MVP scale (50 runs × ≤6 domains), worth an `IN (… LIMIT n)` join before scale-up.
- Canonical/OG absolute URLs on **statically prerendered** pages (landing) are baked from build-time env. The Vercel project sets neither `NEXTAUTH_URL` nor `NEXT_PUBLIC_APP_URL`, so the final fix (`cb6fd36`) threads the auto-injected `VERCEL_URL` into the `APP_URL` fallback chain — verified live: robots.txt/sitemap.xml now emit absolute URLs. Residual nit (#48): the resolved hostname is the per-deployment URL rather than the production alias; setting `NEXT_PUBLIC_APP_URL` in project env pins it.

## SEO state after review

| Item | Before | After |
|---|---|---|
| `<title>` on `/` and `/r/{slug}` | present (layout/report) | kept; report title asserted in e2e |
| meta description | root layout only | report-specific description on `/r/{slug}` |
| canonical | missing everywhere | `/` and `/r/{slug}` (absolute via `metadataBase`) |
| OG meta | `og:title` + relative image, `metadataBase` warning on every render | `og:title/description/url/type/image` (absolute, image → `/r/{slug}/opengraph-image`) + Twitter `summary_large_image`; warning gone |
| robots.txt | missing | allows `/`, disallows `/dashboard /onboarding /signin /api`, sitemap ref |
| sitemap.xml | missing | dynamic; `/` + **public reports only** (`visibility='public'` predicate = the page's predicate; private reports can never be listed) |
| JSON-LD | — | `Article` block on the public report |
| noindex | — | 404 slugs render `noindex` metadata |

## Quality gates after all fixes

`npm run typecheck` ✓ · `npm run lint` ✓ · `npm test` (105 tests) ✓ · `npm run scan:secrets` ✓ · `npm run build` ✓ · `npm run check:query-plan` ✓ · `npm run test:e2e` (56 checks) ✓ — all from the tree at `d736aaa`. E2E gained assertions for the report `<title>`/description/canonical/og:image/twitter card/JSON-LD, robots.txt shape, public-only sitemap contents, all six security headers, and the token-gated internal rate-limit endpoint.

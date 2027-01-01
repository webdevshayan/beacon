# How Beacon computes AI-search share of voice in one SQL statement

AI assistants are the first place buyers now ask questions, and the answers cite a handful of domains and ignore the rest — with no Search Console in sight. Businesses can't see whether AI search mentions them. Beacon makes it measurable: register your domain, competitors, and your customers' questions; Beacon asks an AI search API on schedule and turns citations into a share-of-voice score. The metric is one SQL statement.

## The pipeline

- **Onboard** — one primary domain, up to 5 competitors, templates like `best {category} in {city}`.
- **Run** — each template expands into a `perplexity/sonar` call via OpenRouter; citations from `message.annotations[].url_citation.url` are hostname-matched; every response is stored verbatim.
- **Score** — the statement below writes SOV and rank per domain into `scores`.
- **Pulse** — cron dispatches runs (GitHub Actions every 10 min, Vercel daily); `run_key` UNIQUE merges duplicate dispatches.
- **Guardrails** — per-run budget and monthly cap checked before any LLM call, a 24-hour response cache, and a ledger row for every call (failures and cache hits included).

## The query

```sql
WITH per_run AS (
  SELECT run_id, domain,
         CAST(COUNT(*) FILTER (WHERE domain_present) AS REAL) AS hits,
         CAST(COUNT(*) AS REAL)                               AS total
  FROM results
  WHERE workspace_id = $1 AND run_id IN (...)
  GROUP BY run_id, domain
)
SELECT domain,
       SUM(hits) / NULLIF(SUM(total), 0) AS sov,
       RANK() OVER (ORDER BY SUM(hits) / NULLIF(SUM(total), 0) DESC) AS rank
FROM per_run
GROUP BY domain;
```

Line by line:

- **`per_run` CTE** — one row per (run, domain); `COUNT(*) FILTER (WHERE domain_present)` counts cited samples, `COUNT(*)` counts all.
- **`CAST(... AS REAL)`** — SQLite integer `/` truncates; the dialect is locked repo-wide (no `::float`).
- **`WHERE workspace_id = $1 AND run_id IN (...)`** — tenant and run-window scoping, parameter-bound only; still one statement.
- **Outer `GROUP BY domain`** — sums across runs, so SOV covers the whole window, not one run.
- **`NULLIF(SUM(total), 0)`** — guards zero division on empty runs.
- **`RANK() OVER (ORDER BY ... DESC)`** — ranks domains by SOV; ties share a rank deterministically (display ties break by domain ascending).
- **`UNIQUE(run_id, domain)`** — scores are upserted, so re-scoring a run is idempotent; CI gates the statement with `EXPLAIN QUERY PLAN` at 10k rows (index-only, zero full scans).

## Determinism is the contract

The model produces observations; the database produces the metric. Every row keeps the verbatim model response, so scores recompute identically offline — nothing in the metric is generated text. Degradation: unknown slugs render a byte-identical generic 404, foreign OG slugs render a byte-identical tenant-data-free fallback PNG, and missing Blob config falls back to inline PDF streaming.

## Security

Before shipping we ran ~85 live adversarial checks: cross-tenant IDOR, slug enumeration, cost sabotage, rate limits, auth, injection. Two real vulnerabilities surfaced, both in rate-limit plumbing: an unauthenticated internal endpoint that let anyone burn another IP's request bucket — a free DoS oracle — and per-slug limiter buckets that multiplied the public limit. Both fixed: the endpoint now requires an `AUTH_SECRET`-derived token compared timing-safely, and limiter keys are path classes, not raw paths. It also caught the app shipping with no security headers; six now ship, asserted in E2E. The rest held: IDOR failed; 100,000 generated slugs were all unique.

## Measured performance

Production build, mocked LLM (real sonar ~2–5 s/call; 3-query run ~6–15 s, inside budget):

| Surface | Target | Median | p95 |
|---|---|---|---|
| `/r/{slug}` total | report ≤ 30 s | 16 ms | 20 ms |
| `/r/{slug}` TTFB | LCP ≤ 2.5 s | 14 ms | 21 ms |
| `/r/{slug}` page weight | — | 27.0 KB, zero client JS | — |
| `/api/og/{slug}` (node) | ≤ 1 s | 117 ms | 231 ms |
| `/r/{slug}/opengraph-image` (edge) | ≤ 1 s | 105 ms | 241 ms |

## Stack

| Layer | Choice |
|---|---|
| App | Next.js 15 App Router, TypeScript strict, RSC-first (zero client JS on the public route) |
| Data | Turso/libSQL (SQLite dialect) + Drizzle ORM — `file:` in dev/CI, `libsql://` in production |
| Auth | NextAuth v5 credentials, scrypt hashes, JWE session cookies |
| LLM | OpenRouter → `perplexity/sonar`, citations from `url_citation.url` |
| Jobs | GitHub Actions heartbeat (10 min) + Vercel cron; `run_key` idempotency, retry cap, reaper |
| Media | Edge OG via `next/og`; PDF via `@react-pdf/renderer` with inline fallback |
| Tests | 105 vitest tests + 56 offline E2E checks; EXPLAIN QUERY PLAN gate; secrets scan in CI |

## Try it

Live: **https://beacon-liard-eight.vercel.app** (runs on Turso/libSQL). Locally, the seed script builds a demo workspace with a public report and zero LLM spend:

```bash
git clone https://github.com/webdevshayan/beacon.git && cd beacon
npm install && cp .env.example .env   # fill AUTH_SECRET + OPENROUTER_API_KEY
DATABASE_URL=file:./data/beacon.db npm run seed
npm run dev
```

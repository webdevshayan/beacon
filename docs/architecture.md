# Beacon Architecture

Beacon audits AI-search visibility: workspaces register a domain + competitors, Beacon periodically asks an AI search API real customer-style queries (`best {category} in {city}`), and measures how often the AI cites their domain vs competitors (share-of-voice), with history, public report pages, OG images, PDF export, and hard cost guardrails.

Status: v0.8.0 target spec. Milestone map: `docs/release-plan.md`. Schema: `docs/data-model.md`. Pipeline: `docs/run-engine.md`. Threat model: `docs/security.md`. Routes: `docs/api.md`.

## 1. Stack decisions

| Decision | Choice | Rationale (why not alternatives) |
|---|---|---|
| Framework | Next.js 15, App Router, React 19 | RSC-by-default keeps data fetching server-side (no client API leakage), Server Actions remove a hand-written mutation API layer; Pages Router lacks RSC and parallel route streaming. |
| Language | TypeScript `strict: true`, `noUncheckedIndexedAccess` | Auditor math (SOV, cost) must not silently coerce; strict mode catches undefined index reads that would produce NaN scores. |
| Styling | Tailwind CSS v4 | Utility classes compile to what ships; no CSS-in-JS runtime cost on the public report page where LCP budget (<=2.5s) applies. |
| DB | Turso (libSQL) via `@libsql/client` + Drizzle ORM | Dialect = SQLite. `DATABASE_URL=file:<path>` runs local dev and CI with zero provisioning (Turso platform API is not provisionable from this sandbox); same code runs `libsql://...` in production. Drizzle gives typed schema + parameterized SQL without a heavyweight migration runtime. Prisma's Rust engine is fat for serverless; Knex has no typed schema. |
| Auth | NextAuth v5 (`auth.js`), **credentials provider**, scrypt hashing (`node:crypto.scryptSync`), **JWT session strategy** | Credentials is the only provider that fits self-serve signup without OAuth app review. JWT (stateless) sessions survive serverless instance recycling and let middleware run on edge without a DB roundtrip. scrypt is in Node core (no bcrypt native build issues on Vercel). Session JWT signed HS256 with `AUTH_SECRET`. |
| Scheduling | **Dual pulse**: (a) Vercel Cron `POST /api/cron/tick` once daily; (b) GitHub Actions `cron: */10 * * * *` `POST /api/queue/run` with `Authorization: Bearer $CRON_SECRET` | Hobby plan caps Vercel crons at 1/day, which cannot power a queue pulse. Actions cron every 10min is the real heartbeat; the daily Vercel tick does maintenance (cache prune, stale-run reaping deep pass). Both endpoints call the same `drainQueue()`. |
| OG images | `@vercel/og` (`ImageResponse`) on **edge runtime** via `r/[slug]/opengraph-image.tsx` | Renders Svelte-free JSX to PNG at the edge in <1s; a node-runtime Puppeteer screenshot pipeline is 5-10s and memory-heavy. Edge runtime imports only slug-lookup config, never DB credentials. |
| PDF | `@react-pdf/renderer` in **nodejs runtime** (`/api/reports/{id}/pdf`) | Deterministic React-to-PDF in pure JS; Puppeteer/Playwright screenshot PDFs are heavy and flaky on serverless. Edge cannot run it — hence explicit nodejs runtime declaration. |
| PDF storage | Vercel Blob (`@vercel/blob`) when `BLOB_READ_WRITE_TOKEN` is present, **graceful degradation** otherwise | `pdf_status='stored'` + short-TTL signed URL when token exists; `pdf_status='inline'` streams regeneration on demand when missing. Feature is usable with zero Blob config. |
| Validation | Zod on every server action and API route body | One schema doubles as the type source (`z.infer`) and the runtime guard for IDOR-adjacent input tampering. |
| Charts | recharts behind `use client` leaf components | Only package needed for SOV trend lines; kept out of RSC bundle except at leaves. |
| Rate limiting | DB-backed `rate_limits` table | Serverless instances are ephemeral — in-memory limits reset on every cold start. DB-backed survives recycle and works identically on `file:` and `libsql://`. |
| IDs | ULID (TEXT) via `ulid` package, generated client-of-DB | Sortable, opaque, no `AUTOINCREMENT` coupling; 26-char Crockford base32. |
| Time | epoch-ms INTEGER columns | Uniform across dialects; avoids SQLite DATE string sorting pitfalls. |

Explicitly **not** used: PostgreSQL-only syntax anywhere (including `::float` casts — the SOV SQL uses `CAST AS REAL`); in-memory rate limiting; `NEXT_PUBLIC_`-prefixed secrets.

## 2. Runtime topology

```
                 ┌───────────────────────────── GitHub Actions ─────────────────────────────┐
                 │  cron */10 * * * *   curl -X POST /api/queue/run -H "Authorization: Bearer $CRON_SECRET"   │
                 └───────────────────────────────────┬───────────────────────────────────────┘
                                                     ▼
Browser ── RSC pages ──► Next.js (Vercel) ──► drainQueue() ──► run-engine pipeline
  │                         ▲     │                              │  (expand → OpenRouter sonar →
  │ server actions (Zod) ───┘     │ daily: /api/cron/tick        │   citations → results rows →
  ▼                              │        ▼                     │   SOV SQL → scores → ledger)
NextAuth v5 JWT session          │   cache prune, reaper        ▼
                                 │                        Turso/libSQL  ──►  Vercel Blob (PDFs)
Public ─► /r/{slug} (RSC) ───────┤                        (Drizzle)
       └► /r/{slug}/opengraph-image.tsx  ── edge runtime (@vercel/og)
       └► /api/reports/{id}/pdf           ── node runtime (@react-pdf/renderer)
```

## 3. Module / file map

```
src/
  middleware.ts                     # session gate: /dashboard/*, /onboarding -> /signin when no JWT
  app/
    layout.tsx  globals.css
    page.tsx                        # /        marketing landing (RSC)
    (auth)/signin/page.tsx          # /signin  credentials form -> server action
    (auth)/onboarding/page.tsx      # /onboarding workspace + domain + competitors + queries
    dashboard/
      layout.tsx                    # sidebar shell, session-required
      page.tsx                      # overview: latest run SOV snapshot, run button
      domains/page.tsx              # domains + competitors CRUD
      runs/page.tsx                 # run list
      runs/[id]/page.tsx            # run detail: per-query results, raw_response viewer
      history/page.tsx              # SOV trend chart (client leaf)
      costs/page.tsx                # month-to-date ledger, caps, cache hits
      settings/page.tsx             # workspace name, monthly cap, strong-model opt-in, report visibility
    r/[slug]/page.tsx               # public report (RSC, slug lookup only)
    r/[slug]/opengraph-image.tsx    # edge runtime OG (also mirrored at /api/og/[slug]/route.ts)
    api/
      health/route.ts               # GET  liveness + db ping
      queue/run/route.ts            # POST CRON_SECRET bearer -> drainQueue()
      cron/tick/route.ts            # POST CRON_SECRET/Vercel cron -> maintenance + drainQueue()
      reports/[id]/pdf/route.ts     # GET  session-gated PDF (node runtime)
      og/[slug]/route.ts            # GET  edge OG fallback path
  actions/
    auth.ts                         # signIn, signOut, signUp (scrypt)
    workspaces.ts                   # createWorkspace (onboarding tx), updateSettings
    domains.ts                      # addDomain, removeDomain, addCompetitor, removeCompetitor
    queries.ts                      # addQuery, updateQuery, deactivateQuery
    runs.ts                         # dispatchRun (manual), regenerateReport
  db/
    index.ts                        # singleton @libsql/client + drizzle(); reads DATABASE_URL
    schema.ts                       # all tables (docs/data-model.md)
    migrate.ts                      # drizzle-kit runner
    queries/
      sov.ts                        # canonical single SOV SQL
      runs.ts  results.ts  reports.ts  ledger.ts  cache.ts  ratelimit.ts
  engine/
    config.ts                       # model routing, price map, budgets from env
    expand.ts                       # template -> query text
    llm.ts                          # OpenRouter OpenAI-compatible client
    citations.ts                    # annotations -> hostname match (parent-domain aware)
    runner.ts                       # run one run: expand -> calls -> results rows
    score.ts                        # SOV SQL -> scores rows
    ledger.ts                       # cost_ledger writer + month-to-date reader
    queue.ts                        # drainQueue(): claim queued/stale runs, dispatch, retry
  lib/
    env.ts                          # zod-validated process.env (server only)
    auth.ts                         # NextAuth v5 config (credentials, JWT strategy)
    password.ts                     # scryptSync hash/verify, per-user salt, N/r/p embedded
    session.ts                      # getSessionWorkspace() helper used by ALL queries
    slug.ts                         # 16 random bytes -> base64url (reports, workspaces)
    ulid.ts                         # id factory
    host.ts                         # normalizeHost, hostMatches (www/parent-domain)
    ratelimit.ts                    # fixed-window DB limiter + 429 helper
    cachekey.ts                     # sha256(model|query|params) cache keys
    errors.ts                       # error envelope + user-facing messages
  components/
    ui/                             # button, card, input, table, badge, dialog (RSC-safe)
    charts/SovTrend.tsx             # "use client" recharts leaf
    charts/DomainBars.tsx           # "use client" recharts leaf
    export/PdfButton.tsx            # "use client" triggers /api/reports/{id}/pdf
    forms/                          # client wrappers around server actions (useActionState)
test/                               # vitest unit + integration (file: SQLite) + fixtures/
docs/                               # this doc set
.github/workflows/{ci.yml, heartbeat.yml, deploy.yml}
vercel.json                         # crons: [{ path: "/api/cron/tick", schedule: "0 6 * * *" }]
```

## 4. RSC rules (enforced, non-negotiable)

1. **RSC by default.** Every page and component is a Server Component unless it *must* be interactive. No `"use client"` above `components/charts/`, `components/export/`, or `components/forms/` leaf files.
2. `"use client"` is permitted ONLY at leaf nodes that need it: chart components (recharts needs the DOM), export buttons (`fetch` + download), form wrappers (`useActionState`). These leaves receive **plain serializable props** (arrays/objects of primitives) from their RSC parent — never ORM rows, never functions, never secrets.
3. Client components never fetch. All data flows RSC -> props. The only client-side network calls allowed: `PdfButton` posting to `/api/reports/{id}/pdf` and nothing else.
4. No `"use client"` file imports `db`, `lib/env`, or anything touching `OPENROUTER_API_KEY`/`CRON_SECRET`. ESLint rule `no-restricted-imports` per directory enforces this; CI fails on violation.
5. Async server data is awaited in RSC pages; pass-through wrappers (`async function Page() { const d = await getData(); return <Chart data={d}/> }`) are the only bridge across the RSC/client boundary.

## 5. Server actions with Zod

Every mutation lives in `src/actions/*.ts` as a server action with this exact shape:

1. `const session = await auth(); if (!session) redirect("/signin")` — middleware is convenience, actions re-check.
2. Resolve `workspaceId` **from the session**, never from the payload: `const ws = await getSessionWorkspace()`.
3. Parse inputs with the action's Zod schema (`safeParse`); malformed input -> typed error state, no DB touch.
4. Every read-modify-write statement includes `where workspace_id = ws.id` (IDOR invariant, `docs/security.md` S1-S2).
5. On success: `revalidateTag("sov:{workspaceId}")` / `revalidateTag("runs:{workspaceId}")` (score mutations) or `revalidatePath()` (pure UI mutations), then `revalidateTag("report:{slug}")` when the affected workspace has a public report.
6. Return `useActionState`-compatible `{ ok, error }` envelopes; user-facing strings come from `lib/errors.ts`.

Example contract (domains): `addDomain(input: unknown) -> Promise<ActionResult>`; Zod: `z.object({ host: z.string().min(1).max(253) })`; normalizes host; rejects competitor duplicate; inserts `ULID, workspace_id, host, is_primary=0, now()`.

## 6. Caching and revalidation

| Layer | Mechanism | Key | Invalidated by |
|---|---|---|---|
| LLM response cache | `cache` table, 24h TTL | `sha256(model + "\|" + query + "\|" + params)` | TTL expiry only (read-time check); pruned daily by `/api/cron/tick` |
| Dashboard data | `revalidateTag` per workspace | `sov:{workspaceId}`, `runs:{workspaceId}`, `costs:{workspaceId}` | score/run/ledger mutations |
| Public report | `revalidateTag` per slug | `report:{slug}` | report regeneration |
| OG image | edge fetch of slug -> title/sov snapshot | implicit per-request, no ISR | n/a (cheap) |

Cache keys never contain `workspace_id` or tenant payloads (`docs/security.md` S8): the same query text may legitimately share an OpenRouter response across workspaces because the answer reflects the public web, not tenant data. Scoring always recomputes from tenant-owned `results` rows.

## 7. Deployment topology

- **Vercel** hosts everything; project env vars per `.env.example`. Node 20 runtime; `r/[slug]/opengraph-image.tsx` and `/api/og/[slug]` pinned to edge; `/api/reports/{id}/pdf` pinned to nodejs.
- **GitHub Actions**: `ci.yml` (typecheck/lint/build/test + secrets scan + EXPLAIN QUERY PLAN gate), `heartbeat.yml` (10-min queue pulse), `deploy.yml` (tag push -> prod assumed via Vercel Git integration).
- **Turso** production DB; `DATABASE_URL=file:/tmp/dev.db` (or any writable path) for local/CI. No dialect forks: all SQL is libSQL-compatible (see SOV note in `docs/data-model.md` §4).
- **Cost surfaces**: every outbound LLM dollar is logged (`cost_ledger`) and visible in `/dashboard/costs`; caps enforced pre-dispatch (`docs/run-engine.md` §5).

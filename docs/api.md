# Beacon Route Surface

All mutations go through **server actions** (not mutation API routes). API routes exist only where a non-browser caller or non-HTML response is required. Auth matrix: `[S]` session required, `[C]` CRON_SECRET bearer, `[P]` public (rate-limited).

## 1. Pages (RSC)

| Route | Auth | Purpose | Notes |
|---|---|---|---|
| `/` | [P] | Marketing landing | pitch, CTA -> `/signin` |
| `/signin` | [P] | Credentials form -> server action | inline error states (#5) |
| `/onboarding` | [S] | Create workspace + primary domain + <=5 competitors + 3 sample queries | one transaction (#6) |
| `/dashboard` | [S] | Overview: latest run SOV snapshot, run-now button | `sov:{ws}` tag |
| `/dashboard/domains` | [S] | Domains + competitors + queries CRUD UI | server actions |
| `/dashboard/runs` | [S] | Run list: status, attempts, cost, timing | tenant-scoped |
| `/dashboard/runs/[id]` | [S] | Run detail: per-query results, citations, raw_response viewer | ownership-checked |
| `/dashboard/history` | [S] | SOV trend chart (client leaf `SovTrend`) | RSC passes plain arrays |
| `/dashboard/costs` | [S] | Month-to-date ledger by kind/model, caps, cache hits | (#31) |
| `/dashboard/settings` | [S] | Workspace name, monthly cap, strong-model opt-in (with price confirmation), report visibility | (#34) |
| `/r/{slug}` | [P] | Public report (SOV table, trend, citations) | slug lookup, private -> 404, per-IP rate limit (#25, #29) |
| `/r/{slug}/opengraph-image` | [P] | Edge OG image (`@vercel/og`) | foreign/private -> generic fallback (#26) |

Middleware gates `/dashboard/*` and `/onboarding` (redirect `/signin`); server actions re-check anyway (#7).

## 2. Server actions (src/actions/*.ts)

| Action | Input (Zod) | Effect | Tags revalidated |
|---|---|---|---|
| `auth.signUp` | email, password(>=10) | user + workspace-less session | — |
| `auth.signIn` | email, password | JWT session | — |
| `auth.signOut` | — | clear session | — |
| `workspaces.create` | name, host, competitors[], queries[] | tx: workspace + domains + competitors + queries | — |
| `workspaces.updateSettings` | name?, monthlyCostCapCents?, strongModelEnabled?, reportVisibility? | settings row | `costs:{ws}` |
| `domains.add` | host | normalize + insert | `sov:{ws}` |
| `domains.remove` | id | `WHERE id AND workspace_id` | `sov:{ws}` |
| `domains.addCompetitor` | host, label? | guard: != own host, no dup | `sov:{ws}` |
| `domains.removeCompetitor` | id | ownership check | `sov:{ws}` |
| `queries.add` | template, category?, city?, weight? | placeholder validation | `runs:{ws}` |
| `queries.update` | id, fields | ownership check | `runs:{ws}` |
| `queries.deactivate` | id | active=0 | `runs:{ws}` |
| `runs.dispatch` | — (batch suffix auto) | budget check -> `INSERT OR IGNORE` queued run | `runs:{ws}` |
| `reports.regenerate` | runId | create/refresh report (new slug optional), recompute | `report:{slug}` |

Every action: `auth()` -> `getSessionWorkspace()` -> Zod `safeParse` -> ownership-scoped statement -> revalidate -> `{ ok, error }` envelope (`docs/architecture.md` §5).

## 3. API routes

### GET /api/health — [P]
`200 { ok: true, db: "up", version, time }` or `503 { ok: false, db: "down", error }`. DB ping = `SELECT 1` via drizzle. No auth; used by deploy checks.

### POST /api/queue/run — [C]
GitHub Actions heartbeat (every 10min). `Authorization: Bearer $CRON_SECRET` verified with `timingSafeEqual` (#20). Calls `drainQueue()`.
```
200 { picked, succeeded, failed, skipped, staleRequeued }
401 { error: "unauthorized" }        # wrong/missing secret; no DB work performed
503 { error: "db_unavailable" }
```
Idempotent: re-invocation with nothing queued returns `{ picked: 0, ... }`.

### POST /api/cron/tick — [C]
Vercel Cron daily (`vercel.json` schedule `0 6 * * *`) + manual. Same auth as above. Sequence: prune expired `cache` rows -> reap stale runs (`heartbeat_at` older than 5min -> `queued`, attempts+1) -> `drainQueue()`.
```
200 { prunedCache, staleRequeued, picked, succeeded, failed }
```

### GET /api/reports/{id}/pdf — [S]
`@react-pdf/renderer` in nodejs runtime. Session + ownership (`reports.workspace_id = session.ws`, else 404, S9). Behavior by `pdf_status`:
- `stored`: mint/return short-TTL signed Blob URL redirect (302).
- `inline` / `none` (no `BLOB_READ_WRITE_TOKEN`): generate and stream `application/pdf`, `Content-Disposition: attachment; filename="beacon-{slug}.pdf"`, `Cache-Control: private, no-store`; then set `pdf_status` accordingly.
- Budget: must complete <=30s (#30). Failure -> `pdf_status='failed'` + `500 { error }`.

### GET /api/og/{slug} — [P]
Edge-runtime fallback mirror of `opengraph-image.tsx` (same ImageResponse logic). Public slug -> branded PNG (<=1s p95, #40); unknown/private/foreign slug -> generic fallback PNG, no tenant data (S10). Rate-limited per IP.

## 4. Error envelope

All JSON routes use one envelope: `{ ok: boolean, error?: string, ...payload }`. Server actions return `{ ok, error }` with user-facing strings from `lib/errors.ts`. HTTP codes: 400 malformed, 401 unauthenticated, 403 forbidden-by-policy, 404 nonexistent-or-foreign (indistinguishable), 409 conflict (run_key exists = no-op success actually, kept for explicit replays), 429 rate-limited (with `Retry-After`), 503 infra down.

## 5. Curl verification snippets (release checks)

```bash
curl -s https://beacon-liard-eight.vercel.app/api/health                                  # {"ok":true,...}
curl -s -X POST https://beacon-liard-eight.vercel.app/api/queue/run                       # 401 unauthorized
curl -s -X POST https://beacon-liard-eight.vercel.app/api/queue/run \
  -H "Authorization: Bearer $CRON_SECRET"                                     # {"picked":0,...}
curl -s -o /dev/null -w "%{http_code}" https://beacon-liard-eight.vercel.app/r/unknownslug # 404
curl -s -I "https://beacon-liard-eight.vercel.app/r/{slug}/opengraph-image" | head -1     # 200 image/png
```

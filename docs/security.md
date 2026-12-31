# Beacon Security Model

Assets: tenant data (domains, competitors, queries, runs, results, scores, reports), tenant money (cost_ledger, caps), platform money (OpenRouter key spend), reputation (public report content). Actors: authenticated tenant A, authenticated tenant B (the adversary in IDOR scenarios), unauthenticated attacker, the AI provider.

Prime directive: **`workspace_id` is always derived from the session (`lib/session.ts -> getSessionWorkspace()`), never from client input.** Every DB statement that touches tenant rows includes `WHERE workspace_id = session.workspace.id` (or verifies the row's `workspace_id` before acting). Server actions re-check ownership even when middleware already gated the route. This directive and the scenarios below are enforced by regression suite #37 in CI.

## IDOR scenarios

### S1 — Workspace B reads workspace A's domains / competitors / queries
B POSTs A's ids to `addDomain`/`removeDomain`-style actions or visits crafted URLs with A's row ids. **Mitigation**: actions resolve workspace from session only; delete/update statements are `WHERE id = ? AND workspace_id = session.ws`; a mismatched id affects 0 rows and returns the same shape as success on a nonexistent row (no oracle). RSC pages re-fetch by `(id, workspace_id)`.

### S2 — Workspace B updates or deletes A's runs / reports / scores / results
Same vector on run dispatch, report regeneration, PDF fetch. **Mitigation**: every read-modify-write path re-loads the row first (`SELECT ... WHERE id = ? AND workspace_id = ?`), acts only on hit; ownership re-check lives **inside the server action**, not middleware (#7). `results.workspace_id` is denormalized precisely so tenant-scoped reads never require trusting a join chain supplied by the client.

### S3 — Forging public report access
Attacker wants A's private report. **Mitigation**: `/r/{slug}` looks up by `slug` only and requires `visibility='public'`; private returns 404 (indistinguishable from nonexistent, for everyone including crawlers). There is no session-based bypass path on the public route — owners view private reports through the dashboard, not `/r/`.

### S4 — Slug enumeration
Sequential or short slugs would let scanners walk `/r/1`, `/r/2`, ... **Mitigation**: slugs are 16 random bytes -> base64url (22 chars, ~128 bits, `lib/slug.ts`) for both workspaces and reports — not sequential, not ULID-derived, not timestamps. Per-IP rate limiting (S6) makes brute force pointless on top.

### S5 — Cost sabotage by spamming runs
B (or an unauthenticated attacker hitting a leaked endpoint) dispatches thousands of runs to burn A's or the platform's OpenRouter budget. **Mitigation**: per-workspace rate limit on run dispatch (`rate_limits` key `ws:{id}:runs`); pre-dispatch budget check (#32) refuses runs that don't fit `RUN_BUDGET_USD` or the workspace monthly cap **before any API call**; every dispatch is ledgered, so abuse is visible in `/dashboard/costs`.

### S6 — Rate-limit bypass via header spoofing / serverless recycling
Attacker forges `X-Forwarded-For` or exploits that in-memory limiters reset on every cold start. **Mitigation**: limiter is **DB-backed** (`rate_limits` table, atomic single-statement UPSERT, #35) — survives recycling; IP is taken from the trusted proxy edge (Vercel-injected header) only, hashed before use as key material; limits key on `(ip-hash, path)` for public routes and `(workspace_id, action)` for tenant routes, so header games can't cross tenants.

### S7 — Auth bypass on server actions
Attacker invokes a server action directly (they are just POSTs) without a session, or with another tenant's cookie forged. **Mitigation**: every action begins with `auth()` + `getSessionWorkspace()` and redirects on absence; JWT sessions are HS256-signed with `AUTH_SECRET` (>=32 bytes, validated at boot by `lib/env.ts`), httpOnly + sameSite=lax cookies; scrypt password hashing (`node:crypto`) with per-user salt and recorded N/r/p; no action trusts `Next-Action` headers as authorization. Queue/cron endpoints use `CRON_SECRET` verified with `timingSafeEqual` (#20) — session cookies can never trigger the engine.

### S8 — Cross-tenant cache poisoning via query cache
Attacker crafts a query so another tenant's cached LLM response (or tenant payload) leaks into their results, or poisons the shared cache. **Mitigation**: cache key is `sha256(model|query|params)` — no `workspace_id`, no tenant payload in key **or** value; the cache stores only raw model responses to public-web questions, so a cross-workspace hit on identical query text is semantically the same public answer; scoring always recomputes from the requester's own `results` rows; cache writes happen only from the internal engine (never from a client-reachable route); TTL 24h with daily prune.

### S9 — PDF URL leaking private data
Signed blob URLs or the PDF route leak A's report to anyone holding the link. **Mitigation**: `/api/reports/{id}/pdf` requires a session AND `reports.workspace_id = session.ws` (else 404); Blob storage is used only when the token exists and **signed URLs are short-TTL and minted only after the auth check** (#28); `pdf_status='private'` reports never mint public links; the route sets `Content-Disposition: attachment` and `Cache-Control: private, no-store`.

### S10 — OG image for a foreign workspace
Attacker requests the OG endpoint with another tenant's slug/id to render (and thereby read) their metrics. **Mitigation**: `opengraph-image.tsx` resolves the report by slug; unknown/private/foreign -> generic fallback image with zero tenant data; the edge bundle imports no DB credentials beyond the slug-lookup config and holds no report content in cache (#26, #40).

### S11 — Session fixation / JWT tampering
Attacker replays or edits a JWT to escalate to another user. **Mitigation**: JWT signature verification is NextAuth's; token payload carries only `{ sub: user.id }` — workspace is resolved server-side from ownership on every request, so a tampered-but-re-signed token is worthless without the secret; secrets never reach client bundles (`NEXT_PUBLIC_` prefix forbidden by lint; `lib/env.ts` is server-only).

### S12 — SQL injection via templates / template expansion
Query templates are user text interpolated into SQL-adjacent contexts. **Mitigation**: Drizzle parameterized statements only; the canonical SOV SQL is a static statement with bound params (`docs/data-model.md` §5); no string concatenation into any SQL; template expansion happens before persistence and is never interpreted as SQL.

## Cross-cutting invariants

1. Session -> workspace resolution is centralized in `lib/session.ts`; no file reaches into cookies/headers directly.
2. Fail-closed: any auth resolution failure yields 404/redirect, never a permissive default.
3. No secret (`OPENROUTER_API_KEY`, `CRON_SECRET`, `AUTH_SECRET`, `BLOB_READ_WRITE_TOKEN`) is ever logged, echoed, or embedded client-side; `.env*` and `.secrets` are gitignored and a CI scan blocks token-shaped strings (#39).
4. Public surface (`/r/{slug}`, `/api/og/*`) is rate-limited per IP (30 req/min -> 429 + `Retry-After`, #29) and exposes only what `visibility='public'` reports deliberately publish. The limiter key is the PATH CLASS (`r` / `api/og`), not the exact slug — one bucket per IP across the whole public surface, so per-slug buckets can't multiply throughput (S4). The edge-middleware -> `/api/internal/rate-limit` hop is authenticated with a shared-secret header derived from `AUTH_SECRET`; third-party calls get 403 (adversarial review 2026-12-31: an unauthenticated limiter endpoint would let anyone burn an arbitrary IP's bucket).
5. Every guard above has a regression test in #37; the suite constructs workspaces A/B and asserts denial on every read/write path including PDF, OG, and cache.

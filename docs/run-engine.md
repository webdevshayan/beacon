# Beacon Run Engine

The engine turns "watch these domains against these queries" into scored, auditable, cost-bounded runs. Pipeline owner: `src/engine/`. Queue entry: `engine/queue.ts -> drainQueue()` called by `/api/queue/run` (Actions heartbeat, every 10min) and `/api/cron/tick` (Vercel daily) — see `docs/architecture.md` §2.

```
dispatchRun ──► runs row (status=queued, run_key=ws:date:batch, INSERT OR IGNORE)
                     │
heartbeat (10min) ──► drainQueue(): claim queued + stale-running ──► runner.run(run)
                     │                                                │
                     │        1. EXPAND   template -> query text      │
                     │        2. CACHE    sha256(model|query|params) hit? -> skip call
                     │        3. BUDGET   est cost vs run + monthly cap (pre-dispatch)
                     │        4. CALL     OpenRouter /chat/completions (perplexity/sonar)
                     │        5. CITE     annotations[].url_citation.url -> host match
                     │        6. RESULTS  per (query x domain) domain_present rows + raw_response
                     │        7. SCORE    canonical single SOV SQL -> scores rows
                     │        8. LEDGER   cost_ledger row per call
                     │        9. HEARTBEAT runs.heartbeat_at = now (after every query)
                     └─────────────── status = succeeded | failed (attempts<3 -> requeue)
```

## 1. Stage specs

### 1.1 Query template expansion (`engine/expand.ts`)
- For every `active=1` query of the workspace: substitute `{category}` / `{city}` tokens from the query row; a template with a placeholder whose field is NULL expands with a workspace-level default (set in onboarding) or is skipped with a warning in `runs.error`.
- Output: ordered list `{ query_id, text }`. Text is deterministic per row (same template + same fields => same text => same cache key).

### 1.2 LLM search call (`engine/llm.ts`)
- `POST https://openrouter.ai/api/v1/chat/completions`, OpenAI-compatible body:
  `{ model, messages: [{ role: "user", content: queryText }], temperature: 0 }`.
- Auth: `Authorization: Bearer $OPENROUTER_API_KEY` (server-only env, never in client bundles or logs).
- Model per call kind (`docs/run-engine.md` §3): search -> `LLM_SEARCH_MODEL`.
- Timeouts 30s; one automatic retry on HTTP 429/5xx with `Retry-After` respect; other failures raise to run-level retry.
- Response `usage` parsed into token counts. Entire JSON body stored verbatim (`results.raw_response`) for reproducibility — citations, annotations, model, everything.

### 1.3 Citation extraction (`engine/citations.ts`)
- Citations read from `message.annotations[]` — verified against live perplexity/sonar: each item carries `url_citation.url` (10 annotations per query observed).
- For each annotation: parse URL -> hostname -> `normalizeHost` (lowercase, strip `www.`) -> match against the workspace's watched-host set with **parent-domain semantics**: `sub.acme.com` matches `acme.com`; exact match on the bare host otherwise.
- For each watched domain (own + competitors): `domain_present = any annotation matched`, `citations_count = matched annotations`, `position = 1-based rank of first matching annotation` (NULL when absent).
- Non-cited domains still get a row (`domain_present=0`) — SOV denominators depend on it.

### 1.4 Results rows (`engine/runner.ts`)
One transaction per query: insert `(1 + K)` rows (own domain + K competitors) with `raw_response`, `model`, token counts, and per-row `cost_usd_micros`. `results.workspace_id` copied from the run (denormalized for tenant-scoped reads, asserted by IDOR suite #37).

### 1.5 Score computation (`engine/score.ts`)
Immediately after a run's last query succeeds: run the **canonical single SOV statement** (`docs/data-model.md` §5, one window-function query, SQLite dialect `CAST AS REAL`) scoped to the run set, upsert into `scores` (`UNIQUE(run_id, domain)`), then `revalidateTag("sov:{workspaceId}")` (#24). No N+1 aggregation in JS — the SQL is the aggregator.

### 1.6 Cost ledger (`engine/ledger.ts`)
Every call — success, failure, cache hit — appends a `cost_ledger` row: `kind`, `model`, `tokens_in/out`, `cost_usd_micros` (from `engine/config.ts` price map), `run_id` when applicable. Cache hits log `kind='cache_hit'` with 0 micros. `/dashboard/costs` reads month-to-date from here (#31).

## 2. Idempotency and reproducibility

- `runs.run_key` = `{workspace_id}:{yyyymmdd}:{batch}` is **UNIQUE**; dispatch uses `INSERT OR IGNORE`. Re-dispatching the same key (double-click, replayed heartbeat, CI re-run) no-ops if the row exists — the second `INSERT` is dropped before any LLM spend.
- `scores.run_id + domain` UNIQUE makes re-scoring the same run idempotent.
- `results.raw_response` keeps the exact model output; any score is recomputable from stored responses without another API call.

## 3. Model routing

| Env var | Default | Used for | Gating |
|---|---|---|---|
| `LLM_SEARCH_MODEL` | `perplexity/sonar` | query answering + citation extraction (the auditor's core) | always |
| `LLM_CHEAP_MODEL` | `meta-llama/llama-3.3-70b-instruct` | summarize/format (report prose, email digests later) | always, non-critical path |
| `LLM_STRONG_MODEL` | `perplexity/sonar-pro` | deeper multi-step search | **only** when `workspaces.strong_model_enabled = 1` AND the user passed the explicit price-delta confirmation in settings (#34); default runs never touch it |

`engine/config.ts` is the single source: a `{ kind -> model, pricePerMTokIn, pricePerMTokOut }` map read from env at boot; unknown model => boot failure (fail fast, not at first call).

## 4. Cost guardrails (hard, pre-dispatch)

1. **Per-run budget**: estimate = `queries × (1 + competitors) × worst-case price` where worst-case = STRONG price when the workspace has strong enabled, else SEARCH price. Dispatch proceeds only if `estimate ≤ RUN_BUDGET_USD` (default 0.50). Otherwise the run is marked `failed` with a budget error — **no LLM call is made** (#32).
2. **Per-workspace monthly cap**: `SUM(cost_ledger.cost_usd_micros) month-to-date + estimate ≤ monthly_cost_cap_cents`. Exceeding rejects new runs with a clear UI message (#32).
3. **24h response cache**: `cache` table keyed `sha256(model|query|params)`; hits skip the API call entirely (0 cost), expire on read past `expires_at`, pruned daily (#33).
4. **Full accounting**: every call logged to `cost_ledger`, surfaced in `/dashboard/costs` by kind, model, and per-run (#31).
5. Rate limiting on run dispatch per workspace via `rate_limits` table (#35) — cost sabotage by hammering "Run audit" is bounded.

## 5. Status machine and retry

```
queued ──(claim)──► running ──(all queries ok)──► succeeded
   ▲                    │
   │                    ├─(query error, attempts<3)──► requeue as queued (attempts+1)
   │                    └─(attempts=3)──► failed (error text stored)
   └──────(stale: running AND heartbeat_at < now-5min)── reaper resets to queued
```

- **Attempts cap**: `attempts < 3`; after the third failure the run is permanently `failed` with the last error in `runs.error`.
- **Heartbeat**: `runs.heartbeat_at = Date.now()` after every query completes, so progress is observable and crash detection is cheap.
- **Stale-run reaper** (#19): each `drainQueue()` pass claims `status='running' AND heartbeat_at < now - 5min` (atomic `UPDATE ... WHERE ... RETURNING`), increments attempts, resets to `queued`. A serverless instance dying mid-run self-heals within one heartbeat (≤10min).
- **Claim atomicity**: queue claiming is a single conditional UPDATE, so concurrent heartbeats (Actions every 10min + Vercel daily) cannot double-run the same run — the second claim finds 0 rows.

## 6. Trigger surfaces

| Trigger | Endpoint | Cadence | Auth |
|---|---|---|---|
| GitHub Actions heartbeat | `POST /api/queue/run` | `*/10 * * * *` | `Authorization: Bearer $CRON_SECRET` (constant-time compare, #20) |
| Vercel Cron | `POST /api/cron/tick` | daily `0 6 * * *` (`vercel.json`) | `Authorization: Bearer $CRON_SECRET` |
| Manual | `dispatchRun` server action | user-initiated | session + per-workspace rate limit + budget |

Both pulse endpoints call the same `drainQueue()`; the daily tick additionally prunes expired cache rows and reaps stale runs before draining.

## 7. Failure modes and handling

| Failure | Handling |
|---|---|
| OpenRouter 401/403 (key revoked) | run `failed`, ledger row logged (0 tokens), alert text in `runs.error`; no retry (non-transient) |
| OpenRouter 429 | one in-call retry honoring `Retry-After`; then run-level retry via attempts |
| Region-blocked model (e.g. `openai/*` from some sandboxes) | config-time: model set is restricted to verified-working models; unknown model fails at boot |
| Malformed response (no annotations) | row still written with `domain_present=0` for all watched domains + `raw_response` kept; run continues; annotated in run detail |
| Budget exceeded pre-dispatch | run `failed` with budget error; zero spend |
| Workspace deleted mid-run | FK cascade removes results/scores; runner's next write fails and marks run failed |
| DB unavailable | drainQueue returns 503; heartbeat retries next cycle; no partial ledger rows (transactions) |

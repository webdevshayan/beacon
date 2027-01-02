# Beacon

Beacon is an **AI-search visibility auditor**: register your domain and your competitors, and Beacon periodically asks an AI search API the questions your customers actually ask (`best {category} in {city}`), then measures how often the AI cites you vs each competitor (your **share-of-voice**), with history, public report pages, OG images, PDF export, and hard cost guardrails.

Powered by `perplexity/sonar` via OpenRouter: citations come from the model's `message.annotations[].url_citation.url` and are hostname-matched against your watchlist. Scoring is one window-function SQL query (`docs/data-model.md` §5).

## Quickstart

```bash
git clone https://github.com/webdevshayan/beacon.git && cd beacon
npm install
cp .env.example .env            # fill in at least AUTH_SECRET + OPENROUTER_API_KEY
npm run dev                     # http://localhost:3000 — schema auto-applies on boot
```

Local dev and CI use `DATABASE_URL=file:/tmp/beacon.db` (plain SQLite, zero provisioning; if unset at runtime the app degrades to `file:/tmp/beacon.db` and `/api/health` reports `degraded: true` instead of crashing). Production uses Turso (`libsql://...` + `DATABASE_AUTH_TOKEN`). Schema DDL is idempotent (`src/db/ensureSchema.ts`) and applied on first DB touch.

## Env vars

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | yes | — | `file:<path>` (dev/CI) or `libsql://...` (Turso prod) |
| `DATABASE_AUTH_TOKEN` | prod only | — | Turso auth token |
| `AUTH_SECRET` | yes | — | NextAuth v5 JWT signing key (>=32 bytes, enforced at boot) |
| `NEXTAUTH_URL` | yes | — | Canonical app URL |
| `AUTH_TRUST_HOST` | no | — | Trust Host header (Vercel sets this automatically) |
| `LLM_BASE_URL` | no | `https://openrouter.ai/api/v1` | OpenAI-compatible chat-completions base URL |
| `OPENROUTER_API_KEY` | yes | — | OpenRouter key (server-only, never client) |
| `LLM_SEARCH_MODEL` | no | `perplexity/sonar` | Search + citation extraction model |
| `LLM_CHEAP_MODEL` | no | `meta-llama/llama-3.3-70b-instruct` | Summarize/format model |
| `LLM_STRONG_MODEL` | no | `perplexity/sonar-pro` | Deeper search; gated behind explicit workspace opt-in |
| `CRON_SECRET` | prod only | — | Bearer token for `/api/queue/run` + `/api/cron/tick` (endpoints fail closed without it) |
| `BLOB_READ_WRITE_TOKEN` | no | — | Vercel Blob for PDFs; omit = inline PDF streaming |
| `RUN_BUDGET_USD` | no | `0.50` | Max estimated spend per run (pre-dispatch check) |
| `NEXT_PUBLIC_APP_URL` | no | `http://localhost:3000` | Canonical/OG/sitemap URLs (self-hosting only; on Vercel the injected production/deployment URL wins) |

Full contract with comments: `.env.example`. Architecture: `docs/architecture.md`. Data model: `docs/data-model.md`. Run engine: `docs/run-engine.md`. Security: `docs/security.md`. Routes: `docs/api.md`. Milestones: `docs/release-plan.md`.

## How it works

1. **Onboard**: workspace + primary domain + up to 5 competitors + customer-style query templates.
2. **Run**: templates expand -> per-query LLM search call -> citations hostname-matched -> `results` rows (raw responses stored for reproducibility).
3. **Score**: one SQL window-function query computes share-of-voice + rank per domain.
4. **Pulse**: GitHub Actions pings `/api/queue/run` every 10 min (Vercel Hobby crons cap at 1/day); Vercel cron does daily maintenance.
5. **Guardrails**: per-run budget, per-workspace monthly cap, 24h response cache, every call ledgered.

## Demo seed (no LLM spend)

```bash
DATABASE_URL=file:./data/beacon.db npm run seed
```

Creates a demo workspace auditing a real local market, AI-search visibility
of Austin vegan-dining media (`atasteofkoko.com` vs `theinfatuation.com`,
`austin.culturemap.com`, `kut.org`), from the committed **real**
`perplexity/sonar` response fixture: 3 runs across 3 days, scores computed by
the canonical SOV statement, one **public** shareable report (slug printed),
and honest ledger rows at the fixture's real token cost. Login:
`demo@beacon.local` / `demo-password-123` (override with `DEMO_PASSWORD`).

## Tests

```bash
npm run typecheck        # TS strict + noUncheckedIndexedAccess
npm run lint
npm test                 # vitest, fully offline (file: SQLite + fixtures)
npm run check:query-plan # EXPLAIN QUERY PLAN gate at 10k rows
npm run scan:secrets     # token-shaped string gate
npm run build && npm run test:e2e  # boots the real server + mock OpenRouter
```

## Behind the code

This project is built AI-assisted, and the git history shows it: some commits were written by coding agents working from a task plan, and the issue tracker mixes agent-opened plan items with human review findings. What stays human: the direction, the tradeoffs, and the sign-off on what ships.

## License

MIT — see [LICENSE](LICENSE).

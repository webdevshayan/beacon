import type { Client } from "@libsql/client";

/**
 * Idempotent DDL — the deploy-time migration surface (docs/data-model.md #6).
 * Every statement is CREATE ... IF NOT EXISTS so it can run on every boot and
 * in CI. Mirrors src/db/schema.ts column-for-column. SQLite dialect only.
 */
const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    owner_email TEXT NOT NULL,
    strong_model_enabled INTEGER NOT NULL DEFAULT 0,
    monthly_cost_cap_cents INTEGER NOT NULL DEFAULT 2000,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_workspaces_slug ON workspaces(slug)`,
  `CREATE TABLE IF NOT EXISTS domains (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    host TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_domains_ws_host ON domains(workspace_id, host)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_domains_primary ON domains(workspace_id) WHERE is_primary = 1`,
  `CREATE TABLE IF NOT EXISTS competitors (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    host TEXT NOT NULL,
    label TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_competitors_ws_host ON competitors(workspace_id, host)`,
  `CREATE TABLE IF NOT EXISTS queries (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    template TEXT NOT NULL,
    category TEXT,
    city TEXT,
    weight INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    CONSTRAINT ck_queries_template CHECK (template LIKE '%{category}%' OR template LIKE '%{city}%')
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_queries_ws_template ON queries(workspace_id, template)`,
  `CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('queued','running','failed','succeeded')),
    run_key TEXT NOT NULL UNIQUE,
    trigger TEXT NOT NULL CHECK (trigger IN ('manual','cron')),
    attempts INTEGER NOT NULL DEFAULT 0,
    queued_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER,
    heartbeat_at INTEGER,
    error TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_runs_run_key ON runs(run_key)`,
  `CREATE INDEX IF NOT EXISTS idx_runs_status_queued ON runs(status, queued_at)`,
  `CREATE INDEX IF NOT EXISTS idx_runs_ws_created ON runs(workspace_id, queued_at DESC)`,
  `CREATE TABLE IF NOT EXISTS results (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    query_id TEXT NOT NULL,
    domain TEXT NOT NULL,
    domain_present INTEGER NOT NULL CHECK (domain_present IN (0,1)),
    citations_count INTEGER NOT NULL DEFAULT 0,
    position INTEGER,
    raw_response TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd_micros INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_results_run ON results(run_id)`,
  `CREATE INDEX IF NOT EXISTS idx_results_ws_created ON results(workspace_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS scores (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    domain TEXT NOT NULL,
    hits INTEGER NOT NULL,
    total INTEGER NOT NULL,
    sov REAL NOT NULL,
    rank INTEGER NOT NULL,
    computed_at INTEGER NOT NULL,
    UNIQUE(run_id, domain)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_scores_ws_computed ON scores(workspace_id, computed_at DESC)`,
  `CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES runs(id),
    slug TEXT NOT NULL UNIQUE,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
    title TEXT NOT NULL,
    generated_at INTEGER NOT NULL,
    pdf_status TEXT NOT NULL DEFAULT 'none' CHECK (pdf_status IN ('none','inline','stored','failed')),
    pdf_url TEXT,
    pdf_blob_key TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_reports_ws ON reports(workspace_id)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS cost_ledger (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    run_id TEXT REFERENCES runs(id),
    kind TEXT NOT NULL CHECK (kind IN ('search','cheap','strong','pdf','og','cache_hit')),
    model TEXT NOT NULL,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    cost_usd_micros INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ledger_ws_created ON cost_ledger(workspace_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS cache (
    key TEXT PRIMARY KEY,
    response TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cache_expiry ON cache(expires_at)`,
];

export async function ensureSchema(client: Client): Promise<void> {
  client.execute("PRAGMA foreign_keys = ON").catch(() => {
    // PRAGMA support varies by transport; FK cascades are also enforced at
    // the application layer, so continue.
  });
  try {
    await client.execute("PRAGMA journal_mode = WAL");
  } catch {
    // WAL unsupported on some remote transports — harmless.
  }
  for (const stmt of STATEMENTS) {
    await client.execute(stmt);
  }
}

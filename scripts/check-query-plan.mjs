#!/usr/bin/env node
/**
 * EXPLAIN QUERY PLAN gate (#23): the canonical SOV statement and the queue
 * picker must use indexes, not full scans, at scale. Runs against a
 * throwaway SQLite file seeded with 10k results rows.
 */
import { createClient } from "@libsql/client";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { rmSync } from "node:fs";

const DB = `/tmp/beacon-plan-${process.pid}-${randomUUID().slice(0, 8)}.db`;
const client = createClient({ url: `file:${DB}` });

const CANONICAL_SOV_SQL = `
WITH per_run AS (
  SELECT run_id, domain,
         CAST(COUNT(*) FILTER (WHERE domain_present) AS REAL) AS hits,
         CAST(COUNT(*) AS REAL)                               AS total
  FROM results
  WHERE workspace_id = ? AND run_id = ?
  GROUP BY run_id, domain
)
SELECT domain,
       SUM(hits) / NULLIF(SUM(total), 0) AS sov,
       RANK() OVER (ORDER BY SUM(hits) / NULLIF(SUM(total), 0) DESC) AS rank,
       SUM(hits) AS hits,
       SUM(total) AS total
FROM per_run
GROUP BY domain
`.trim();

const QUEUE_PICKER_SQL = `
UPDATE runs
SET status = 'running', started_at = COALESCE(started_at, ?), heartbeat_at = ?, attempts = attempts + 1
WHERE id = (SELECT id FROM runs WHERE status = 'queued' ORDER BY queued_at LIMIT 1)
RETURNING id
`.trim();

let failures = 0;

async function main() {
  await client.execute(`CREATE TABLE runs (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, status TEXT NOT NULL, run_key TEXT NOT NULL UNIQUE, trigger TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, queued_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, heartbeat_at INTEGER, error TEXT)`);
  await client.execute(`CREATE INDEX idx_runs_status_queued ON runs(status, queued_at)`);
  await client.execute(`CREATE TABLE results (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, workspace_id TEXT NOT NULL, query_id TEXT NOT NULL, domain TEXT NOT NULL, domain_present INTEGER NOT NULL, citations_count INTEGER NOT NULL DEFAULT 0, position INTEGER, raw_response TEXT NOT NULL, model TEXT NOT NULL, prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0, cost_usd_micros INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
  await client.execute(`CREATE INDEX idx_results_run ON results(run_id)`);
  await client.execute(`CREATE INDEX idx_results_ws_created ON results(workspace_id, created_at)`);

  const now = Date.now();
  const wsId = "ws-plan-gate";
  const runId = "run-plan-gate";
  await client.execute({ sql: `INSERT INTO runs (id, workspace_id, status, run_key, trigger, attempts, queued_at) VALUES (?, ?, 'succeeded', ?, 'manual', 0, ?)`, args: [runId, wsId, "rk", now] });
  // Seed 10k historical rows + the target run's rows.
  await client.execute({
    sql: `WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM seq WHERE i < 10000)
          INSERT INTO results (id, run_id, workspace_id, query_id, domain, domain_present, raw_response, model, created_at)
          SELECT 'old-' || i, 'old-run-' || (i % 50), ?, 'q', 'd' || (i % 8), (i % 2), '{}', 'm', ?
          FROM seq`,
    args: [wsId, now],
  });
  await client.execute({
    sql: `WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM seq WHERE i < 32)
          INSERT INTO results (id, run_id, workspace_id, query_id, domain, domain_present, raw_response, model, created_at)
          SELECT 'new-' || i, ?, ?, 'q', 'd' || (i % 8), (i % 2), '{}', 'm', ?
          FROM seq`,
    args: [runId, wsId, now],
  });
  await client.execute(`ANALYZE`);

  // ── SOV statement plan ──────────────────────────────────────────────────
  const sovPlan = await client.execute({
    sql: `EXPLAIN QUERY PLAN ${CANONICAL_SOV_SQL}`,
    args: [wsId, runId],
  });
  const sovDetail = sovPlan.rows.map((r) => String(r.detail)).join(" | ");
  console.log("SOV plan:", sovDetail);
  if (/SCAN results(?! USING)/.test(sovDetail)) {
    console.error("FAIL: SOV statement full-scans results");
    failures += 1;
  }
  if (!/SEARCH results USING|LIST SUBQUERY|SCANNING/.test(sovDetail)) {
    console.error("FAIL: SOV statement does not use an index on results");
    failures += 1;
  }

  // ── queue picker plan ───────────────────────────────────────────────────
  const queuePlan = await client.execute({ sql: `EXPLAIN QUERY PLAN ${QUEUE_PICKER_SQL}`, args: [now, now] });
  const queueDetail = queuePlan.rows.map((r) => String(r.detail)).join(" | ");
  console.log("Queue plan:", queueDetail);
  if (/SCAN runs(?! USING)/.test(queueDetail)) {
    console.error("FAIL: queue picker full-scans runs");
    failures += 1;
  }

  // ── correctness smoke: the query itself still works ─────────────────────
  const sov = await client.execute({ sql: CANONICAL_SOV_SQL, args: [wsId, runId] });
  if (sov.rows.length !== 8) {
    console.error(`FAIL: SOV returned ${sov.rows.length} rows, expected 8`);
    failures += 1;
  }

  client.close();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    try { rmSync(DB + suffix, { force: true }); } catch { /* ignore */ }
  }

  if (failures > 0) {
    console.error(`query-plan gate: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("query-plan gate: pass (indexes used, no full scans)");
}

main().catch((err) => {
  console.error("query-plan gate crashed:", err);
  process.exit(1);
});

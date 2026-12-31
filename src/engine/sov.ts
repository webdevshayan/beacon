import "server-only";
import type { Client } from "@libsql/client";

/**
 * THE canonical share-of-voice statement (docs/data-model.md §5) — exactly
 * one SQL statement, window function, SQLite dialect (CAST AS REAL, FILTER,
 * NULLIF, RANK). Workspace-scoped variant per the spec; parameter binding
 * only, never string interpolation (docs/security.md S12).
 *
 * This is the marketing centerpiece: one statement computes every domain's
 * SOV and rank from raw results. The SQL is the aggregator — no N+1 in JS.
 * (The SELECT also projects SUM(hits)/SUM(total) for the scores upsert —
 * same single statement, same CTE, same window function.)
 */
export const CANONICAL_SOV_SQL = `
WITH per_run AS (
  SELECT run_id,
         domain,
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

export interface SovRow {
  domain: string;
  sov: number;
  rank: number;
  hits: number;
  total: number;
}

/** Raw canonical query against any libSQL client (testable on in-memory sqlite). */
export async function runCanonicalSovQuery(
  client: Client,
  workspaceId: string,
  runId: string,
): Promise<SovRow[]> {
  const res = await client.execute({
    sql: CANONICAL_SOV_SQL,
    args: [workspaceId, runId] as never[],
  });
  const rows: SovRow[] = [];
  for (const r of res.rows) {
    const sov = r.sov;
    if (sov === null || sov === undefined) continue; // zero-division guard: empty run
    rows.push({
      domain: String(r.domain),
      sov: Number(sov),
      rank: Number(r.rank),
      hits: Math.round(Number(r.hits ?? 0)),
      total: Math.round(Number(r.total ?? 0)),
    });
  }
  return rows;
}

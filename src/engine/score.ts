import "server-only";
import { sql } from "drizzle-orm";
import { ensureDb, getDb, getClient } from "@/db";
import { scores } from "@/db/schema";
import { ulid } from "@/lib/ulid";
import { runCanonicalSovQuery } from "./sov";

// Reference the VALUES row columns in ON CONFLICT DO UPDATE. Column names are
// compile-time literals from this file only — no user input reaches here.
const excludedHits = sql.raw("excluded.hits");
const excludedTotal = sql.raw("excluded.total");
const excludedSov = sql.raw("excluded.sov");
const excludedRank = sql.raw("excluded.rank");

/**
 * Stage 7 — score computation (docs/run-engine.md #1.5). Runs the canonical
 * single SOV statement scoped to the run, upserts into scores
 * (UNIQUE(run_id, domain) makes re-scoring idempotent). No N+1 aggregation
 * in JS — the SQL is the aggregator.
 */
export async function scoreRun(workspaceId: string, runId: string, now = Date.now()): Promise<number> {
  await ensureDb();
  const db = getDb();
  const rows = await runCanonicalSovQuery(getClient(), workspaceId, runId);
  if (rows.length === 0) return 0;
  await db
    .insert(scores)
    .values(
      rows.map((r) => ({
        id: ulid(now),
        workspaceId,
        runId,
        domain: r.domain,
        hits: r.hits,
        total: r.total,
        sov: r.sov,
        rank: r.rank,
        computedAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [scores.runId, scores.domain],
      set: {
        hits: excludedHits,
        total: excludedTotal,
        sov: excludedSov,
        rank: excludedRank,
        computedAt: now,
      },
    });
  return rows.length;
}

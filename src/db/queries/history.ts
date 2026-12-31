import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { ensureDb, getDb } from "@/db";
import { runs, scores } from "@/db/schema";

/**
 * History readers for the trend chart + overview snapshot (docs/api.md #1).
 * RSC pages pass plain serializable arrays to the client SVG leaves.
 */

export interface RunSnapshot {
  runId: string;
  runKey: string;
  queuedAt: number;
  rows: { domain: string; sov: number; rank: number; hits: number; total: number }[];
}

export async function listRunSnapshots(workspaceId: string, limit = 30): Promise<RunSnapshot[]> {
  await ensureDb();
  const db = getDb();
  const runRows = await db
    .select()
    .from(runs)
    .where(and(eq(runs.workspaceId, workspaceId), eq(runs.status, "succeeded")))
    .orderBy(asc(runs.queuedAt))
    .limit(limit);
  if (runRows.length === 0) return [];
  const scoreRows = await db.select().from(scores).where(eq(scores.workspaceId, workspaceId));
  const byRun = new Map<string, typeof scoreRows>();
  for (const s of scoreRows) {
    const list = byRun.get(s.runId) ?? [];
    list.push(s);
    byRun.set(s.runId, list);
  }
  return runRows.map((r) => ({
    runId: r.id,
    runKey: r.runKey,
    queuedAt: r.queuedAt,
    rows: (byRun.get(r.id) ?? [])
      .map((s) => ({ domain: s.domain, sov: s.sov, rank: s.rank, hits: s.hits, total: s.total }))
      .sort((a, b) => a.rank - b.rank || a.domain.localeCompare(b.domain)), // tie-break: domain ASC
  }));
}

/** Latest succeeded run's snapshot, or null. */
export async function latestSnapshot(workspaceId: string): Promise<RunSnapshot | null> {
  const all = await listRunSnapshots(workspaceId, 50);
  return all.length > 0 ? all[all.length - 1]! : null;
}

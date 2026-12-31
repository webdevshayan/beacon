import "server-only";
import { eq } from "drizzle-orm";
import { ensureDb, getDb } from "@/db";
import { reports, runs, workspaces } from "@/db/schema";
import { generateSlug } from "@/lib/slug";
import { ulid } from "@/lib/ulid";

/**
 * Report lifecycle (docs/api.md `reports.regenerate`, #25): a fresh report
 * row (new 22-char slug, private by default) is generated when a run
 * succeeds. Regeneration mints a NEW slug — old slugs keep resolving to
 * their snapshot for stability, visibility is per report row.
 */
export async function ensureReportForRun(runId: string, now = Date.now()): Promise<string> {
  await ensureDb();
  const db = getDb();
  const runRows = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  const run = runRows[0];
  if (!run) return "";
  const wsRows = await db.select().from(workspaces).where(eq(workspaces.id, run.workspaceId)).limit(1);
  const ws = wsRows[0];
  if (!ws) return "";

  const title = `${ws.name} — AI search share of voice (${new Date(now).toISOString().slice(0, 10)})`;
  const id = ulid(now);
  await db.insert(reports).values({
    id,
    workspaceId: run.workspaceId,
    runId,
    slug: generateSlug(),
    visibility: "private",
    title,
    generatedAt: now,
    pdfStatus: "none",
    pdfUrl: null,
    pdfBlobKey: null,
  });
  return id;
}

/** Regenerate for a run the workspace owns (new slug, same data source). */
export async function regenerateReportCore(workspaceId: string, runId: string, now = Date.now()): Promise<string | null> {
  await ensureDb();
  const db = getDb();
  const runRows = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  const run = runRows[0];
  if (!run || run.workspaceId !== workspaceId) return null; // foreign id: no oracle
  return await ensureReportForRun(runId, now);
}

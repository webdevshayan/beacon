import "server-only";
import { and, asc, eq, desc } from "drizzle-orm";
import { ensureDb, getDb } from "@/db";
import { domains, competitors, queries, runs, results, scores, reports, costLedger, workspaces } from "@/db/schema";
import { ulid } from "@/lib/ulid";

/**
 * Ownership-scoped tenant CRUD (docs/security.md S1-S2). Every statement
 * carries `workspace_id = :ws` — the caller derives it from the session.
 * Cores are separated from server actions so the IDOR suite (#37) can assert
 * cross-tenant denial directly.
 */

export class DuplicateHostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicateHostError";
  }
}

export class SelfCompetitorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SelfCompetitorError";
  }
}

export class DuplicateQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicateQueryError";
  }
}

// ── domains ──────────────────────────────────────────────────────────────────

export async function listDomains(workspaceId: string) {
  await ensureDb();
  return getDb().select().from(domains).where(eq(domains.workspaceId, workspaceId)).orderBy(desc(domains.isPrimary), asc(domains.createdAt));
}

export async function addDomainCore(workspaceId: string, host: string): Promise<string> {
  await ensureDb();
  const db = getDb();
  const now = Date.now();
  try {
    await db.insert(domains).values({ id: ulid(), workspaceId, host, isPrimary: 0, createdAt: now });
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: domains\.workspace_id, host|ux_domains_ws_host/.test(err.message)) {
      throw new DuplicateHostError(`Already watching ${host}`);
    }
    throw err;
  }
  return host;
}

/** Returns rows affected (0 = foreign or nonexistent — same shape as success). */
export async function removeDomainCore(workspaceId: string, domainId: string): Promise<number> {
  await ensureDb();
  const db = getDb();
  const deleted = await db
    .delete(domains)
    .where(and(eq(domains.id, domainId), eq(domains.workspaceId, workspaceId)))
    .returning({ id: domains.id });
  return deleted.length;
}

// ── competitors ──────────────────────────────────────────────────────────────

export async function listCompetitors(workspaceId: string) {
  await ensureDb();
  return getDb().select().from(competitors).where(eq(competitors.workspaceId, workspaceId)).orderBy(asc(competitors.createdAt));
}

export async function addCompetitorCore(workspaceId: string, host: string, label?: string): Promise<void> {
  await ensureDb();
  const db = getDb();
  const ownRows = await db
    .select({ host: domains.host })
    .from(domains)
    .where(eq(domains.workspaceId, workspaceId));
  if (ownRows.some((d) => d.host === host)) {
    throw new SelfCompetitorError("Your own domain cannot be its own competitor.");
  }
  const now = Date.now();
  try {
    await db.insert(competitors).values({ id: ulid(), workspaceId, host, label: label ?? null, createdAt: now });
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: competitors\.workspace_id, host|ux_competitors_ws_host/.test(err.message)) {
      throw new DuplicateHostError(`Already watching ${host}`);
    }
    throw err;
  }
}

export async function removeCompetitorCore(workspaceId: string, competitorId: string): Promise<number> {
  await ensureDb();
  const db = getDb();
  const deleted = await db
    .delete(competitors)
    .where(and(eq(competitors.id, competitorId), eq(competitors.workspaceId, workspaceId)))
    .returning({ id: competitors.id });
  return deleted.length;
}

// ── queries ──────────────────────────────────────────────────────────────────

export async function listQueries(workspaceId: string) {
  await ensureDb();
  return getDb().select().from(queries).where(eq(queries.workspaceId, workspaceId)).orderBy(asc(queries.createdAt));
}

export async function addQueryCore(
  workspaceId: string,
  input: { template: string; category?: string; city?: string },
): Promise<void> {
  await ensureDb();
  const db = getDb();
  try {
    await db.insert(queries).values({
      id: ulid(),
      workspaceId,
      template: input.template,
      category: input.category ?? null,
      city: input.city ?? null,
      weight: 1,
      active: 1,
      createdAt: Date.now(),
    });
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: queries\.workspace_id, template|ux_queries_ws_template/.test(err.message)) {
      throw new DuplicateQueryError("A query with that template already exists.");
    }
    throw err;
  }
}

export async function updateQueryCore(
  workspaceId: string,
  queryId: string,
  patch: { template?: string; category?: string; city?: string; weight?: number },
): Promise<number> {
  await ensureDb();
  const db = getDb();
  const updated = await db
    .update(queries)
    .set({
      ...(patch.template !== undefined ? { template: patch.template } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.city !== undefined ? { city: patch.city } : {}),
      ...(patch.weight !== undefined ? { weight: patch.weight } : {}),
    })
    .where(and(eq(queries.id, queryId), eq(queries.workspaceId, workspaceId)))
    .returning({ id: queries.id });
  return updated.length;
}

export async function deactivateQueryCore(workspaceId: string, queryId: string): Promise<number> {
  await ensureDb();
  const db = getDb();
  const updated = await db
    .update(queries)
    .set({ active: 0 })
    .where(and(eq(queries.id, queryId), eq(queries.workspaceId, workspaceId)))
    .returning({ id: queries.id });
  return updated.length;
}

// ── run/results/score/report reads (tenant-scoped, S2) ──────────────────────

export async function getRunOwned(workspaceId: string, runId: string) {
  await ensureDb();
  const db = getDb();
  const rows = await db
    .select()
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.workspaceId, workspaceId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function listRuns(workspaceId: string, limit = 50) {
  await ensureDb();
  return getDb()
    .select()
    .from(runs)
    .where(eq(runs.workspaceId, workspaceId))
    .orderBy(desc(runs.queuedAt))
    .limit(limit);
}

export async function listResultsForRun(workspaceId: string, runId: string) {
  await ensureDb();
  return getDb()
    .select()
    .from(results)
    .where(and(eq(results.workspaceId, workspaceId), eq(results.runId, runId)))
    .orderBy(asc(results.queryId), asc(results.domain));
}

export async function listScoresForRun(workspaceId: string, runId: string) {
  await ensureDb();
  return getDb()
    .select()
    .from(scores)
    .where(and(eq(scores.workspaceId, workspaceId), eq(scores.runId, runId)));
}

export async function getReportBySlug(slug: string) {
  await ensureDb();
  const db = getDb();
  const rows = await db.select().from(reports).where(eq(reports.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function getReportOwned(workspaceId: string, reportId: string) {
  await ensureDb();
  const db = getDb();
  const rows = await db
    .select()
    .from(reports)
    .where(and(eq(reports.id, reportId), eq(reports.workspaceId, workspaceId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function listReports(workspaceId: string, limit = 20) {
  await ensureDb();
  return getDb()
    .select()
    .from(reports)
    .where(eq(reports.workspaceId, workspaceId))
    .orderBy(desc(reports.generatedAt))
    .limit(limit);
}

export async function getWorkspaceOwned(workspaceId: string) {
  await ensureDb();
  const db = getDb();
  const rows = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  return rows[0] ?? null;
}

export async function listLedger(workspaceId: string, limit = 200) {
  await ensureDb();
  return getDb()
    .select()
    .from(costLedger)
    .where(eq(costLedger.workspaceId, workspaceId))
    .orderBy(desc(costLedger.createdAt))
    .limit(limit);
}

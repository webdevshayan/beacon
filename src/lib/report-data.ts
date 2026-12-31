import "server-only";
import { cache } from "react";
import { and, asc, eq } from "drizzle-orm";
import { ensureDb, getDb } from "@/db";
import { reports, runs, scores, workspaces, queries, results } from "@/db/schema";
import { extractAnnotationUrls } from "@/engine/citations";

/**
 * THE shared report-data loader (docs/release-plan.md v0.7): ONE source for
 * the public web view, the OG image, and the PDF export — no per-surface
 * drift possible. Tenant-agnostic by construction: it loads from a report
 * slug (public surface) or report id + workspace (dashboard surface).
 */
export interface ReportDataRow {
  domain: string;
  sov: number;
  rank: number;
  hits: number;
  total: number;
}

export interface ReportCitation {
  url: string;
  host: string;
  matchedDomains: string[];
}

export interface ReportData {
  slug: string;
  reportId: string;
  visibility: "public" | "private";
  title: string;
  workspaceName: string;
  generatedAt: number;
  runKey: string;
  runStatus: string;
  pdfStatus: string;
  queryCount: number;
  rows: ReportDataRow[];
  citations: ReportCitation[];
  watchedDomains: string[];
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return url.slice(0, 40);
  }
}

function hostMatchesHost(candidate: string, watched: string): boolean {
  return candidate === watched || candidate.endsWith(`.${watched}`);
}

async function buildReportData(
  report: typeof reports.$inferSelect,
): Promise<ReportData> {
  await ensureDb();
  const db = getDb();
  const [wsRows, runRows, scoreRows, queryRows, resultRows] = await Promise.all([
    db.select().from(workspaces).where(eq(workspaces.id, report.workspaceId)).limit(1),
    db.select().from(runs).where(eq(runs.id, report.runId)).limit(1),
    db.select().from(scores).where(and(eq(scores.workspaceId, report.workspaceId), eq(scores.runId, report.runId))),
    db.select().from(queries).where(and(eq(queries.workspaceId, report.workspaceId), eq(queries.active, 1))),
    db
      .select()
      .from(results)
      .where(and(eq(results.workspaceId, report.workspaceId), eq(results.runId, report.runId)))
      .orderBy(asc(results.queryId), asc(results.createdAt)),
  ]);

  const ws = wsRows[0];
  const run = runRows[0];
  const watchedDomains = scoreRows.map((s) => s.domain).sort((a, b) => a.localeCompare(b));

  // Sample citations from stored raw responses (public web URLs only).
  const citations: ReportCitation[] = [];
  const seenUrls = new Set<string>();
  for (const r of resultRows) {
    let urls: string[] = [];
    try {
      urls = extractAnnotationUrls(JSON.parse(r.rawResponse));
    } catch {
      urls = [];
    }
    for (const url of urls) {
      if (seenUrls.has(url)) continue;
      seenUrls.add(url);
      const host = hostnameOf(url);
      const matched = watchedDomains.filter((w) => hostMatchesHost(host, w));
      citations.push({ url, host, matchedDomains: matched });
      if (citations.length >= 12) break;
    }
    if (citations.length >= 12) break;
  }

  return {
    slug: report.slug,
    reportId: report.id,
    visibility: report.visibility === "public" ? "public" : "private",
    title: report.title,
    workspaceName: ws?.name ?? "Beacon report",
    generatedAt: report.generatedAt,
    runKey: run?.runKey ?? "",
    runStatus: run?.status ?? "unknown",
    pdfStatus: report.pdfStatus,
    queryCount: queryRows.length,
    rows: scoreRows
      .map((s) => ({ domain: s.domain, sov: s.sov, rank: s.rank, hits: s.hits, total: s.total }))
      .sort((a, b) => a.rank - b.rank || a.domain.localeCompare(b.domain)),
    citations,
    watchedDomains,
  };
}

/**
 * Public surface: slug lookup, public visibility ONLY (S3).
 * Wrapped in React cache (review perf fix 2026-12-31): generateMetadata and
 * the page component both call this per request — without dedup a single
 * /r/{slug} render runs buildReportData (5 queries) twice.
 */
export const loadPublicReportBySlug = cache(async (slug: string): Promise<ReportData | null> => {
  await ensureDb();
  const db = getDb();
  const rows = await db.select().from(reports).where(eq(reports.slug, slug)).limit(1);
  const report = rows[0];
  if (!report || report.visibility !== "public") return null; // private == nonexistent (S3)
  return buildReportData(report);
});

/** Dashboard/PDF surface: id + ownership (S2/S9). */
export async function loadOwnedReport(workspaceId: string, reportId: string): Promise<ReportData | null> {
  await ensureDb();
  const db = getDb();
  const rows = await db
    .select()
    .from(reports)
    .where(and(eq(reports.id, reportId), eq(reports.workspaceId, workspaceId)))
    .limit(1);
  const report = rows[0];
  if (!report) return null;
  return buildReportData(report);
}

/** Latest report for a workspace (settings visibility toggle target). */
export async function latestReportRow(workspaceId: string) {
  await ensureDb();
  const db = getDb();
  const rows = await db
    .select()
    .from(reports)
    .where(eq(reports.workspaceId, workspaceId))
    .orderBy(asc(reports.generatedAt));
  return rows.length > 0 ? rows[rows.length - 1]! : null;
}

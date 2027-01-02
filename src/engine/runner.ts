import "server-only";
import { and, eq } from "drizzle-orm";
import { ensureDb, getDb } from "@/db";
import { domains, competitors, queries, results, runs, workspaces } from "@/db/schema";
import { expandQueries, type QueryRow } from "./expand";
import { callLlm, LlmKeyMissingError } from "./llm";
import { extractCitations, buildWatchedHosts } from "./citations";
import { computeCostMicros, MODEL_CONFIG } from "./config";
import { recordLedger } from "./ledger";
import { scoreRun } from "./score";
import { ulid } from "@/lib/ulid";
import { cacheKey } from "@/lib/cachekey";
import { getCachedResponse, putCachedResponse } from "./cache";

/**
 * Stages 1-9 of the run pipeline (docs/run-engine.md). One LLM call per
 * expanded query; (1 + K) results rows per query (own + competitors);
 * heartbeat after every query; scores + ledger after the last query.
 *
 * Retries are idempotent: existing results for the run are cleared first, so
 * aggregates never double-count. Cache hits skip the API call entirely and
 * log a 0-cost `cache_hit` ledger row.
 */
export interface RunOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxTokens?: number;
}

export interface RunOutcome {
  queriesProcessed: number;
  resultsRows: number;
  cacheHits: number;
  llmCalls: number;
  warnings: string[];
}

export async function runRun(runId: string, options: RunOptions = {}): Promise<RunOutcome> {
  const now = (options.now ?? (() => Date.now()))();
  await ensureDb();
  const db = getDb();

  const runRows = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  const run = runRows[0];
  if (!run) throw new Error(`run ${runId} not found`);
  const workspaceId = run.workspaceId;

  const wsRows = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  const ws = wsRows[0];
  if (!ws) throw new Error(`workspace ${workspaceId} not found`);
  // Model routing (#3): strong model only when the workspace opted in AND
  // recorded the explicit price confirmation; default runs never touch it.
  const searchKind = ws.strongModelEnabled === 1 ? ("strong" as const) : ("search" as const);

  // Load the workspace's watched set.
  const [domainRows, competitorRows, queryRows] = await Promise.all([
    db.select().from(domains).where(eq(domains.workspaceId, workspaceId)),
    db.select().from(competitors).where(eq(competitors.workspaceId, workspaceId)),
    db.select().from(queries).where(eq(queries.workspaceId, workspaceId)),
  ]);
  const primary = domainRows.find((d) => d.isPrimary === 1)?.host ?? null;
  const watched = buildWatchedHosts(primary, competitorRows.map((c) => c.host));
  if (watched.length === 0) {
    throw new Error("workspace has no primary domain to audit");
  }

  // Stage 1 — expand. Skip-with-warning for placeholderless rows.
  const typedQueries: QueryRow[] = queryRows;
  const { expanded, warnings } = expandQueries(typedQueries);
  if (expanded.length === 0) {
    throw new Error("no runnable queries: " + (warnings.join("; ") || "none configured"));
  }

  // Idempotent retry: clear partial results from a previous attempt.
  await db.delete(results).where(eq(results.runId, runId));

  let queriesProcessed = 0;
  let resultsRows = 0;
  let cacheHits = 0;
  let llmCalls = 0;

  for (const q of expanded) {
    const params = { temperature: 0, max_tokens: options.maxTokens ?? 3000 } as const;
    const kindModel = MODEL_CONFIG[searchKind].model;
    const key = cacheKey(kindModel, q.text, params);

    let rawResponse = await getCachedResponse(key, now);
    let modelUsed = kindModel;
    let promptTokens = 0;
    let completionTokens = 0;
    let costMicros = 0;

    if (rawResponse !== null) {
      cacheHits += 1;
      const cachedModel = parseCachedModel(rawResponse);
      if (cachedModel) modelUsed = cachedModel;
      await recordLedger({
        workspaceId,
        runId,
        kind: "cache_hit",
        model: modelUsed,
        costUsdMicros: 0,
        createdAt: now,
      });
    } else {
      const call = await callLlm(searchKind, q.text, {
        fetchImpl: options.fetchImpl,
        now: options.now,
        maxTokens: params.max_tokens,
      });
      rawResponse = call.rawResponse;
      modelUsed = call.model;
      promptTokens = call.promptTokens;
      completionTokens = call.completionTokens;
      llmCalls += 1;
      costMicros = computeCostMicros(searchKind, promptTokens, completionTokens);
      await putCachedResponse(key, modelUsed, rawResponse, now);
      await recordLedger({
        workspaceId,
        runId,
        kind: searchKind,
        model: modelUsed,
        tokensIn: promptTokens,
        tokensOut: completionTokens,
        costUsdMicros: costMicros,
        createdAt: now,
      });
    }

    // Stage 5/6 — citations + results rows (one tx per query).
    let parsedJson: unknown = null;
    try {
      parsedJson = JSON.parse(rawResponse);
    } catch {
      parsedJson = null; // malformed body: still write rows with domain_present=0
    }
    const citationRows = extractCitations(parsedJson, watched);
    await db.transaction(async (tx) => {
      await tx.insert(results).values(
        citationRows.map((c) => ({
          // #46: monotonic ULID (unique within the run's fixed `now` ms and
          // across runs) instead of a Math.random-derived composite.
          id: ulid(now),
          runId,
          workspaceId,
          queryId: q.queryId,
          domain: c.domain,
          domainPresent: c.domainPresent,
          citationsCount: c.citationsCount,
          position: c.position,
          rawResponse,
          model: modelUsed,
          promptTokens,
          completionTokens,
          costUsdMicros: costMicros,
          createdAt: now,
        })),
      );
    });
    resultsRows += citationRows.length;
    queriesProcessed += 1;

    // Stage 9 — heartbeat after every query.
    await db
      .update(runs)
      .set({ heartbeatAt: now, status: "running" })
      .where(and(eq(runs.id, runId), eq(runs.workspaceId, workspaceId)));
  }

  // Stage 7 — SOV scores (idempotent per run via UNIQUE(run_id, domain)).
  await scoreRun(workspaceId, runId, now);

  // Fresh shareable report for every successful run (private by default).
  const { ensureReportForRun } = await import("./reports");
  await ensureReportForRun(runId, now);

  return { queriesProcessed, resultsRows, cacheHits, llmCalls, warnings };
}

function parseCachedModel(rawResponse: string): string | null {
  try {
    const json = JSON.parse(rawResponse) as { model?: unknown };
    return typeof json.model === "string" ? json.model : null;
  } catch {
    return null;
  }
}

/** Failure classification for the queue's status machine. */
export function isLlmKeyMissing(err: unknown): err is LlmKeyMissingError {
  return err instanceof LlmKeyMissingError;
}

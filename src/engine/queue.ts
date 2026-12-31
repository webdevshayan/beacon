import "server-only";
import { ensureDb, getClient } from "@/db";
import { runRun, isLlmKeyMissing } from "./runner";
import { estimateRunCostMicros, budgetExceeded, RUN_BUDGET_USD } from "./config";
import { ledgerTotalMicrosSince } from "./ledger";
import { recordLedger } from "./ledger";
import { ulid } from "@/lib/ulid";
import { rateLimitConsume } from "@/lib/ratelimit";

/**
 * Queue runner + status machine (docs/run-engine.md #2, #5).
 *
 * - run_key UNIQUE + INSERT OR IGNORE = dispatch idempotency (double-click,
 *   replayed heartbeat, CI re-run all no-op before any LLM spend).
 * - Claim atomicity: single conditional UPDATE ... RETURNING so concurrent
 *   heartbeats can never double-run the same run.
 * - Stale-run reaper: running + heartbeat older than 5min -> queued,
 *   attempts+1. A dead serverless instance self-heals within one pulse.
 * - attempts cap 3: after the third failure the run is permanently failed.
 */
export const STALE_RUN_MS = 5 * 60 * 1000;
export const MAX_ATTEMPTS = 3;

export interface DrainStats {
  picked: number;
  succeeded: number;
  failed: number;
  skipped: number;
  staleRequeued: number;
}

interface RunRow {
  id: string;
  workspace_id: string;
  status: string;
  attempts: number;
}

export function runKeyFor(workspaceId: string, dateMs: number, batch: number): string {
  const d = new Date(dateMs);
  const yyyymmdd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  return `${workspaceId}:${yyyymmdd}:${batch}`;
}

/**
 * Pre-dispatch budget checks (#32, S5). Both run BEFORE the run row insert —
 * no LLM call can happen when budgets fail. Throws BudgetError.
 */
export class BudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetError";
  }
}

export async function checkBudgets(
  workspaceId: string,
  numCalls: number,
  strongEnabled: boolean,
  monthlyCapCents: number,
  now: number = Date.now(),
): Promise<void> {
  const estimate = estimateRunCostMicros(numCalls, strongEnabled);
  if (budgetExceeded(estimate)) {
    throw new BudgetError(`estimated run cost $${(estimate / 1_000_000).toFixed(4)} exceeds RUN_BUDGET_USD $${RUN_BUDGET_USD}`);
  }
  const monthStart = new Date(now);
  const startMs = Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), 1);
  const spent = await ledgerTotalMicrosSince(workspaceId, startMs);
  const capMicros = monthlyCapCents * 10_000;
  if (spent + estimate > capMicros) {
    throw new BudgetError(
      `monthly cap exceeded: spent $${(spent / 1_000_000).toFixed(4)} + estimate $${(estimate / 1_000_000).toFixed(4)} > cap $${(capMicros / 1_000_000).toFixed(2)}`,
    );
  }
}

/**
 * dispatch: INSERT OR IGNORE on the UNIQUE run_key. Returns created=false
 * when the identical key already exists (idempotent no-op, docs/api.md #4).
 */
export async function dispatchRunCore(
  workspaceId: string,
  trigger: "manual" | "cron",
  opts: { now?: () => number; batch?: number } = {},
): Promise<{ created: boolean; runId: string | null; runKey: string }> {
  const now = (opts.now ?? (() => Date.now()))();
  await ensureDb();
  const client = getClient();

  const date = new Date(now);
  const prefix = `${workspaceId}:${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}:`;
  let batch = opts.batch;
  if (batch === undefined) {
    const countRows = await client.execute({
      sql: `SELECT COUNT(*) AS n FROM runs WHERE run_key LIKE ?`,
      args: [`${prefix}%`],
    });
    batch = Number(countRows.rows[0]?.n ?? 0) + 1;
  }
  const runKey = runKeyFor(workspaceId, now, batch);
  const runId = ulid(now);

  const insert = await client.execute({
    sql: `INSERT OR IGNORE INTO runs (id, workspace_id, status, run_key, trigger, attempts, queued_at)
          VALUES (?, ?, 'queued', ?, ?, 0, ?)`,
    args: [runId, workspaceId, runKey, trigger, now],
  });
  if (insert.rowsAffected === 0) {
    const existing = await client.execute({
      sql: `SELECT id FROM runs WHERE run_key = ? LIMIT 1`,
      args: [runKey],
    });
    return { created: false, runId: (existing.rows[0]?.id as string | undefined) ?? null, runKey };
  }
  return { created: true, runId, runKey };
}

/** Single-statement claim: queued -> running. Returns the claimed row or null. */
export async function claimNextQueuedRun(now: number): Promise<RunRow | null> {
  const client = getClient();
  const res = await client.execute({
    sql: `UPDATE runs
          SET status = 'running',
              started_at = COALESCE(started_at, ?),
              heartbeat_at = ?,
              attempts = attempts + 1
          WHERE id = (SELECT id FROM runs WHERE status = 'queued' ORDER BY queued_at LIMIT 1)
          RETURNING id, workspace_id, status, attempts`,
    args: [now, now],
  });
  if (res.rows.length === 0) return null;
  const r = res.rows[0]!;
  return {
    id: String(r.id),
    workspace_id: String(r.workspace_id),
    status: String(r.status),
    attempts: Number(r.attempts),
  };
}

/** Reaper (#19): stale running -> queued, attempts+1. Returns rows requeued. */
export async function reapStaleRuns(now: number, staleMs = STALE_RUN_MS): Promise<number> {
  const client = getClient();
  const res = await client.execute({
    sql: `UPDATE runs
          SET status = 'queued',
              attempts = attempts + 1,
              error = 'stale run requeued by reaper (heartbeat older than 5min)',
              heartbeat_at = NULL
          WHERE status = 'running' AND heartbeat_at < ?
          RETURNING id`,
    args: [now - staleMs],
  });
  return res.rows.length;
}

async function markSucceeded(runId: string, now: number): Promise<void> {
  const client = getClient();
  await client.execute({
    sql: `UPDATE runs SET status = 'succeeded', finished_at = ?, error = NULL WHERE id = ?`,
    args: [now, runId],
  });
}

async function markFailedOrRequeue(run: RunRow, errorMessage: string, now: number): Promise<"requeued" | "failed"> {
  const client = getClient();
  if (run.attempts >= MAX_ATTEMPTS) {
    await client.execute({
      sql: `UPDATE runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?`,
      args: [now, errorMessage.slice(0, 1000), run.id],
    });
    return "failed";
  }
  await client.execute({
    sql: `UPDATE runs SET status = 'queued', error = ?, heartbeat_at = NULL WHERE id = ?`,
    args: [errorMessage.slice(0, 1000), run.id],
  });
  return "requeued";
}

/**
 * drainQueue: reap stale -> claim one queued run at a time -> execute -> apply
 * status machine. Both pulse endpoints (/api/queue/run, /api/cron/tick) and
 * the manual dispatch action call this. Idempotent: nothing queued => zeros.
 */
export async function drainQueue(opts: { fetchImpl?: typeof fetch; now?: () => number; maxRuns?: number } = {}): Promise<DrainStats> {
  const now = (opts.now ?? (() => Date.now()))();
  await ensureDb();
  const stats: DrainStats = { picked: 0, succeeded: 0, failed: 0, skipped: 0, staleRequeued: 0 };

  stats.staleRequeued = await reapStaleRuns(now);

  const maxRuns = opts.maxRuns ?? 10;
  for (let i = 0; i < maxRuns; i++) {
    const claimed = await claimNextQueuedRun(now);
    if (!claimed) break;
    stats.picked += 1;
    try {
      await runRun(claimed.id, { fetchImpl: opts.fetchImpl, now: opts.now });
      await markSucceeded(claimed.id, now);
      stats.succeeded += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isLlmKeyMissing(err)) {
        await recordLedger({
          workspaceId: claimed.workspace_id,
          runId: claimed.id,
          kind: "search",
          model: "none",
          costUsdMicros: 0,
        });
      }
      const outcome = await markFailedOrRequeue(claimed, message, now);
      if (outcome === "failed") stats.failed += 1;
      else stats.skipped += 1;
    }
  }
  return stats;
}

/**
 * Rate-limited manual dispatch (#35, S5): per-workspace fixed window on
 * `ws:{id}:runs` so hammering "Run audit" can't burn budget.
 */
export const RUN_DISPATCH_LIMIT = 12;
export const RUN_DISPATCH_WINDOW_MS = 60 * 60 * 1000;

export async function dispatchRunRateLimited(
  workspaceId: string,
  trigger: "manual" | "cron",
  numCalls: number,
  strongEnabled: boolean,
  monthlyCapCents: number,
  opts: { now?: () => number } = {},
): Promise<{ created: boolean; runId: string | null } | { error: "rate_limited" | "budget" }> {
  const now = (opts.now ?? (() => Date.now()))();
  const rl = await rateLimitConsume(`ws:${workspaceId}:runs`, RUN_DISPATCH_LIMIT, RUN_DISPATCH_WINDOW_MS, now);
  if (!rl.allowed) {
    return { error: "rate_limited" };
  }
  try {
    await checkBudgets(workspaceId, numCalls, strongEnabled, monthlyCapCents, now);
  } catch (err) {
    if (err instanceof BudgetError) return { error: "budget" };
    throw err;
  }
  return await dispatchRunCore(workspaceId, trigger, { now: opts.now });
}

/** Used by cron tick (no rate limit, cron trusted via CRON_SECRET). */
export async function dispatchCronRun(
  workspaceId: string,
  numCalls: number,
  strongEnabled: boolean,
  monthlyCapCents: number,
  opts: { now?: () => number } = {},
): Promise<{ created: boolean; runId: string | null } | { error: "budget" }> {
  const now = (opts.now ?? (() => Date.now()))();
  try {
    await checkBudgets(workspaceId, numCalls, strongEnabled, monthlyCapCents, now);
  } catch (err) {
    if (err instanceof BudgetError) return { error: "budget" };
    throw err;
  }
  return await dispatchRunCore(workspaceId, "cron", { now: opts.now });
}

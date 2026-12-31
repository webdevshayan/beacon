import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { ensureDb, getDb } from "@/db";
import { costLedger } from "@/db/schema";
import { ulid } from "@/lib/ulid";

/**
 * cost_ledger writer + month-to-date reader (docs/run-engine.md #1.6, #31).
 * Every call — success, failure, cache hit — appends a row (0-cost rows keep
 * the audit trail complete). No floating-point money beyond the config layer.
 */
export type LedgerKind = "search" | "cheap" | "strong" | "pdf" | "og" | "cache_hit";

export interface LedgerEntry {
  workspaceId: string;
  runId?: string | null;
  kind: LedgerKind;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
  costUsdMicros: number;
  createdAt?: number;
}

export async function recordLedger(entry: LedgerEntry): Promise<void> {
  await ensureDb();
  const db = getDb();
  await db.insert(costLedger).values({
    id: ulid(),
    workspaceId: entry.workspaceId,
    runId: entry.runId ?? null,
    kind: entry.kind,
    model: entry.model,
    tokensIn: entry.tokensIn ?? 0,
    tokensOut: entry.tokensOut ?? 0,
    costUsdMicros: entry.costUsdMicros,
    createdAt: entry.createdAt ?? Date.now(),
  });
}

export interface MonthToDate {
  totalMicros: number;
  byKind: { kind: string; costUsdMicros: number; calls: number }[];
  byModel: { model: string; costUsdMicros: number; tokensIn: number; tokensOut: number }[];
  byDay: { day: string; costUsdMicros: number }[];
}

function monthStartUtc(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export async function ledgerMonthToDate(workspaceId: string, now = Date.now()): Promise<MonthToDate> {
  await ensureDb();
  const db = getDb();
  const start = monthStartUtc(now);
  const rows = await db
    .select({
      kind: costLedger.kind,
      model: costLedger.model,
      costUsdMicros: costLedger.costUsdMicros,
      tokensIn: costLedger.tokensIn,
      tokensOut: costLedger.tokensOut,
      createdAt: costLedger.createdAt,
    })
    .from(costLedger)
    .where(and(eq(costLedger.workspaceId, workspaceId), gte(costLedger.createdAt, start)));

  const byKind = new Map<string, { costUsdMicros: number; calls: number }>();
  const byModel = new Map<string, { costUsdMicros: number; tokensIn: number; tokensOut: number }>();
  const byDay = new Map<string, number>();
  let totalMicros = 0;
  for (const r of rows) {
    totalMicros += r.costUsdMicros;
    const kindEntry = byKind.get(r.kind) ?? { costUsdMicros: 0, calls: 0 };
    kindEntry.costUsdMicros += r.costUsdMicros;
    kindEntry.calls += 1;
    byKind.set(r.kind, kindEntry);
    const modelEntry = byModel.get(r.model) ?? { costUsdMicros: 0, tokensIn: 0, tokensOut: 0 };
    modelEntry.costUsdMicros += r.costUsdMicros;
    modelEntry.tokensIn += r.tokensIn;
    modelEntry.tokensOut += r.tokensOut;
    byModel.set(r.model, modelEntry);
    const day = new Date(r.createdAt).toISOString().slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + r.costUsdMicros);
  }
  return {
    totalMicros,
    byKind: [...byKind.entries()].map(([kind, v]) => ({ kind, ...v })),
    byModel: [...byModel.entries()].map(([model, v]) => ({ model, ...v })),
    byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, costUsdMicros]) => ({ day, costUsdMicros })),
  };
}

/** Per-run ledger rollup for the costs page (spend per run). */
export async function ledgerForRun(workspaceId: string, runId: string) {
  await ensureDb();
  const db = getDb();
  return db
    .select({
      kind: costLedger.kind,
      model: costLedger.model,
      tokensIn: costLedger.tokensIn,
      tokensOut: costLedger.tokensOut,
      costUsdMicros: costLedger.costUsdMicros,
    })
    .from(costLedger)
    .where(and(eq(costLedger.workspaceId, workspaceId), eq(costLedger.runId, runId)));
}

/** SQL-side total (used by the pre-dispatch cap check). */
export async function ledgerTotalMicrosSince(workspaceId: string, sinceMs: number): Promise<number> {
  await ensureDb();
  const db = getDb();
  const rows = await db
    .select({ total: sql<number>`COALESCE(SUM(${costLedger.costUsdMicros}), 0)` })
    .from(costLedger)
    .where(and(eq(costLedger.workspaceId, workspaceId), gte(costLedger.createdAt, sinceMs)));
  return Number(rows[0]?.total ?? 0);
}

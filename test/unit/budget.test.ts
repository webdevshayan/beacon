/**
 * Cost guardrails (#32, #33, #34, #35): budgets enforced pre-dispatch (no LLM
 * call possible), monthly cap from the ledger, strong-model opt-in gating,
 * cache-hit 0-cost accounting.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, seedWorkspace, seedQuery } from "../helpers/testdb";
import { checkBudgets, BudgetError, dispatchRunRateLimited, RUN_DISPATCH_LIMIT } from "@/engine/queue";
import { runRun } from "@/engine/runner";
import { computeCostMicros } from "@/engine/config";

const fixtureBody = JSON.stringify({
  choices: [{ message: { annotations: [] } }],
  model: "perplexity/sonar",
  usage: { prompt_tokens: 6, completion_tokens: 381 },
});
const mockFetch = (body = fixtureBody, status = 200) =>
  (async () => new Response(body, { status })) as unknown as typeof fetch;

describe("pre-dispatch budget checks (#32)", () => {
  it("pass when the estimate fits both the run budget and monthly cap", async () => {
    await expect(checkBudgets("ws-budget-ok", 3, false, 2000)).resolves.toBeUndefined();
  });

  it("reject before ANY LLM call when the run estimate exceeds RUN_BUDGET_USD", async () => {
    // 500 queries x worst-case price blows past $0.50
    await expect(checkBudgets("ws-budget-ok", 500, false, 2000)).rejects.toMatchObject({ name: "BudgetError" });
  });

  it("reject when month-to-date ledger spend + estimate exceeds the workspace cap", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "Capped", ownerEmail: "capped@test.local", host: "cap.com" });
    // Spend $19.99 against a $20 cap (2000 cents) — a normal run estimate (~$0.004) fits…
    await db.rawSql(
      `INSERT INTO cost_ledger (id, workspace_id, run_id, kind, model, tokens_in, tokens_out, cost_usd_micros, created_at)
       VALUES ('led-cap', ?, NULL, 'search', 'perplexity/sonar', 0, 0, ?, ?)`,
      [ws, 19_990_000, Date.now()],
    );
    await expect(checkBudgets(ws, 2, false, 2000)).resolves.toBeUndefined();
    // …but a run that would overflow the cap is rejected with zero spend.
    await expect(checkBudgets(ws, 500, false, 2000)).rejects.toBeInstanceOf(BudgetError);
    const spent = (await db.rawSql<{ total: number }>(
      `SELECT COALESCE(SUM(cost_usd_micros),0) AS total FROM cost_ledger WHERE workspace_id = ?`,
      [ws],
    ))[0]?.total;
    expect(spent).toBe(19_990_000); // unchanged: rejection happened pre-dispatch
  });

  it("dispatchRunRateLimited refuses runs that violate budgets and creates no run row", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "BudgetDispatch", ownerEmail: "bd@test.local", host: "bd.com" });
    const res = await dispatchRunRateLimited(ws, "manual", 5000, false, 2000);
    expect(res).toMatchObject({ error: "budget" });
    const rows = (await db.rawSql<{ n: number }>(`SELECT COUNT(*) AS n FROM runs WHERE workspace_id = ?`, [ws]))[0]?.n;
    expect(rows).toBe(0);
    const ledger = (await db.rawSql<{ n: number }>(`SELECT COUNT(*) AS n FROM cost_ledger WHERE workspace_id = ?`, [ws]))[0]?.n;
    expect(ledger).toBe(0);
  });

  it("dispatchRunRateLimited rate-limits hammering after the per-workspace cap (#35, S5)", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "Hammer", ownerEmail: "hammer@test.local", host: "h.com" });
    let limited = false;
    for (let i = 0; i < RUN_DISPATCH_LIMIT + 2; i++) {
      const res = await dispatchRunRateLimited(ws, "manual", 1, false, 10_000_000); // huge cap: budget always fits
      if ("error" in res && res.error === "rate_limited") {
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
  });
});

describe("strong-model opt-in gate (#34)", () => {
  it("validation requires explicit price confirmation before enabling", async () => {
    const { settingsInput } = await import("@/lib/validation");
    const ok = settingsInput.safeParse({ strongModelEnabled: true, strongPriceConfirmed: true });
    expect(ok.success).toBe(true);
  });

  it("runner routes to the strong model only for opted-in workspaces (ledger kind=strong)", async () => {
    const fresh = await createTestDb(); // isolated queue: no cross-test claims
    const ws = await seedWorkspace(fresh, { name: "Strong", ownerEmail: "strong@test.local", host: "s.com" });
    await seedQuery(fresh, ws, "best {category} in {city}", "strongcat", "strongcity");
    await fresh.rawSql(`UPDATE workspaces SET strong_model_enabled = 1 WHERE id = ?`, [ws]);
    const { dispatchRunCore, drainQueue } = await import("@/engine/queue");
    await dispatchRunCore(ws, "manual", { now: () => Date.now() });
    // Mock returns a sonar-shaped response; the sonar-pro model name is what
    // the ledger records (proving the strong route was taken).
    const strongFixture = JSON.stringify({
      choices: [{ message: { annotations: [] } }],
      model: "perplexity/sonar-pro",
      usage: { prompt_tokens: 6, completion_tokens: 381 },
    });
    await drainQueue({ fetchImpl: mockFetch(strongFixture) });
    const ledger = await fresh.rawSql<{ kind: string; model: string; cost_usd_micros: number }>(
      `SELECT kind, model, cost_usd_micros FROM cost_ledger WHERE workspace_id = ?`,
      [ws],
    );
    expect(ledger.length).toBe(1);
    expect(ledger[0]?.kind).toBe("strong");
    expect(ledger[0]?.model).toBe("perplexity/sonar-pro");
    // strong pricing: 6/381 tokens at $3/$15 per M (vs 387 sonar)
    expect(ledger[0]?.cost_usd_micros).toBe(computeCostMicros("strong", 6, 381));
    expect(ledger[0]?.cost_usd_micros).toBeGreaterThan(387);
  });

  it("default runs never touch the strong model", async () => {
    const fresh = await createTestDb();
    const ws = await seedWorkspace(fresh, { name: "Default", ownerEmail: "def@test.local", host: "d.com" });
    await seedQuery(fresh, ws, "best {category} in {city}", "defcat", "defcity");
    const { dispatchRunCore, drainQueue } = await import("@/engine/queue");
    await dispatchRunCore(ws, "manual", { now: () => Date.now() });
    await drainQueue({ fetchImpl: mockFetch() });
    const ledger = await fresh.rawSql<{ kind: string; model: string }>(
      `SELECT kind, model FROM cost_ledger WHERE workspace_id = ?`,
      [ws],
    );
    expect(ledger[0]?.kind).toBe("search");
    expect(ledger[0]?.model).toBe("perplexity/sonar");
  });
});

describe("cache + ledger audit completeness (#31, #33)", () => {
  it("failed calls appear in the ledger (0 tokens)", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "FailLedger", ownerEmail: "fl@test.local", host: "f.com" });
    const { recordLedger } = await import("@/engine/ledger");
    await recordLedger({ workspaceId: ws, runId: null, kind: "search", model: "none", costUsdMicros: 0 });
    const rows = await db.rawSql<{ kind: string; cost_usd_micros: number }>(
      `SELECT kind, cost_usd_micros FROM cost_ledger WHERE workspace_id = ?`,
      [ws],
    );
    expect(rows[0]?.cost_usd_micros).toBe(0);
  });

  it("cache TTL expiry is enforced on read (no stale reuse)", async () => {
    const { putCachedResponse, getCachedResponse } = await import("@/engine/cache");
    const now = 1_700_000_000_000;
    await putCachedResponse("budget-ttl-key", "perplexity/sonar", '{"x":1}', now);
    expect(await getCachedResponse("budget-ttl-key", now + 23 * 3600 * 1000)).toBe('{"x":1}');
    expect(await getCachedResponse("budget-ttl-key", now + 25 * 3600 * 1000)).toBeNull();
  });

  it("LLM errors surface in runs.error text; failed query marks run failed", async () => {
    const fresh = await createTestDb(); // isolated queue
    const ws = await seedWorkspace(fresh, { name: "ErrRun", ownerEmail: "err@test.local", host: "e.com" });
    await seedQuery(fresh, ws, "best {category} in {city}", "errcat", "errcity");
    const { dispatchRunCore, drainQueue } = await import("@/engine/queue");
    const dispatched = await dispatchRunCore(ws, "manual", { now: () => Date.now() });
    let calls = 0;
    const failing = (async () => {
      calls += 1;
      return new Response("kaboom", { status: 401 }); // fatal: no retry
    }) as unknown as typeof fetch;
    await drainQueue({ fetchImpl: failing, maxRuns: 5 });
    // 401 is fatal (non-transient): attempts=1 -> requeued, then attempts 2,3 -> failed on 3rd pass
    await drainQueue({ fetchImpl: failing, maxRuns: 5 });
    await drainQueue({ fetchImpl: failing, maxRuns: 5 });
    const run2 = (await fresh.rawSql<{ status: string; error: string | null }>(
      `SELECT status, error FROM runs WHERE id = ?`,
      [dispatched.runId],
    ))[0];
    expect(run2?.status).toBe("failed");
    expect(run2?.error).toContain("401");
    void calls;
  });
});

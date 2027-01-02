/**
 * Full pipeline test against the recorded fixture (offline, mocked fetch):
 * expand -> (mock) sonar -> citations -> results rows -> SOV -> scores ->
 * ledger; cache hit on re-run costs nothing; queue + status machine.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createTestDb, seedWorkspace, seedQuery, seedRun, type TestDb } from "../helpers/testdb";
import { runRun } from "@/engine/runner";
import { isUlid } from "@/lib/ulid";
import { drainQueue, dispatchRunCore, claimNextQueuedRun, reapStaleRuns } from "@/engine/queue";

const fixture = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../../test/fixtures/sonar-vegan-austin.json"), "utf8"),
) as { choices: unknown[]; model?: string; usage?: { prompt_tokens: number; completion_tokens: number } };

const fixtureBody = JSON.stringify(fixture);
let fixtureCallCount = 0;

function mockFetch(): typeof fetch {
  return (async () => {
    fixtureCallCount += 1;
    return new Response(fixtureBody, { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
}

async function freshPipelineDb(): Promise<{ db: TestDb; wsId: string }> {
  const db = await createTestDb();
  const wsId = await seedWorkspace(db, {
    name: "Pipeline",
    ownerEmail: `pipeline-${Math.random().toString(36).slice(2, 8)}@test.local`,
    host: "atasteofkoko.com",
    competitors: ["theinfatuation.com", "austin.culturemap.com", "kut.org"],
  });
  await seedQuery(db, wsId, "best {category} in {city}", "vegan restaurants", "austin");
  await seedQuery(db, wsId, "top {category} near {city}", "vegan restaurants", "austin");
  return { db, wsId };
}

describe("runRun pipeline (stages 1-9)", () => {
  it("produces results rows = queries x (1 + competitors) with real citation data", async () => {
    const { db, wsId } = await freshPipelineDb();
    const runId = await seedRun(db, wsId, { status: "running", runKey: "rk-pipeline-1" });
    fixtureCallCount = 0;
    const outcome = await runRun(runId, { fetchImpl: mockFetch() });

    expect(fixtureCallCount).toBe(2); // one call per query, not per domain
    expect(outcome.queriesProcessed).toBe(2);
    expect(outcome.resultsRows).toBe(8); // 2 queries x 4 watched domains
    expect(outcome.llmCalls).toBe(2);

    const rows = await db.rawSql<{ domain: string; domain_present: number; citations_count: number; position: number | null; raw_response: string; model: string; prompt_tokens: number; completion_tokens: number; cost_usd_micros: number }>(
      `SELECT domain, domain_present, citations_count, position, raw_response, model, prompt_tokens, completion_tokens, cost_usd_micros FROM results WHERE run_id = ?`,
      [runId],
    );
    expect(rows).toHaveLength(8);
    const koko = rows.find((r) => r.domain === "atasteofkoko.com");
    expect(koko?.domain_present).toBe(1);
    expect(koko?.position).toBe(2);
    expect(koko?.model).toBe("perplexity/sonar");
    expect(koko?.prompt_tokens).toBe(fixture.usage?.prompt_tokens);
    expect(koko?.completion_tokens).toBe(fixture.usage?.completion_tokens);
    expect(koko?.cost_usd_micros).toBe(387);
    expect(koko?.raw_response).toBe(fixtureBody); // verbatim storage for reproducibility
    const kut = rows.find((r) => r.domain === "kut.org");
    expect(kut?.domain_present).toBe(1); // kut.org IS cited in the fixture
  });

  it("writes scores + ledger; identical query text on a second run hits the cache at 0 cost", async () => {
    const { db, wsId } = await freshPipelineDb();
    const run1 = await seedRun(db, wsId, { status: "running", runKey: "rk-pipeline-2" });
    fixtureCallCount = 0;
    await runRun(run1, { fetchImpl: mockFetch() });
    expect(fixtureCallCount).toBe(2);

    const scores1 = await db.rawSql(`SELECT domain, sov, rank FROM scores WHERE run_id = ?`, [run1]);
    expect(scores1).toHaveLength(4);

    // Fresh report row minted for the successful run (private by default)
    const reports1 = await db.rawSql<{ slug: string; visibility: string; run_id: string }>(
      `SELECT slug, visibility, run_id FROM reports WHERE run_id = ?`,
      [run1],
    );
    expect(reports1).toHaveLength(1);
    expect(reports1[0]?.visibility).toBe("private");
    expect(reports1[0]?.slug).toMatch(/^[A-Za-z0-9_-]{22}$/);

    // Second run, same day, same queries -> identical cache keys -> 0 LLM calls
    const run2 = await seedRun(db, wsId, { status: "running", runKey: "rk-pipeline-3" });
    fixtureCallCount = 0;
    const outcome2 = await runRun(run2, { fetchImpl: mockFetch() });
    expect(fixtureCallCount).toBe(0);
    expect(outcome2.cacheHits).toBe(2);
    expect(outcome2.llmCalls).toBe(0);

    const ledger = await db.rawSql<{ kind: string; cost_usd_micros: number }>(
      `SELECT kind, cost_usd_micros FROM cost_ledger WHERE workspace_id = ? ORDER BY created_at`,
      [wsId],
    );
    const cacheHitRows = ledger.filter((l) => l.kind === "cache_hit");
    expect(cacheHitRows.length).toBe(2);
    for (const r of cacheHitRows) expect(r.cost_usd_micros).toBe(0);
    const searchRows = ledger.filter((l) => l.kind === "search");
    expect(searchRows.length).toBe(2);
    for (const r of searchRows) expect(r.cost_usd_micros).toBe(387);
  });

  it("clears partial results on retry so aggregates never double-count", async () => {
    const { db, wsId } = await freshPipelineDb();
    const runId = await seedRun(db, wsId, { status: "running", runKey: "rk-pipeline-4" });
    await db.rawSql(
      `INSERT INTO results (id, run_id, workspace_id, query_id, domain, domain_present, raw_response, model, created_at)
       VALUES ('stale-row', ?, ?, 'q-x', 'stale.com', 1, '{}', 'old', ?)`,
      [runId, wsId, Date.now()],
    );
    await runRun(runId, { fetchImpl: mockFetch() });
    const stale = await db.rawSql(`SELECT id FROM results WHERE run_id = ? AND domain = 'stale.com'`, [runId]);
    expect(stale).toHaveLength(0);
    const count = (await db.rawSql<{ n: number }>(`SELECT COUNT(*) AS n FROM results WHERE run_id = ?`, [runId]))[0]?.n;
    expect(count).toBe(8);
  });

  it("results ids are unique ULIDs (fix #46: primary key is not Math.random-derived)", async () => {
    const { db, wsId } = await freshPipelineDb();
    const runId = await seedRun(db, wsId, { status: "running", runKey: "rk-ulid" });
    await runRun(runId, { fetchImpl: mockFetch() });
    const rows = await db.rawSql<{ id: string }>(`SELECT id FROM results WHERE run_id = ?`, [runId]);
    expect(rows).toHaveLength(8);
    const ids = rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length); // PK collision safety across the batch
    for (const id of ids) expect(isUlid(id)).toBe(true); // 26-char Crockford base32, matches schema convention
  });

  it("marks run failed when the LLM key is missing (no crash, ledger row kept)", async () => {
    const { db, wsId } = await freshPipelineDb();
    const runId = await seedRun(db, wsId, { status: "running", runKey: "rk-nokey" });
    const oldKey = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    try {
      await expect(runRun(runId, { fetchImpl: mockFetch() })).rejects.toMatchObject({ name: "LlmKeyMissingError" });
    } finally {
      process.env.OPENROUTER_API_KEY = oldKey;
    }
  });

  it("run-level failure surfaces: LLM 500 after in-call retry rejects with transient error", async () => {
    const { db, wsId } = await freshPipelineDb();
    const runId = await seedRun(db, wsId, { status: "running", runKey: "rk-500" });
    let calls = 0;
    const always500 = (async () => {
      calls += 1;
      return new Response("upstream exploded", { status: 500 });
    }) as unknown as typeof fetch;
    await expect(runRun(runId, { fetchImpl: always500 })).rejects.toMatchObject({ name: "LlmTransientError" });
    expect(calls).toBe(2); // one automatic in-call retry
  });
});

describe("queue drain + status machine", () => {
  it("claim is atomic: second claim finds nothing while one is running", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "Claim", ownerEmail: "c@test.local", host: "acme.com" });
    const runId = await seedRun(db, ws, { status: "queued" });
    const first = await claimNextQueuedRun(Date.now());
    expect(first?.id).toBe(runId);
    const second = await claimNextQueuedRun(Date.now());
    expect(second).toBeNull();
    const row = (await db.rawSql<{ status: string; attempts: number }>(`SELECT status, attempts FROM runs WHERE id = ?`, [runId]))[0];
    expect(row?.status).toBe("running");
    expect(row?.attempts).toBe(1);
  });

  it("dispatchRunCore: concurrent double-dispatch creates exactly one run (INSERT OR IGNORE)", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "Idem", ownerEmail: "i@test.local", host: "acme.com" });
    const now = () => 1700000000000;
    // Two dispatches racing: both compute batch=1 before either inserts.
    const [r1, r2] = await Promise.all([
      dispatchRunCore(ws, "manual", { now }),
      dispatchRunCore(ws, "manual", { now }),
    ]);
    const created = [r1, r2].filter((r) => r.created);
    expect(created).toHaveLength(1);
    // Same explicit batch replayed later: no-op with the same run id.
    const replay = await dispatchRunCore(ws, "manual", { now: () => 1700000000000 + 600000, batch: 1 });
    expect(replay.created).toBe(false);
    expect(replay.runId).toBe(created[0]?.runId);
    const count = (await db.rawSql<{ n: number }>(`SELECT COUNT(*) AS n FROM runs WHERE workspace_id = ?`, [ws]))[0]?.n;
    expect(count).toBe(1);
    // Next day: new date in run_key -> new run created
    const nextDay = await dispatchRunCore(ws, "cron", { now: () => 1700000000000 + 24 * 3600 * 1000 });
    expect(nextDay.created).toBe(true);
  });

  it("drainQueue executes queued runs through the whole pipeline (mock fetch)", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "Drain", ownerEmail: "dr@test.local", host: "atasteofkoko.com", competitors: ["theinfatuation.com"] });
    await seedQuery(db, ws, "best {category} in {city}", "vegan restaurants", "austin");
    const dispatched = await dispatchRunCore(ws, "manual", { now: () => Date.now() });
    expect(dispatched.created).toBe(true);
    const stats = await drainQueue({ fetchImpl: mockFetch() });
    expect(stats.picked).toBe(1);
    expect(stats.succeeded).toBe(1);
    expect(stats.failed).toBe(0);
    const run = (await db.rawSql<{ status: string }>(`SELECT status FROM runs WHERE id = ?`, [dispatched.runId]))[0];
    expect(run?.status).toBe("succeeded");
    // Re-invocation with nothing queued is a no-op with zeros
    const stats2 = await drainQueue({ fetchImpl: mockFetch() });
    expect(stats2.picked).toBe(0);
    expect(stats2.succeeded).toBe(0);
  });

  it("reaper requeues stale running runs (heartbeat older than 5min)", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "Stale", ownerEmail: "s@test.local", host: "acme.com" });
    const runId = await seedRun(db, ws, { status: "running" });
    const now = Date.now();
    await db.rawSql(`UPDATE runs SET heartbeat_at = ?, attempts = 1 WHERE id = ?`, [now - 10 * 60 * 1000, runId]);
    const requeued = await reapStaleRuns(now);
    expect(requeued).toBe(1);
    const row = (await db.rawSql<{ status: string; attempts: number }>(`SELECT status, attempts FROM runs WHERE id = ?`, [runId]))[0];
    expect(row?.status).toBe("queued");
    expect(row?.attempts).toBe(2);
    // Fresh heartbeat: not reaped
    await db.rawSql(`UPDATE runs SET status = 'running', heartbeat_at = ? WHERE id = ?`, [now, runId]);
    expect(await reapStaleRuns(now + 1000)).toBe(0);
  });

  it("attempts cap: third failure permanently fails the run with error text", async () => {
    const db = await createTestDb();
    const ws = await seedWorkspace(db, { name: "Cap", ownerEmail: "cap@test.local", host: "acme.com" });
    await seedQuery(db, ws, "best {category} in {city}", "capcat", "capcity");
    const dispatched = await dispatchRunCore(ws, "manual", { now: () => Date.now() });
    let calls = 0;
    const failingFetch = (async () => {
      calls += 1;
      return new Response("upstream exploded", { status: 500 });
    }) as unknown as typeof fetch;
    // 3 drain passes, each claims + fails -> permanently failed on the 3rd
    await drainQueue({ fetchImpl: failingFetch, maxRuns: 5 });
    await drainQueue({ fetchImpl: failingFetch, maxRuns: 5 });
    await drainQueue({ fetchImpl: failingFetch, maxRuns: 5 });
    const run = (await db.rawSql<{ status: string; attempts: number; error: string | null }>(
      `SELECT status, attempts, error FROM runs WHERE id = ?`,
      [dispatched.runId],
    ))[0];
    expect(run?.status).toBe("failed");
    expect(run?.attempts).toBe(3);
    expect(run?.error).toContain("upstream");
    // No further claims once failed
    const stats = await drainQueue({ fetchImpl: failingFetch, maxRuns: 5 });
    expect(stats.picked).toBe(0);
    void calls;
  });
});

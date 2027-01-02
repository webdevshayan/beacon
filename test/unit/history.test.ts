/**
 * History window test (#47): listRunSnapshots must window over the LATEST
 * `limit` succeeded runs and read scores only for that window — never the
 * workspace's whole scores table. Instrumented driver counts rows the
 * scores SELECT actually returns.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { createTestDb, seedWorkspace, type TestDb } from "../helpers/testdb";
import { listRunSnapshots, latestSnapshot } from "@/db/queries/history";

const TOTAL_RUNS = 60;
const WINDOW = 30;

let db: TestDb;
let wsId: string;
let scoreRowsFetched = 0;
const runsOldestFirst: string[] = []; // ascending queued_at

beforeAll(async () => {
  db = await createTestDb();
  wsId = await seedWorkspace(db, { name: "History", ownerEmail: "hist@test.local", host: "acme.com" });
  const base = Date.now() - 10_000_000;
  for (let i = 0; i < TOTAL_RUNS; i++) {
    const id = `run-hist-${String(i).padStart(3, "0")}`;
    const queuedAt = base + i * 1000;
    await db.rawSql(
      `INSERT INTO runs (id, workspace_id, status, run_key, trigger, attempts, queued_at)
       VALUES (?, ?, 'succeeded', ?, 'manual', 0, ?)`,
      [id, wsId, `rk-hist-${i}`, queuedAt],
    );
    await db.rawSql(
      `INSERT INTO scores (id, workspace_id, run_id, domain, hits, total, sov, rank, computed_at)
       VALUES (?, ?, ?, 'acme.com', 1, 2, 0.5, 1, ?)`,
      [`score-hist-${i}`, wsId, id, queuedAt],
    );
    runsOldestFirst.push(id);
  }
  // Count score rows actually fetched by any scores SELECT through the driver.
  type Statement = { sql: string; args?: unknown[] };
  type ExecResult = { rows: { length: number } };
  const origExecute = db.client.execute.bind(db.client) as unknown as (stmt: Statement | string) => Promise<ExecResult>;
  (db.client as unknown as { execute: (stmt: Statement | string) => Promise<ExecResult> }).execute = (async (
    payload: Statement | string,
  ) => {
    const res = await origExecute(payload);
    const sqlText = typeof payload === "string" ? payload : payload.sql;
    if (/^select/i.test(sqlText) && /from\s+["'`]?scores/i.test(sqlText)) scoreRowsFetched += res.rows.length;
    return res;
  }) as typeof origExecute;
});

describe("listRunSnapshots window (#47)", () => {
  it("returns at most `limit` snapshots when the workspace has more runs", async () => {
    const snaps = await listRunSnapshots(wsId, WINDOW);
    expect(snaps.length).toBe(WINDOW);
  });

  it("windows over the LATEST runs: newest present, oldest evicted, output ascending", async () => {
    const snaps = await listRunSnapshots(wsId, WINDOW);
    const ids = snaps.map((s) => s.runId);
    expect(ids).toContain(runsOldestFirst[TOTAL_RUNS - 1]); // newest run included
    expect(ids).not.toContain(runsOldestFirst[0]); // oldest run outside the window
    const queued = snaps.map((s) => s.queuedAt);
    expect([...queued].sort((a, b) => a - b)).toEqual(queued); // trend chart expects ascending
  });

  it("does not read the whole scores table: rows fetched stay within the window", async () => {
    scoreRowsFetched = 0;
    await listRunSnapshots(wsId, WINDOW);
    // 60 score rows exist for the workspace; an unbounded read would fetch all.
    expect(scoreRowsFetched).toBeGreaterThan(0);
    expect(scoreRowsFetched).toBeLessThanOrEqual(WINDOW);
  });

  it("latestSnapshot returns the newest succeeded run", async () => {
    const snap = await latestSnapshot(wsId);
    expect(snap?.runId).toBe(runsOldestFirst[TOTAL_RUNS - 1]);
  });
});

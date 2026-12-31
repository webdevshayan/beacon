/**
 * Canonical SOV SQL test (#21): exactly one statement, window function,
 * SQLite dialect (CAST AS REAL / FILTER / NULLIF / RANK), matches a manual
 * fixture computation, idempotent re-scoring via UNIQUE(run_id, domain).
 */
import { describe, it, expect, beforeAll } from "vitest";
import { createTestDb, seedWorkspace, seedQuery, seedRun, seedResult, type TestDb } from "../helpers/testdb";
import { runCanonicalSovQuery, CANONICAL_SOV_SQL } from "@/engine/sov";
import { scoreRun } from "@/engine/score";

let db: TestDb;
let wsId: string;
let runId: string;

beforeAll(async () => {
  db = await createTestDb();
  wsId = await seedWorkspace(db, { name: "SOV", ownerEmail: "sov@test.local", host: "acme.com", competitors: ["rival1.com", "rival2.com", "rival3.com"] });
  const q1 = await seedQuery(db, wsId, "best {category} in {city}", "x", "y");
  const q2 = await seedQuery(db, wsId, "top {category} near {city}", "x", "y");
  runId = await seedRun(db, wsId, { status: "succeeded" });

  // 2 queries x 4 domains. Manual fixture expectation:
  // acme.com:   hit q1 only                    -> 1/2 = 0.5
  // rival1.com: hit q1 and q2                  -> 2/2 = 1.0
  // rival2.com: hit none                       -> 0/2 = 0.0
  // rival3.com: hit q2 only                    -> 1/2 = 0.5
  await seedResult(db, { runId, workspaceId: wsId, queryId: q1, domain: "acme.com", present: 1 });
  await seedResult(db, { runId, workspaceId: wsId, queryId: q1, domain: "rival1.com", present: 1 });
  await seedResult(db, { runId, workspaceId: wsId, queryId: q1, domain: "rival2.com", present: 0 });
  await seedResult(db, { runId, workspaceId: wsId, queryId: q1, domain: "rival3.com", present: 0 });
  await seedResult(db, { runId, workspaceId: wsId, queryId: q2, domain: "acme.com", present: 0 });
  await seedResult(db, { runId, workspaceId: wsId, queryId: q2, domain: "rival1.com", present: 1 });
  await seedResult(db, { runId, workspaceId: wsId, queryId: q2, domain: "rival2.com", present: 0 });
  await seedResult(db, { runId, workspaceId: wsId, queryId: q2, domain: "rival3.com", present: 1 });
});

describe("canonical SOV statement", () => {
  it("is one statement with the documented shape", () => {
    expect(CANONICAL_SOV_SQL).toContain("WITH per_run AS");
    expect(CANONICAL_SOV_SQL).toContain("CAST(COUNT(*) FILTER (WHERE domain_present) AS REAL)");
    expect(CANONICAL_SOV_SQL).toContain("RANK() OVER");
    expect(CANONICAL_SOV_SQL).toContain("NULLIF(SUM(total), 0)");
    expect(CANONICAL_SOV_SQL).not.toContain("::float"); // PostgreSQL-only syntax forbidden
    expect(CANONICAL_SOV_SQL).not.toContain("::");
  });

  it("computes SOV + rank matching the manual fixture computation", async () => {
    const rows = await runCanonicalSovQuery(db.client, wsId, runId);
    const byDomain = new Map(rows.map((r) => [r.domain, r]));
    expect(byDomain.get("rival1.com")?.sov).toBeCloseTo(1.0, 6);
    expect(byDomain.get("rival1.com")?.rank).toBe(1);
    expect(byDomain.get("acme.com")?.sov).toBeCloseTo(0.5, 6);
    expect(byDomain.get("rival3.com")?.sov).toBeCloseTo(0.5, 6);
    expect(byDomain.get("acme.com")?.rank).toBe(2); // RANK() ties at equal SOV
    expect(byDomain.get("rival3.com")?.rank).toBe(2);
    expect(byDomain.get("rival2.com")?.sov).toBeCloseTo(0.0, 6);
    expect(byDomain.get("rival2.com")?.rank).toBe(4);
    expect(byDomain.get("acme.com")?.hits).toBe(1);
    expect(byDomain.get("acme.com")?.total).toBe(2);
  });

  it("zero-division guard: empty run yields no rows (NULLIF)", async () => {
    const emptyRun = await seedRun(db, wsId, { status: "succeeded", runKey: "empty-run-key" });
    const rows = await runCanonicalSovQuery(db.client, wsId, emptyRun);
    expect(rows).toHaveLength(0);
  });

  it("scoreRun upserts rows; re-scoring is idempotent (UNIQUE(run_id, domain))", async () => {
    const written1 = await scoreRun(wsId, runId);
    expect(written1).toBe(4);
    const count1 = (await db.rawSql<{ n: number }>(`SELECT COUNT(*) AS n FROM scores WHERE run_id = ?`, [runId]))[0]?.n;
    expect(count1).toBe(4);
    const written2 = await scoreRun(wsId, runId, Date.now() + 1000);
    expect(written2).toBe(4);
    const count2 = (await db.rawSql<{ n: number }>(`SELECT COUNT(*) AS n FROM scores WHERE run_id = ?`, [runId]))[0]?.n;
    expect(count2).toBe(4);
    const updated = (await db.rawSql<{ computed_at: number }>(`SELECT computed_at FROM scores WHERE run_id = ? LIMIT 1`, [runId]))[0];
    expect(updated?.computed_at).toBeGreaterThan(0);
  });

  it("scores are workspace-scoped: another workspace's run is invisible", async () => {
    const ws2 = await seedWorkspace(db, { name: "Other", ownerEmail: "o@test.local", host: "other.com" });
    const rows = await runCanonicalSovQuery(db.client, ws2, runId);
    expect(rows).toHaveLength(0);
  });
});

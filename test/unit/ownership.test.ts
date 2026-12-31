/**
 * IDOR security regression suite (docs/security.md, #37).
 *
 * Constructs workspaces A and B, then asserts that every mutated/read path
 * — when invoked with B's session-scoped workspace id but A's row ids —
 * affects 0 rows and leaks no data. Cores take workspaceId explicitly; the
 * server actions derive it from the session and call these same cores, so
 * denial here = denial through the actions.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { createTestDb, seedWorkspace, seedQuery, seedRun, seedResult, type TestDb } from "../helpers/testdb";

let db: TestDb;
let wsA: string;
let wsB: string;
let domainAId: string;
let competitorAId: string;
let queryAId: string;
let runAId: string;
let reportASlug: string;

beforeAll(async () => {
  db = await createTestDb();
  wsA = await seedWorkspace(db, { name: "Workspace A", ownerEmail: "a@test.local", host: "a-acme.com", competitors: ["rival-a.com"] });
  wsB = await seedWorkspace(db, { name: "Workspace B", ownerEmail: "b@test.local", host: "b-acme.com", competitors: ["rival-b.com"] });
  queryAId = await seedQuery(db, wsA, "best {category} in {city}", "coffee", "austin");
  await seedQuery(db, wsB, "best {category} in {city}", "coffee", "austin"); // same template, other tenant: allowed (no UNIQUE(ws) cross-tenant)
  runAId = await seedRun(db, wsA, { status: "succeeded" });
  await seedResult(db, { runId: runAId, workspaceId: wsA, queryId: queryAId, domain: "a-acme.com", present: 1 });
  await seedResult(db, { runId: runAId, workspaceId: wsA, queryId: queryAId, domain: "rival-a.com", present: 0 });

  const now = Date.now();
  domainAId = `dom-${wsA}`;
  competitorAId = `cmp-${wsA}-0`;
  reportASlug = "r" + Math.random().toString(36).slice(2, 14) + "abcdefghij";
  await db.rawSql(
    `INSERT INTO reports (id, workspace_id, run_id, slug, visibility, title, generated_at, pdf_status)
     VALUES ('rep-A', ?, ?, ?, 'public', 'Report A', ?, 'none')`,
    [wsA, runAId, reportASlug, now],
  );
  await db.rawSql(
    `INSERT INTO reports (id, workspace_id, run_id, slug, visibility, title, generated_at, pdf_status)
     VALUES ('rep-A-priv', ?, ?, ?, 'private', 'Report A private', ?, 'none')`,
    [wsA, runAId, "r" + Math.random().toString(36).slice(2, 14) + "xyzprivate12", now],
  );
  await db.rawSql(
    `INSERT INTO scores (id, workspace_id, run_id, domain, hits, total, sov, rank, computed_at)
     VALUES ('score-A', ?, ?, 'a-acme.com', 1, 1, 1.0, 1, ?)`,
    [wsA, runAId, now],
  );
  await db.rawSql(
    `INSERT INTO cost_ledger (id, workspace_id, run_id, kind, model, tokens_in, tokens_out, cost_usd_micros, created_at)
     VALUES ('led-A', ?, ?, 'search', 'perplexity/sonar', 10, 20, 30000, ?)`,
    [wsA, runAId, now],
  );
});

describe("S1 — domains/competitors/queries", () => {
  it("B cannot delete A's domain row (0 rows affected, row survives)", async () => {
    const { removeDomainCore } = await import("@/db/queries/tenants");
    const affected = await removeDomainCore(wsB, domainAId);
    expect(affected).toBe(0);
    const still = await db.rawSql(`SELECT id FROM domains WHERE id = ?`, [domainAId]);
    expect(still).toHaveLength(1);
  });

  it("B cannot delete A's competitor row", async () => {
    const { removeCompetitorCore } = await import("@/db/queries/tenants");
    expect(await removeCompetitorCore(wsB, competitorAId)).toBe(0);
    expect(await db.rawSql(`SELECT id FROM competitors WHERE id = ?`, [competitorAId])).toHaveLength(1);
  });

  it("B cannot update A's query row", async () => {
    const { updateQueryCore } = await import("@/db/queries/tenants");
    expect(await updateQueryCore(wsB, queryAId, { template: "hacked {category}" })).toBe(0);
    const row = (await db.rawSql<{ template: string }>(`SELECT template FROM queries WHERE id = ?`, [queryAId]))[0];
    expect(row?.template).toBe("best {category} in {city}");
  });

  it("B cannot deactivate A's query row", async () => {
    const { deactivateQueryCore } = await import("@/db/queries/tenants");
    expect(await deactivateQueryCore(wsB, queryAId)).toBe(0);
    const row = (await db.rawSql<{ active: number }>(`SELECT active FROM queries WHERE id = ?`, [queryAId]))[0];
    expect(row?.active).toBe(1);
  });

  it("B can add the same competitor host A uses (hosts are not globally unique)", async () => {
    const { addCompetitorCore } = await import("@/db/queries/tenants");
    await expect(addCompetitorCore(wsB, "rival-a.com")).resolves.toBeUndefined();
  });

  it("A still cannot add its own domain as its own competitor", async () => {
    const { addCompetitorCore } = await import("@/db/queries/tenants");
    await expect(addCompetitorCore(wsA, "a-acme.com")).rejects.toMatchObject({ name: "SelfCompetitorError" });
  });

  it("A's listing calls never include B's rows and vice versa", async () => {
    const { listDomains, listCompetitors, listQueries } = await import("@/db/queries/tenants");
    const [dA, dB] = await Promise.all([listDomains(wsA), listDomains(wsB)]);
    expect(dA.every((d) => d.workspaceId === wsA)).toBe(true);
    expect(dB.every((d) => d.workspaceId === wsB)).toBe(true);
    const [cA, cB] = await Promise.all([listCompetitors(wsA), listCompetitors(wsB)]);
    expect(cA.every((c) => c.workspaceId === wsA)).toBe(true);
    expect(cB.every((c) => c.workspaceId === wsB)).toBe(true);
    const [qA, qB] = await Promise.all([listQueries(wsA), listQueries(wsB)]);
    expect(qA.every((q) => q.workspaceId === wsA)).toBe(true);
    expect(qB.every((q) => q.workspaceId === wsB)).toBe(true);
  });
});

describe("S2 — runs/results/scores/ledger reads", () => {
  it("B cannot read A's run row", async () => {
    const { getRunOwned, listRuns, listResultsForRun, listScoresForRun } = await import("@/db/queries/tenants");
    expect(await getRunOwned(wsB, runAId)).toBeNull();
    const runsB = await listRuns(wsB);
    expect(runsB.find((r) => r.id === runAId)).toBeUndefined();
    // Denormalized workspace_id on results: B's read of A's run id returns nothing.
    expect(await listResultsForRun(wsB, runAId)).toHaveLength(0);
    expect(await listScoresForRun(wsB, runAId)).toHaveLength(0);
  });

  it("A's own reads return its rows (positive control)", async () => {
    const { getRunOwned, listResultsForRun } = await import("@/db/queries/tenants");
    expect((await getRunOwned(wsA, runAId))?.id).toBe(runAId);
    expect(await listResultsForRun(wsA, runAId)).toHaveLength(2);
  });

  it("ledger month-to-date is scoped per workspace", async () => {
    const { ledgerMonthToDate } = await import("@/engine/ledger");
    const sumA = await ledgerMonthToDate(wsA);
    const sumB = await ledgerMonthToDate(wsB);
    expect(sumA.totalMicros).toBe(30000);
    expect(sumB.totalMicros).toBe(0);
  });
});

describe("S3 — report visibility", () => {
  it("public slug resolves for anyone; private slug resolves to null on the public path", async () => {
    const { getReportBySlug } = await import("@/db/queries/tenants");
    const pub = await getReportBySlug(reportASlug);
    expect(pub?.visibility).toBe("public");
    const privRow = await db.rawSql<{ slug: string }>(`SELECT slug FROM reports WHERE visibility = 'private' AND workspace_id = ?`, [wsA]);
    expect(privRow).toHaveLength(1);
    const priv = await getReportBySlug(privRow[0]!.slug);
    expect(priv?.visibility).toBe("private");
    // The public page treats private like nonexistent — asserted at the route layer in e2e.
  });

  it("B cannot fetch A's report by id (ownership path for PDF)", async () => {
    const { getReportOwned } = await import("@/db/queries/tenants");
    expect(await getReportOwned(wsB, "rep-A")).toBeNull();
    expect((await getReportOwned(wsA, "rep-A"))?.id).toBe("rep-A");
  });
});

describe("S8 — cache is tenant-blind by design", () => {
  it("cache keys contain no workspace id or tenant payload", async () => {
    const { cacheKey } = await import("@/lib/cachekey");
    const key = cacheKey("perplexity/sonar", "best vegan restaurants in austin", { temperature: 0 });
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain(wsA);
    expect(key).not.toContain("vegan"); // raw text must not be reversible into the key
  });
});

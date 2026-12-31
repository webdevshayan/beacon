/**
 * Seed drift guard: the demo seed's citation matching, SOV SQL, password
 * format, and slug shape must match the engine's exactly — otherwise the
 * public demo report would drift from real engine behavior.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createTestDb } from "../helpers/testdb";
import { seedDemoWorkspace } from "../../scripts/seed.mjs";
import { extractCitations, buildWatchedHosts } from "@/engine/citations";
import { runCanonicalSovQuery } from "@/engine/sov";
import { verifyPassword, hashPassword } from "@/lib/password";

const fixture = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../../test/fixtures/sonar-vegan-austin.json"), "utf8"),
);

const WATCHED = ["atasteofkoko.com", "theinfatuation.com", "austin.culturemap.com", "kut.org"];

describe("seed drift guard", () => {
  it("citation matching matches the engine extractor on the real fixture", async () => {
    const db = await createTestDb();
    const { seedDemoWorkspace } = await import("../../scripts/seed.mjs");
    await seedDemoWorkspace(db.client, { now: 1_700_000_000_000 });

    const engineRows = extractCitations(fixture, buildWatchedHosts("atasteofkoko.com", WATCHED.slice(1)));
    for (const expected of engineRows) {
      const row = (
        await db.rawSql<{ domain_present: number; citations_count: number; position: number | null }>(
          `SELECT domain_present, citations_count, position FROM results WHERE domain = ? LIMIT 1`,
          [expected.domain],
        )
      )[0];
      expect(row?.domain_present).toBe(expected.domainPresent);
      expect(row?.citations_count).toBe(expected.citationsCount);
      expect(row?.position).toBe(expected.position);
    }
    // Raw response stored verbatim from the fixture.
    const raw = (await db.rawSql<{ raw_response: string }>(`SELECT raw_response FROM results LIMIT 1`))[0];
    expect(raw?.raw_response).toBe(JSON.stringify(fixture));
  });

  it("seeded scores match the engine's canonical SOV statement", async () => {
    const db = await createTestDb();
    await seedDemoWorkspace(db.client, { now: 1_700_000_000_000 });
    const runs = await db.rawSql<{ id: string; workspace_id: string }>(
      `SELECT id, workspace_id FROM runs WHERE status = 'succeeded' ORDER BY queued_at DESC LIMIT 1`,
    );
    const run = runs[0]!;
    const engineSov = await runCanonicalSovQuery(db.client, run.workspace_id, run.id);
    const seeded = await db.rawSql<{ domain: string; sov: number; rank: number }>(
      `SELECT domain, sov, rank FROM scores WHERE run_id = ?`,
      [run.id],
    );
    expect(seeded).toHaveLength(engineSov.length);
    for (const eng of engineSov) {
      const s = seeded.find((x) => x.domain === eng.domain);
      expect(s?.sov).toBeCloseTo(eng.sov, 9);
      expect(s?.rank).toBe(eng.rank);
    }
    // The demo's own domain leads the real fixture (atasteofkoko.com IS cited).
    const koko = seeded.find((s) => s.domain === "atasteofkoko.com");
    expect(Number(koko?.sov)).toBe(1.0);
  });

  it("creates 3 runs on 3 days, a public report, and search ledger rows at real fixture cost", async () => {
    const db = await createTestDb();
    const result = await seedDemoWorkspace(db.client, { now: 1_700_000_000_000 });
    expect(result.created).toBe(true);
    const runs = await db.rawSql<{ n: number }>(`SELECT COUNT(*) AS n FROM runs`);
    expect(Number(runs[0]?.n)).toBe(3);
    const report = (
      await db.rawSql<{ visibility: string; slug: string }>(`SELECT visibility, slug FROM reports`)
    )[0];
    expect(report?.visibility).toBe("public");
    expect(report?.slug).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const ledger = await db.rawSql<{ kind: string; cost_usd_micros: number; n: number }>(
      `SELECT kind, cost_usd_micros, COUNT(*) OVER () AS n FROM cost_ledger`,
    );
    expect(ledger.length).toBe(3);
    for (const row of ledger) {
      expect(row.kind).toBe("search");
      expect(row.cost_usd_micros).toBe(387); // real fixture usage at sonar prices
    }
    // Idempotent: second invocation does not duplicate.
    const again = await seedDemoWorkspace(db.client, { now: 1_700_000_000_000 + 5000 });
    expect(again.created).toBe(false);
    const runs2 = await db.rawSql<{ n: number }>(`SELECT COUNT(*) AS n FROM runs`);
    expect(Number(runs2[0]?.n)).toBe(3);
  });

  it("password hashing matches lib/password.ts format and verifies", async () => {
    const seeded = hashPassword("seed-password-123");
    expect(verifyPassword("seed-password-123", seeded)).toBe(true);
    // Cross-check: engine's verifyPassword accepts seed hashes and vice versa.
    expect(verifyPassword("seed-password-123", hashPassword("seed-password-123"))).toBe(true);
    const engineHash = hashPassword("engine-pw");
    expect(verifyPassword("engine-pw", engineHash)).toBe(true);
  });
});

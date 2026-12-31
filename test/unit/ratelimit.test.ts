import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../helpers/testdb";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

beforeEach(async () => {
  await db.rawSql(`DELETE FROM rate_limits`);
});

describe("DB-backed rate limiter (S6, #35)", () => {
  it("increments within the window and allows under the limit", async () => {
    const { rateLimitConsume } = await import("@/lib/ratelimit");
    const now = 1_700_000_000_000;
    for (let i = 1; i <= 3; i++) {
      const res = await rateLimitConsume("pub:abc:/r/x", 5, 60_000, now);
      expect(res.allowed).toBe(true);
      expect(res.count).toBe(i);
    }
  });

  it("rejects past the limit with a Retry-After hint", async () => {
    const { rateLimitConsume } = await import("@/lib/ratelimit");
    const now = 1_700_000_000_000;
    for (let i = 0; i < 30; i++) await rateLimitConsume("pub:abc:/r/x", 30, 60_000, now);
    const over = await rateLimitConsume("pub:abc:/r/x", 30, 60_000, now);
    expect(over.allowed).toBe(false);
    expect(over.count).toBe(31);
    expect(over.retryAfterSec).toBeGreaterThanOrEqual(1);
  });

  it("rolls over the window: count resets after the fixed window passes", async () => {
    const { rateLimitConsume } = await import("@/lib/ratelimit");
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 30; i++) await rateLimitConsume("pub:abc:/r/x", 30, 60_000, t0);
    expect((await rateLimitConsume("pub:abc:/r/x", 30, 60_000, t0)).allowed).toBe(false);
    const nextWindow = t0 + 61_000; // past window boundary
    const res = await rateLimitConsume("pub:abc:/r/x", 30, 60_000, nextWindow);
    expect(res.allowed).toBe(true);
    expect(res.count).toBe(1);
  });

  it("keys are isolated: different keys have independent windows", async () => {
    const { rateLimitConsume } = await import("@/lib/ratelimit");
    const now = 1_700_000_000_000;
    for (let i = 0; i < 30; i++) await rateLimitConsume("pub:one:/r/x", 30, 60_000, now);
    const other = await rateLimitConsume("pub:two:/r/x", 30, 60_000, now);
    expect(other.allowed).toBe(true);
    expect(other.count).toBe(1);
  });

  it("single UPSERT keeps exactly one row per key", async () => {
    const { rateLimitConsume } = await import("@/lib/ratelimit");
    const now = 1_700_000_000_000;
    await rateLimitConsume("k", 10, 60_000, now);
    await rateLimitConsume("k", 10, 60_000, now);
    await rateLimitConsume("k", 10, 60_000, now + 1000);
    const rows = await db.rawSql(`SELECT key, count FROM rate_limits WHERE key = 'k'`);
    expect(rows).toHaveLength(1);
    expect((rows[0] as { count: number }).count).toBe(3);
  });
});

describe("response cache TTL (#33)", () => {
  it("stores and returns a response within TTL; expires on read past TTL", async () => {
    const { putCachedResponse, getCachedResponse, pruneExpiredCache } = await import("@/engine/cache");
    const key = cacheKeyFor();
    const now = 1_700_000_000_000;
    await putCachedResponse(key, "perplexity/sonar", '{"ok":true}', now);
    expect(await getCachedResponse(key, now + 1000)).toBe('{"ok":true}');
    expect(await getCachedResponse(key, now + 24 * 3600 * 1000 + 1)).toBeNull(); // expired on read
    const row = await db.rawSql(`SELECT key FROM cache WHERE key = '${key}'`);
    expect(row).toHaveLength(0); // stale row dropped on read
    await putCachedResponse(key, "m", "x", now);
    expect(await pruneExpiredCache(now + 25 * 3600 * 1000)).toBe(1); // daily prune
  });

  it("cacheStats counts live vs total", async () => {
    const { putCachedResponse, cacheStats } = await import("@/engine/cache");
    const now = 1_700_000_000_000;
    await putCachedResponse("k1", "m", "{}", now);
    await putCachedResponse("k2", "m", "{}", now - 48 * 3600 * 1000); // expired
    const stats = await cacheStats(now);
    expect(stats.entries).toBe(2);
    expect(stats.live).toBe(1);
  });
});

function cacheKeyFor(): string {
  return "k-" + Math.random().toString(36).slice(2, 12);
}

import "server-only";
import { eq, lt, sql } from "drizzle-orm";
import { ensureDb, getDb } from "@/db";
import { cache } from "@/db/schema";

/**
 * 24h LLM response cache (docs/run-engine.md #4.3, docs/security.md S8).
 * Key = sha256(model|query|params) — no tenant identifiers. Expires on read
 * past TTL; pruned daily by /api/cron/tick.
 */
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export async function getCachedResponse(key: string, now = Date.now()): Promise<string | null> {
  await ensureDb();
  const db = getDb();
  const rows = await db.select().from(cache).where(eq(cache.key, key)).limit(1);
  const row = rows[0];
  if (!row) return null;
  if (row.expiresAt <= now) {
    // Expire on read: drop the stale row so the next caller misses cleanly.
    await db.delete(cache).where(eq(cache.key, key));
    return null;
  }
  return row.response;
}

export async function putCachedResponse(
  key: string,
  model: string,
  response: string,
  now = Date.now(),
  ttlMs = CACHE_TTL_MS,
): Promise<void> {
  await ensureDb();
  const db = getDb();
  await db
    .insert(cache)
    .values({ key, model, response, createdAt: now, expiresAt: now + ttlMs })
    .onConflictDoUpdate({ target: cache.key, set: { response, model, createdAt: now, expiresAt: now + ttlMs } });
}

/** Daily prune — returns rows deleted. */
export async function pruneExpiredCache(now = Date.now()): Promise<number> {
  await ensureDb();
  const db = getDb();
  const deleted = await db.delete(cache).where(lt(cache.expiresAt, now)).returning({ key: cache.key });
  return deleted.length;
}

export async function cacheStats(now = Date.now()): Promise<{ entries: number; live: number }> {
  await ensureDb();
  const db = getDb();
  const rows = await db
    .select({
      entries: sql<number>`COUNT(*)`,
      live: sql<number>`COUNT(*) FILTER (WHERE ${cache.expiresAt} > ${now})`,
    })
    .from(cache);
  const r = rows[0];
  return { entries: Number(r?.entries ?? 0), live: Number(r?.live ?? 0) };
}

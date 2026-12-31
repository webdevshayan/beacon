import "server-only";
import { ensureDb, getClient } from "@/db";

/**
 * DB-backed fixed-window rate limiter (docs/security.md S6, #35). Serverless
 * instances are ephemeral — in-memory limits reset on cold start, this table
 * survives. One atomic UPSERT statement = increment + rollover.
 */
export interface RateLimitResult {
  allowed: boolean;
  count: number;
  retryAfterSec: number;
}

export async function rateLimitConsume(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  await ensureDb();
  const client = getClient();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const res = await client.execute({
    sql: `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
          ON CONFLICT(key) DO UPDATE SET
            window_start = excluded.window_start,
            count = CASE WHEN rate_limits.window_start = excluded.window_start
                         THEN rate_limits.count + 1 ELSE 1 END
          RETURNING count`,
    args: [key, windowStart],
  });
  const count = Number(res.rows[0]?.count ?? 1);
  const windowEnd = windowStart + windowMs;
  return {
    allowed: count <= limit,
    count,
    retryAfterSec: Math.max(1, Math.ceil((windowEnd - now) / 1000)),
  };
}

/** IP hashing for public-route keys (S6: never store raw IPs). */
export function publicRateLimitKey(ipHash: string, path: string): string {
  return `pub:${ipHash}:${path}`;
}

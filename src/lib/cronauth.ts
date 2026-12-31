import { timingSafeEqual } from "node:crypto";

/**
 * Constant-time bearer-token comparison for /api/queue/run and /api/cron/tick
 * (docs/run-engine.md #6, #20, S7). Fails closed when CRON_SECRET unset:
 * sessions can never trigger the engine.
 */
export function verifyCronSecret(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) {
    // Still do a compare to keep timing flat, then reject.
    timingSafeEqual(a, Buffer.alloc(a.length, b.subarray(0, Math.min(b.length, a.length))));
    return false;
  }
  return timingSafeEqual(a, b);
}

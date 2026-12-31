import { createHash } from "node:crypto";

/**
 * 24h response cache key (docs/run-engine.md #4.3, docs/security.md S8):
 * sha256(model|query|params). Never contains workspace_id or tenant payload;
 * the same public-web query legitimately shares a cached answer.
 */
export function cacheKey(model: string, query: string, params: Record<string, unknown>): string {
  const canonicalParams = JSON.stringify(params, Object.keys(params).sort());
  return createHash("sha256").update(`${model}|${query}|${canonicalParams}`).digest("hex");
}

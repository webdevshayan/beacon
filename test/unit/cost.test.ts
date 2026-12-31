import { describe, it, expect } from "vitest";
import { computeCostMicros, estimateRunCostMicros, budgetExceeded, MODEL_CONFIG, MICROS_PER_USD } from "@/engine/config";
import { cacheKey } from "@/lib/cachekey";

describe("cost math (docs/data-model.md: integer micros only)", () => {
  it("search pricing: 6 in / 381 out tokens (the real fixture usage)", () => {
    // sonar $1/1M in, $1/1M out -> (6 + 381) / 1M USD = 387 micros
    expect(computeCostMicros("search", 6, 381)).toBe(387);
  });

  it("strong pricing is applied when routed", () => {
    const micros = computeCostMicros("strong", 1000, 1000);
    const expected = Math.round((1000 / 1e6) * MODEL_CONFIG.strong.pricePerMTokIn * MICROS_PER_USD + (1000 / 1e6) * MODEL_CONFIG.strong.pricePerMTokOut * MICROS_PER_USD);
    expect(micros).toBe(expected);
    expect(computeCostMicros("strong", 1000, 1000)).toBeGreaterThan(computeCostMicros("search", 1000, 1000));
  });

  it("zero tokens cost zero micros", () => {
    expect(computeCostMicros("search", 0, 0)).toBe(0);
  });

  it("returns integers always (no fractional micros)", () => {
    const pairs: [number, number][] = [[1, 1], [7, 433], [123456, 99999]];
    for (const [tin, tout] of pairs) {
      expect(Number.isInteger(computeCostMicros("search", tin, tout))).toBe(true);
    }
  });

  it("run estimate scales with call count and strong opt-in", () => {
    const est1 = estimateRunCostMicros(1, false);
    const est10 = estimateRunCostMicros(10, false);
    const estStrong = estimateRunCostMicros(1, true);
    expect(est10).toBe(10 * est1);
    expect(estStrong).toBeGreaterThan(est1);
  });

  it("default budget: a large run is rejected, a small run passes", () => {
    expect(budgetExceeded(estimateRunCostMicros(500, false))).toBe(true);
    expect(budgetExceeded(estimateRunCostMicros(5, false))).toBe(false);
  });

  it("models resolve from env defaults with prices", () => {
    expect(MODEL_CONFIG.search.model).toBe("perplexity/sonar");
    expect(MODEL_CONFIG.cheap.model).toBe("meta-llama/llama-3.3-70b-instruct");
    expect(MODEL_CONFIG.strong.model).toBe("perplexity/sonar-pro");
  });
});

describe("cache key (S8: no tenant data)", () => {
  it("is sha256 hex of model|query|params", () => {
    const key = cacheKey("perplexity/sonar", "best coffee in portland", { temperature: 0 });
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const sameAgain = cacheKey("perplexity/sonar", "best coffee in portland", { temperature: 0 });
    expect(sameAgain).toBe(key);
  });

  it("different model/query/params give different keys", () => {
    const a = cacheKey("m1", "q", {});
    const b = cacheKey("m2", "q", {});
    const c = cacheKey("m1", "q2", {});
    const d = cacheKey("m1", "q", { temperature: 1 });
    expect(new Set([a, b, c, d]).size).toBe(4);
  });

  it("param ordering does not affect the key (canonical serialization)", () => {
    expect(cacheKey("m", "q", { a: 1, b: 2 })).toBe(cacheKey("m", "q", { b: 2, a: 1 }));
  });
});

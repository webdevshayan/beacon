import "server-only";
import { LLM_SEARCH_MODEL, LLM_CHEAP_MODEL, LLM_STRONG_MODEL, RUN_BUDGET_USD as RUN_BUDGET_USD_ENV } from "@/lib/env";

/**
 * Model routing + price map (docs/run-engine.md #3) — the single source.
 * Prices are USD per 1M tokens; money math converts to INTEGER micros
 * immediately (1 USD = 1,000,000 micros, docs/data-model.md #1).
 *
 * Unknown model => boot failure (fail fast, not at first call).
 */
export type ModelKind = "search" | "cheap" | "strong";

export interface ModelConfig {
  model: string;
  pricePerMTokIn: number;
  pricePerMTokOut: number;
}

const PRICE_MAP: Record<string, { in: number; out: number }> = {
  "perplexity/sonar": { in: 1.0, out: 1.0 },
  "perplexity/sonar-pro": { in: 3.0, out: 15.0 },
  "meta-llama/llama-3.3-70b-instruct": { in: 0.3, out: 0.3 },
};

function resolve(kind: ModelKind, model: string): ModelConfig {
  const price = PRICE_MAP[model];
  if (!price) {
    // Fail at boot: an unpriced model would silently cost $0 in the ledger.
    throw new Error(`LLM model "${model}" (${kind}) has no entry in the price map`);
  }
  return { model, pricePerMTokIn: price.in, pricePerMTokOut: price.out };
}

const searchModel = resolve("search", LLM_SEARCH_MODEL);
const cheapModel = resolve("cheap", LLM_CHEAP_MODEL);
const strongModel = resolve("strong", LLM_STRONG_MODEL);

export const MODEL_CONFIG: Record<ModelKind, ModelConfig> = {
  search: searchModel,
  cheap: cheapModel,
  strong: strongModel,
};

export const RUN_BUDGET_USD = RUN_BUDGET_USD_ENV;

export const USD_PER_MICRO = 1 / 1_000_000;
export const MICROS_PER_USD = 1_000_000;

/** Integer micros — no floating-point money beyond this conversion boundary. */
export function computeCostMicros(kind: ModelKind, tokensIn: number, tokensOut: number): number {
  const cfg = MODEL_CONFIG[kind];
  const usd = (tokensIn / 1_000_000) * cfg.pricePerMTokIn + (tokensOut / 1_000_000) * cfg.pricePerMTokOut;
  return Math.round(usd * MICROS_PER_USD);
}

/**
 * Pre-dispatch estimate (#32): queries x (1 + competitors) x worst-case price.
 * Worst case = STRONG price when the workspace opted in, else SEARCH price.
 */
export function estimateRunCostMicros(numCalls: number, strongEnabled: boolean): number {
  const worst = strongEnabled ? MODEL_CONFIG.strong : MODEL_CONFIG.search;
  // Conservative: assume the search answer is long (2k completion tokens) and
  // prompt is small; queries cost roughly completion-dominated.
  const tokensIn = 40;
  const tokensOut = 2000;
  const usd = (tokensIn / 1_000_000) * worst.pricePerMTokIn + (tokensOut / 1_000_000) * worst.pricePerMTokOut;
  return Math.round(usd * MICROS_PER_USD * Math.max(numCalls, 0));
}

export function budgetExceeded(estimateMicros: number): boolean {
  return estimateMicros > Math.round(RUN_BUDGET_USD * MICROS_PER_USD);
}

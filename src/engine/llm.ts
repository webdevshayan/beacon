import "server-only";
import { getOpenRouterKey, LLM_BASE_URL } from "@/lib/env";
import { MODEL_CONFIG, type ModelKind } from "./config";

/**
 * Stage 4 — OpenRouter OpenAI-compatible client (docs/run-engine.md #1.2).
 * POST /chat/completions, temperature 0, verbatim JSON kept for reproducibility.
 * Timeouts 30s; ONE automatic retry on 429/5xx honoring Retry-After; other
 * failures raise to run-level retry. Tests inject fetchImpl (offline e2e).
 */
export const LLM_TIMEOUT_MS = 30_000;
const MAX_COMPLETION_TOKENS = 3000;

export class LlmKeyMissingError extends Error {
  constructor() {
    super("OPENROUTER_API_KEY is not configured");
    this.name = "LlmKeyMissingError";
  }
}

export class LlmTransientError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "LlmTransientError";
  }
}

export class LlmFatalError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "LlmFatalError";
  }
}

export interface LlmCallOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxTokens?: number;
}

export interface LlmCallResult {
  rawResponse: string;
  promptTokens: number;
  completionTokens: number;
  model: string;
  latencyMs: number;
}

export interface ChatMessage {
  role: "user" | "system" | "assistant";
  content: string;
}

export async function callLlm(
  kind: ModelKind,
  queryText: string,
  options: LlmCallOptions = {},
): Promise<LlmCallResult> {
  const apiKey = getOpenRouterKey();
  if (!apiKey) {
    throw new LlmKeyMissingError();
  }
  const cfg = MODEL_CONFIG[kind];
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const maxTokens = options.maxTokens ?? MAX_COMPLETION_TOKENS;

  const startedAt = now();
  const response = await postWithRetry(kind, queryText, cfg.model, maxTokens, fetchImpl, now, apiKey);
  const latencyMs = now() - startedAt;

  const bodyText = await response.text();
  let json: unknown;
  try {
    json = JSON.parse(bodyText);
  } catch {
    throw new LlmFatalError(`malformed JSON from LLM (${bodyText.slice(0, 120)})`, response.status);
  }
  const usage = (json as { usage?: { prompt_tokens?: number; completion_tokens?: number } }).usage ?? {};
  return {
    rawResponse: bodyText,
    promptTokens: Number(usage.prompt_tokens ?? 0),
    completionTokens: Number(usage.completion_tokens ?? 0),
    model: cfg.model,
    latencyMs,
  };
}

async function postWithRetry(
  kind: ModelKind,
  queryText: string,
  model: string,
  maxTokens: number,
  fetchImpl: typeof fetch,
  now: () => number,
  apiKey: string,
): Promise<Response> {
  const body = JSON.stringify({
    model,
    messages: [{ role: "user", content: queryText }] satisfies ChatMessage[],
    temperature: 0,
    max_tokens: maxTokens,
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchImpl(`${LLM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      // network error / timeout: transient -> retry once, else raise
      if (attempt === 0) continue;
      throw new LlmTransientError(err instanceof Error ? err.message : "network error");
    }
    clearTimeout(timer);

    if (response.ok) return response;
    if (response.status === 429 || response.status >= 500) {
      if (attempt === 0) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "1");
        const waitMs = Number.isFinite(retryAfter) ? Math.min(retryAfter, 5) * 1000 : 1000;
        await sleep(waitMs, now);
        continue;
      }
      throw new LlmTransientError(`upstream ${response.status} after retry`, response.status);
    }
    // 401/403/402/4xx: non-transient
    let detail = "";
    try {
      const errJson = (await response.clone().json()) as { error?: { message?: string } };
      detail = errJson.error?.message ?? "";
    } catch {
      detail = "";
    }
    throw new LlmFatalError(`LLM ${response.status}${detail ? `: ${detail}` : ""}`.slice(0, 500), response.status);
  }
  throw new LlmTransientError("unreachable retry state");
}

function sleep(ms: number, _now: () => number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(ms, 0)));
}

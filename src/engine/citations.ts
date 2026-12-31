import { normalizeHost, hostMatches } from "@/lib/host";

/**
 * Stage 5 — citation extraction (docs/run-engine.md #1.3). Citations come
 * from `message.annotations[]` (verified live against perplexity/sonar: each
 * item carries url_citation.url). Hostname + parent-domain matching against
 * the workspace's watched-host set.
 */

export interface CitationRow {
  domain: string;
  domainPresent: 0 | 1;
  citationsCount: number;
  position: number | null;
}

/** Pull every annotation URL out of an OpenRouter/perplexity response body. */
export function extractAnnotationUrls(responseJson: unknown): string[] {
  if (typeof responseJson !== "object" || responseJson === null) return [];
  const choices = (responseJson as { choices?: unknown }).choices;
  if (!Array.isArray(choices)) return [];
  const message = (choices[0] as { message?: { annotations?: unknown } } | undefined)?.message;
  const annotations = message?.annotations;
  if (!Array.isArray(annotations)) return [];
  const urls: string[] = [];
  for (const a of annotations) {
    const url = (a as { url_citation?: { url?: unknown } })?.url_citation?.url;
    if (typeof url === "string" && url.length > 0) {
      urls.push(url);
    }
  }
  return urls;
}

/**
 * Compute per-watched-domain citation rows from ONE raw response.
 * - domain_present = any annotation matched
 * - citations_count = number of matched annotations (duplicates counted)
 * - position = 1-based rank of the first matching annotation (NULL when absent)
 * Non-cited domains still get a row — SOV denominators depend on it.
 */
export function extractCitations(rawResponseJson: unknown, watchedHosts: readonly string[]): CitationRow[] {
  const urls = extractAnnotationUrls(rawResponseJson);
  const hosts = urls.map((u) => {
    try {
      return normalizeHost(new URL(u).hostname);
    } catch {
      return normalizeHost(u);
    }
  });
  return watchedHosts.map((watched) => {
    let count = 0;
    let position: number | null = null;
    hosts.forEach((h, index) => {
      if (hostMatches(h, watched)) {
        count += 1;
        if (position === null) position = index + 1;
      }
    });
    return {
      domain: watched,
      domainPresent: (count > 0 ? 1 : 0) as 0 | 1,
      citationsCount: count,
      position,
    };
  });
}

/**
 * Watched-host set for a workspace: primary domain first, then competitors,
 * normalized + deduped (a host can't be both own and competitor).
 */
export function buildWatchedHosts(primary: string | null, competitorHosts: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [primary, ...competitorHosts]) {
    if (!raw) continue;
    const host = normalizeHost(raw);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    out.push(host);
  }
  return out;
}

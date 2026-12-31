/**
 * Host normalization + parent-domain matching per docs/data-model.md #1
 * (hosts stored bare: lowercase, no scheme, no www., no trailing dot)
 * and docs/run-engine.md #1.3 (sub.acme.com matches acme.com).
 */
export function normalizeHost(input: string): string {
  let host = input.trim().toLowerCase();
  // Strip scheme and any path if a URL was pasted.
  const schemeMatch = host.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/);
  if (schemeMatch) {
    host = schemeMatch[1]!;
  }
  host = host.split("/")[0] ?? host;
  host = host.split("@").pop() ?? host; // strip user:pass@
  host = host.split(":")[0] ?? host; // strip port
  while (host.endsWith(".")) {
    host = host.slice(0, -1);
  }
  if (host.startsWith("www.")) {
    host = host.slice(4);
  }
  return host;
}

/**
 * True when `candidate` is the watched host itself or a subdomain of it
 * (parent-domain semantics: sub.acme.com matches acme.com). Never matches
 * across a dot boundary (notacme.com does not match acme.com).
 */
export function hostMatches(candidate: string, watched: string): boolean {
  const c = normalizeHost(candidate);
  const w = normalizeHost(watched);
  if (c.length === 0 || w.length === 0) return false;
  return c === w || c.endsWith(`.${w}`);
}

/** Loose validation: something DNS-shaped. Zod layer enforces length limits. */
export function isPlausibleHost(host: string): boolean {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host);
}

/**
 * Shared secret for the edge-middleware -> node-runtime rate-limit hop
 * (review fix 2026-12-31): /api/internal/rate-limit must not be callable by
 * third parties, or anyone could burn an arbitrary (ip, path) bucket and DoS
 * a victim's public-report access. Both the edge middleware and the node
 * route derive the same token from AUTH_SECRET via WebCrypto (available in
 * edge and node runtimes); the route compares it timing-safely.
 */
const TOKEN_CONTEXT = "beacon-internal-rate-limit-v1";

export const INTERNAL_TOKEN_HEADER = "x-beacon-internal-token";

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Token the middleware sends; the route recomputes and compares. */
export async function internalRateLimitToken(authSecret: string | undefined): Promise<string> {
  return sha256Hex(`${authSecret ?? ""}:${TOKEN_CONTEXT}`);
}

/** Constant-time equality over hex strings (length-mismatch safe). */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

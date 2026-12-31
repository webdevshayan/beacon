import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth.config";
import { internalRateLimitToken, INTERNAL_TOKEN_HEADER } from "@/lib/internal-token";

/**
 * Edge middleware:
 * 1. Session gate (#7): /dashboard/* and /onboarding require a JWT session.
 *    Convenience only — server actions re-check auth themselves (S7).
 * 2. Public per-IP rate limit (S6, #29): /r/* consumes the DB-backed limiter
 *    via the node-runtime /api/internal/rate-limit endpoint, because the edge
 *    runtime cannot touch SQLite. 30 req/min -> 429 + Retry-After.
 *    The hop is authenticated with a shared-secret header derived from
 *    AUTH_SECRET (review fix 2026-12-31) — a third party must never be able
 *    to consume another IP's bucket. The limiter key is the PATH CLASS
 *    (`r`), not the exact slug: per-path buckets would give an IP 30 req/min
 *    PER DISTINCT SLUG and weaken enumeration throttling (S4).
 */
const { auth } = NextAuth(authConfig);

const PUBLIC_RATE_LIMIT = 30;
const PUBLIC_RATE_WINDOW_MS = 60_000;
/** Path class used as limiter key material: one bucket per IP for /r/*. */
const RATE_LIMIT_PATH_CLASS = "r";

function clientIp(headers: Headers): string {
  return (
    headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export default auth(async function middleware(req) {
  const { pathname } = req.nextUrl;

  // Session gate for the dashboard surface.
  if (pathname.startsWith("/dashboard") || pathname.startsWith("/onboarding")) {
    if (!req.auth) {
      const url = new URL("/signin", req.url);
      url.searchParams.set("next", pathname);
      return Response.redirect(url);
    }
    return undefined;
  }

  // Public report rate limiting.
  if (pathname.startsWith("/r/")) {
    try {
      const origin = req.nextUrl.origin;
      const res = await fetch(`${origin}/api/internal/rate-limit`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [INTERNAL_TOKEN_HEADER]: await internalRateLimitToken(process.env.AUTH_SECRET),
        },
        body: JSON.stringify({
          ip: clientIp(req.headers),
          path: RATE_LIMIT_PATH_CLASS,
          limit: PUBLIC_RATE_LIMIT,
          windowMs: PUBLIC_RATE_WINDOW_MS,
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as { allowed?: boolean; retryAfterSec?: number };
        if (body.allowed === false) {
          return new Response("Too Many Requests", {
            status: 429,
            headers: {
              "retry-after": String(body.retryAfterSec ?? 60),
              "content-type": "text/plain",
            },
          });
        }
      }
      // Limiter endpoint unavailable: fail open for rendering (fail-closed
      // paths exist at the auth layer; a limiter blip must not 500 the page).
    } catch {
      // network error: fail open, the DB limiter row was not consumed
    }
  }
  return undefined;
});

export const config = {
  matcher: ["/dashboard/:path*", "/onboarding", "/r/:path*"],
};

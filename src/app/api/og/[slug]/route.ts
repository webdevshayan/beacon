import { rateLimitConsume, publicRateLimitKey } from "@/lib/ratelimit";
import { clientIpFromHeaders } from "@/lib/ip";
import { loadPublicReportBySlug } from "@/lib/report-data";
import { genericOgImage, renderOgImage } from "@/lib/og/render";

/**
 * GET /api/og/{slug} — node-runtime fallback mirror of the edge
 * opengraph-image (docs/api.md #3). Public slug -> branded PNG (<=1s p95,
 * #40); unknown/private/foreign -> generic fallback, no tenant data (S10).
 * Rate-limited per IP: 30/min -> 429 + Retry-After.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, ctx: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await ctx.params;
  const ipHash = clientIpFromHeaders(request.headers);
  // One bucket per IP across ALL OG slugs (review fix 2026-12-31): a
  // per-slug key would let an IP draw 30 req/min PER DISTINCT SLUG and
  // undermine enumeration throttling (S4).
  const rl = await rateLimitConsume(publicRateLimitKey(ipHash, "api/og"), 30, 60_000);
  if (!rl.allowed) {
    return new Response("Too Many Requests", {
      status: 429,
      headers: { "retry-after": String(rl.retryAfterSec), "content-type": "text/plain" },
    });
  }
  const report = await loadPublicReportBySlug(slug);
  if (!report) return genericOgImage();
  return renderOgImage({
    title: report.title,
    subtitle: report.workspaceName,
    rows: report.rows.map((r) => ({ domain: r.domain, sov: r.sov, rank: r.rank })),
  });
}

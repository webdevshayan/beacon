import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimitConsume, publicRateLimitKey } from "@/lib/ratelimit";
import { sha256Hex } from "@/lib/ip";
import { AUTH_SECRET } from "@/lib/env";
import { internalRateLimitToken, timingSafeEqualHex, INTERNAL_TOKEN_HEADER } from "@/lib/internal-token";

/**
 * POST /api/internal/rate-limit — DB-backed limiter reached from the edge
 * middleware (S6: serverless instances are ephemeral, the table survives).
 * Body: { ip, path } — the ip is hashed here before touching key material.
 *
 * INTERNAL ONLY (review fix 2026-12-31): the endpoint is authenticated with
 * a shared-secret header derived from AUTH_SECRET. Without it, any caller
 * could burn an arbitrary (ip, path) bucket (denial of service against a
 * victim's public-report access) and read bucket counts back as an oracle.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({
  ip: z.string().min(1).max(80),
  path: z.string().min(1).max(120),
  limit: z.coerce.number().int().min(1).max(1000).default(30),
  windowMs: z.coerce.number().int().min(1000).max(3_600_000).default(60_000),
});

export async function POST(request: Request): Promise<NextResponse> {
  const provided = request.headers.get(INTERNAL_TOKEN_HEADER) ?? "";
  const expected = await internalRateLimitToken(AUTH_SECRET);
  if (!timingSafeEqualHex(provided, expected)) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  }
  const { ip, path, limit, windowMs } = parsed.data;
  const result = await rateLimitConsume(publicRateLimitKey(sha256Hex(ip), path), limit, windowMs);
  return NextResponse.json(
    { ok: true, allowed: result.allowed, retryAfterSec: result.retryAfterSec, count: result.count },
    { headers: { "cache-control": "no-store" } },
  );
}

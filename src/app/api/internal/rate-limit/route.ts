import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimitConsume, publicRateLimitKey } from "@/lib/ratelimit";
import { sha256Hex } from "@/lib/ip";

/**
 * POST /api/internal/rate-limit — DB-backed limiter reached from the edge
 * middleware (S6: serverless instances are ephemeral, the table survives).
 * Body: { ip, path } — the ip is hashed here before touching key material.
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

import { NextResponse } from "next/server";
import { CRON_SECRET } from "@/lib/env";
import { verifyCronSecret } from "@/lib/cronauth";
import { drainQueue } from "@/engine/queue";
import { pruneExpiredCache } from "@/engine/cache";

/**
 * POST /api/cron/tick — Vercel Cron daily (`vercel.json` 0 6 * * *), also
 * callable manually with the bearer. Sequence: prune expired cache rows ->
 * reap stale runs (inside drainQueue) -> drain (docs/api.md #3).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request): Promise<NextResponse> {
  const auth = request.headers.get("authorization") ?? "";
  const provided = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
  if (!verifyCronSecret(CRON_SECRET, provided)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  try {
    const prunedCache = await pruneExpiredCache();
    const stats = await drainQueue();
    return NextResponse.json({ ok: true, prunedCache, ...stats });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: "db_unavailable", detail: err instanceof Error ? err.message.slice(0, 200) : "unknown" },
      { status: 503 },
    );
  }
}

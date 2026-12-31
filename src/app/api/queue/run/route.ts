import { NextResponse } from "next/server";
import { CRON_SECRET } from "@/lib/env";
import { verifyCronSecret } from "@/lib/cronauth";
import { drainQueue } from "@/engine/queue";

/**
 * POST /api/queue/run — GitHub Actions heartbeat (every 10min), docs/api.md #3.
 * CRON_SECRET bearer, constant-time verified (#20): sessions can never trigger
 * the engine. Idempotent: nothing queued => { picked: 0, ... }.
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
    const stats = await drainQueue();
    return NextResponse.json({ ok: true, ...stats });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: "db_unavailable", detail: err instanceof Error ? err.message.slice(0, 200) : "unknown" },
      { status: 503 },
    );
  }
}

import { NextResponse } from "next/server";
import { ensureDb, DATABASE_URL_DEFAULTED } from "@/db";

/**
 * GET /api/health — liveness + DB ping (docs/api.md #3). No auth; used by
 * deploy checks. Never crashes: degraded mode reports file:/tmp fallback.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const client = await ensureDb();
    const t0 = Date.now();
    const res = await client.execute("SELECT 1 AS one");
    if (!res.rows.length) {
      throw new Error("empty ping result");
    }
    return NextResponse.json({
      ok: true,
      db: "up",
      degraded: DATABASE_URL_DEFAULTED,
      pingMs: Date.now() - t0,
      version: process.env.npm_package_version ?? "0.0.0",
      time: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        db: "down",
        degraded: DATABASE_URL_DEFAULTED,
        error: err instanceof Error ? err.message : "unknown",
      },
      { status: 503 },
    );
  }
}

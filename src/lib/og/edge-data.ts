import "server-only";
import { DATABASE_URL, DATABASE_AUTH_TOKEN } from "@/lib/env";
import type { OgPayload } from "./render";

/**
 * Edge-runtime OG lookup (docs/security.md S10, #26/#40): the edge bundle
 * NEVER imports the node DB layer. Production (libsql://) queries Turso via
 * the fetch-based web client; dev/CI (file:) renders the generic fallback —
 * unknown/private/foreign slugs render the generic fallback everywhere.
 */
export async function edgeOgLookup(slug: string): Promise<OgPayload | null> {
  if (!DATABASE_URL.startsWith("libsql://")) return null;
  try {
    const { createClient } = await import("@libsql/client/web");
    const client = createClient({
      url: DATABASE_URL,
      authToken: DATABASE_AUTH_TOKEN,
    });
    const reportRes = await client.execute({
      sql: `SELECT title, generated_at, run_id FROM reports WHERE slug = ? AND visibility = 'public' LIMIT 1`,
      args: [slug],
    });
    const report = reportRes.rows[0];
    if (!report) return null;
    const scoreRes = await client.execute({
      sql: `SELECT domain, sov, rank FROM scores WHERE run_id = ? ORDER BY rank ASC, domain ASC LIMIT 4`,
      args: [String(report.run_id)],
    });
    return {
      title: String(report.title),
      subtitle: `Generated ${new Date(Number(report.generated_at)).toISOString().slice(0, 10)}`,
      rows: scoreRes.rows.map((r) => ({
        domain: String(r.domain),
        sov: Number(r.sov),
        rank: Number(r.rank),
      })),
    };
  } catch {
    return null;
  }
}

import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/env";
import { ensureDb, getDb } from "@/db";
import { reports } from "@/db/schema";
import { eq, desc } from "drizzle-orm";

/**
 * sitemap.xml (review SEO fix 2026-12-31): the landing page plus PUBLIC
 * report pages only — dashboard/auth/API surfaces are never listed, and
 * private reports are filtered out at the query level (the same
 * visibility='public' predicate the public page enforces, so the sitemap can
 * never list a URL that 404s or leak private metadata). Dynamic so newly
 * published reports appear without a rebuild.
 */
export const dynamic = "force-dynamic";
export const revalidate = 3600;

const SITEMAP_REPORT_LIMIT = 100;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = [
    { url: `${APP_URL}/`, changeFrequency: "weekly", priority: 1 },
  ];
  try {
    await ensureDb();
    const rows = await getDb()
      .select({ slug: reports.slug, generatedAt: reports.generatedAt })
      .from(reports)
      .where(eq(reports.visibility, "public"))
      .orderBy(desc(reports.generatedAt))
      .limit(SITEMAP_REPORT_LIMIT);
    for (const row of rows) {
      entries.push({
        url: `${APP_URL}/r/${row.slug}`,
        lastModified: new Date(row.generatedAt),
        changeFrequency: "weekly",
        priority: 0.7,
      });
    }
  } catch {
    // DB unavailable: emit the landing page only, never a partial/leaky list.
  }
  return entries;
}

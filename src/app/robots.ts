import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/env";

/**
 * robots.txt (review SEO fix 2026-12-31): the public surface only.
 * Dashboard, auth and API surfaces are disallowed; public report pages stay
 * indexable (each one carries its own canonical + og meta).
 */
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/dashboard", "/onboarding", "/signin", "/api"],
      },
    ],
    sitemap: `${APP_URL}/sitemap.xml`,
  };
}

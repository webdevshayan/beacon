import { edgeOgLookup } from "@/lib/og/edge-data";
import { genericOgImage, renderOgImage } from "@/lib/og/render";

/**
 * Edge OG image for /r/{slug} (docs/api.md #1, #26, #40): resolves the report
 * by slug only; unknown/private/foreign -> generic fallback with zero tenant
 * data. Edge runtime via next/og (the @vercel/og engine) for the <=1s budget.
 */
export const runtime = "edge";
export const alt = "AI search share of voice report";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const payload = await edgeOgLookup(slug);
  return payload ? renderOgImage(payload) : genericOgImage();
}

import { ImageResponse } from "next/og";

/**
 * Shared OG render (docs/api.md #3): ONE visual for both the edge
 * opengraph-image route and the node /api/og fallback mirror. @vercel/og via
 * `next/og` (same engine bundled with Next). Generic fallback carries zero
 * tenant data (S10).
 */
export interface OgPayload {
  title: string;
  subtitle?: string;
  rows?: { domain: string; sov: number; rank: number }[];
}

export function renderOgImage(payload: OgPayload, width = 1200, height = 630): ImageResponse {
  const rows = payload.rows ?? [];
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "linear-gradient(135deg, #0b0f17 0%, #101828 60%, #0c2a3f 100%)",
          color: "#e5e7eb",
          padding: 56,
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 22, letterSpacing: 4, color: "#38bdf8", textTransform: "uppercase" }}>
            Beacon — AI search share of voice
          </div>
          <div style={{ fontSize: 52, fontWeight: 700, marginTop: 18, lineHeight: 1.15 }}>
            {payload.title.slice(0, 90)}
          </div>
          {payload.subtitle ? (
            <div style={{ fontSize: 26, color: "#94a3b8", marginTop: 12 }}>{payload.subtitle.slice(0, 110)}</div>
          ) : null}
        </div>
        <div style={{ display: "flex", flexDirection: "row", gap: 24 }}>
          {rows.slice(0, 4).map((r) => (
            <div
              key={r.domain}
              style={{
                display: "flex",
                flexDirection: "column",
                border: "1px solid #1e293b",
                borderRadius: 12,
                padding: "18px 24px",
                minWidth: 220,
              }}
            >
              <div style={{ fontSize: 22, color: "#38bdf8" }}>{`${Math.round(r.sov * 100)}%`}</div>
              <div style={{ fontSize: 18, color: "#94a3b8" }}>{`#${r.rank} ${r.domain.slice(0, 22)}`}</div>
            </div>
          ))}
        </div>
      </div>
    ),
    { width, height },
  );
}

export function genericOgImage(): ImageResponse {
  return renderOgImage({
    title: "Beacon — AI-search share of voice audits",
    subtitle: "Report unavailable or private.",
  });
}

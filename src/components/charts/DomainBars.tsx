"use client";

/**
 * Current-run SOV bar chart — client SVG leaf. Plain props from RSC.
 */
export function DomainBars({
  rows,
  width = 640,
  height = 200,
}: {
  rows: { domain: string; sov: number; rank: number }[];
  width?: number;
  height?: number;
}) {
  const pad = { top: 8, right: 12, bottom: 30, left: 12 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const barW = rows.length > 0 ? (innerW / rows.length) * 0.62 : 0;
  const gap = rows.length > 0 ? innerW / rows.length : 0;
  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Share of voice by domain">
      {rows.map((r, i) => {
        const h = Math.max(Math.min(Math.max(r.sov, 0), 1) * innerH, 2);
        const x = pad.left + i * gap + (gap - barW) / 2;
        return (
          <g key={r.domain}>
            <rect x={x} y={pad.top + innerH - h} width={barW} height={h} rx="4" fill="#38bdf8" opacity={0.9 - i * 0.08} />
            <text x={x + barW / 2} y={pad.top + innerH - h - 6} textAnchor="middle" fontSize="10" fill="#cbd5e1">
              {Math.round(r.sov * 100)}%
            </text>
            <text x={x + barW / 2} y={height - 14} textAnchor="middle" fontSize="9" fill="#64748b">
              #{r.rank}
            </text>
            <text x={x + barW / 2} y={height - 3} textAnchor="middle" fontSize="9" fill="#94a3b8">
              {r.domain.length > 18 ? `${r.domain.slice(0, 17)}…` : r.domain}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

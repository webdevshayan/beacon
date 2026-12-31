"use client";

/**
 * SOV trend chart — small client SVG leaf (docs/architecture.md #4):
 * receives plain serializable props from the RSC parent, no chart library,
 * no data fetching, no props drilling of ORM rows.
 */
export interface SovTrendSeries {
  domain: string;
  color: string;
  points: { x: number; sov: number }[];
}

const PALETTE = ["#38bdf8", "#f472b6", "#34d399", "#fbbf24", "#a78bfa", "#f87171"];

export function sovTrendColor(i: number): string {
  return PALETTE[i % PALETTE.length] ?? "#38bdf8";
}

export function SovTrend({
  series,
  labels,
  width = 640,
  height = 260,
}: {
  series: { domain: string; points: { x: number; sov: number }[] }[];
  labels: string[];
  width?: number;
  height?: number;
}) {
  const pad = { top: 16, right: 16, bottom: 28, left: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const xCount = Math.max(labels.length - 1, 1);
  const px = (x: number) => pad.left + (x / xCount) * innerW;
  const py = (sov: number) => pad.top + (1 - Math.min(Math.max(sov, 0), 1)) * innerH;

  return (
    <div>
      <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Share of voice trend">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={py(t)} y2={py(t)} stroke="#1e293b" strokeWidth="1" />
            <text x={pad.left - 6} y={py(t) + 4} textAnchor="end" fontSize="10" fill="#64748b">
              {Math.round(t * 100)}%
            </text>
          </g>
        ))}
        {series.map((s, i) => {
          const color = sovTrendColor(i);
          const path = s.points
            .slice()
            .sort((a, b) => a.x - b.x)
            .map((p) => `${px(p.x)},${py(p.sov)}`)
            .join(" ");
          return <polyline key={s.domain} points={path} fill="none" stroke={color} strokeWidth="2" />;
        })}
        {labels.map((label, i) => (
          <text key={`${label}-${i}`} x={px(i)} y={height - 8} textAnchor="middle" fontSize="10" fill="#64748b">
            {label}
          </text>
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-400">
        {series.map((s, i) => (
          <span key={s.domain} className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: sovTrendColor(i) }} />
            {s.domain}
          </span>
        ))}
      </div>
    </div>
  );
}

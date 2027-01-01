import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadPublicReportBySlug, type ReportData } from "@/lib/report-data";

/**
 * Public report (RSC, #25): slug lookup ONLY, public visibility required,
 * private/unknown -> 404 indistinguishable for everyone (S3). Per-IP rate
 * limiting happens in middleware (S6). Zero client JS — server-rendered SVG
 * for the trend — keeping LCP well inside the 2.5s budget (#30).
 */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const report = await loadPublicReportBySlug(slug);
  if (!report) return { title: "Not found", robots: { index: false, follow: false } };
  return {
    title: report.title,
    description: `AI-search share of voice report: ${report.workspaceName} — measured ${new Date(report.generatedAt).toISOString().slice(0, 10)} across ${report.queryCount} customer-style queries.`,
    alternates: { canonical: `/r/${slug}` },
    openGraph: {
      type: "article",
      title: report.title,
      description: `AI-search share of voice report: ${report.workspaceName}`,
      url: `/r/${slug}`,
      images: [{ url: `/r/${slug}/opengraph-image`, width: 1200, height: 630, alt: report.title }],
    },
    twitter: {
      card: "summary_large_image",
      title: report.title,
      description: `AI-search share of voice report: ${report.workspaceName}`,
      images: [`/r/${slug}/opengraph-image`],
    },
  };
}

function sovPercent(sov: number): string {
  return `${Math.round(sov * 100)}%`;
}

function TrendSvg({ data }: { data: ReportData }) {
  // Single-run snapshot: a horizontal bar strip rendered server-side.
  const width = 640;
  const height = 40 + data.rows.length * 34;
  const maxW = 380;
  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Share of voice by domain">
      {data.rows.map((row, i) => {
        const y = 24 + i * 34;
        const w = Math.max(Math.min(Math.max(row.sov, 0), 1) * maxW, 3);
        return (
          <g key={row.domain}>
            <text x={0} y={y + 12} fontSize="12" fill="#94a3b8">{row.domain}</text>
            <rect x={170} y={y} width={maxW} height={18} rx="4" fill="#1e293b" />
            <rect x={170} y={y} width={w} height={18} rx="4" fill="#38bdf8" />
            <text x={170 + maxW + 10} y={y + 12} fontSize="12" fill="#cbd5e1">{sovPercent(row.sov)}</text>
            <text x={170 + maxW + 58} y={y + 12} fontSize="11" fill="#64748b">{`#${row.rank}`}</text>
          </g>
        );
      })}
    </svg>
  );
}

export default async function PublicReportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const report = await loadPublicReportBySlug(slug);
  if (!report) notFound(); // private or nonexistent: identical 404 (S3)

  const leader = report.rows[0];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: report.title,
    datePublished: new Date(report.generatedAt).toISOString(),
    author: { "@type": "Organization", name: report.workspaceName },
    description: `AI-search share of voice report: ${report.workspaceName}`,
    url: `/r/${slug}`,
  };

  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c").replace(/>/g, "\\u003e") }} />
      <header className="mb-8">
        <p className="text-xs uppercase tracking-widest text-sky-400">AI search visibility report</p>
        <h1 className="mt-2 text-3xl font-bold">{report.title}</h1>
        <p className="mt-2 text-sm text-slate-400">
          {report.workspaceName} · generated {new Date(report.generatedAt).toISOString().slice(0, 10)} ·
          {" "}{report.queryCount} customer-style quer{report.queryCount === 1 ? "y" : "ies"} audited
        </p>
        {leader && leader.sov > 0 ? (
          <p className="mt-3 text-lg text-slate-300">
            <span className="text-sky-300 font-semibold">{leader.domain}</span> leads AI-search share of voice with{" "}
            <span className="text-sky-300 font-semibold">{sovPercent(leader.sov)}</span> ({leader.hits}/{leader.total} queries citing it).
          </p>
        ) : (
          <p className="mt-3 text-lg text-slate-400">
            No monitored domain was cited by AI search in this run — every result below is from {new Date(report.generatedAt).toISOString().slice(0, 10)}.
          </p>
        )}
      </header>

      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="mb-4 font-semibold text-slate-200">Share of voice</h2>
        <TrendSvg data={report} />
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="text-left text-slate-400">
              <th className="pb-2 pr-4">Rank</th>
              <th className="pb-2 pr-4">Domain</th>
              <th className="pb-2 pr-4">SOV</th>
              <th className="pb-2">Cited in</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {report.rows.map((row) => (
              <tr key={row.domain}>
                <td className="py-2 pr-4 text-slate-400">#{row.rank}</td>
                <td className="py-2 pr-4">{row.domain}</td>
                <td className="py-2 pr-4 font-semibold text-sky-300">{sovPercent(row.sov)}</td>
                <td className="py-2 text-slate-400">{row.hits}/{row.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {report.citations.length > 0 ? (
        <section className="mt-8 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <h2 className="mb-3 font-semibold text-slate-200">What AI search actually cites</h2>
          <ul className="space-y-2 text-sm">
            {report.citations.map((c) => (
              <li key={c.url} className="flex flex-wrap items-baseline gap-2">
                <a href={c.url} rel="nofollow noopener" className="text-sky-300 underline break-all">
                  {c.url}
                </a>
                {c.matchedDomains.length > 0 ? (
                  <span className="rounded-full border border-emerald-800 px-2 py-0.5 text-xs text-emerald-300">
                    cites {c.matchedDomains.join(", ")}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-4 text-sm text-slate-500">
        <span>Measured with perplexity/sonar citations · responses stored verbatim for reproducibility.</span>
        <Link href="/" className="underline hover:text-slate-300">Powered by Beacon</Link>
      </footer>
    </main>
  );
}

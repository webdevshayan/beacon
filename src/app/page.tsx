import Link from "next/link";

export default function LandingPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col items-center justify-center gap-8 px-6 py-20 text-center">
      <div className="rounded-full border border-slate-700 px-4 py-1 text-xs uppercase tracking-widest text-slate-400">
        AI search visibility, measured
      </div>
      <h1 className="text-4xl font-bold leading-tight sm:text-5xl">
        When customers ask AI for the <span className="text-sky-400">best in your city</span>,
        does it cite you?
      </h1>
      <p className="max-w-2xl text-lg text-slate-400">
        Beacon asks real AI search engines the questions your customers ask, measures how often
        it cites your domain vs your competitors (share of voice), and gives you a public
        report to prove the trend — with hard cost guardrails.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-4">
        <Link
          href="/signin"
          className="rounded-lg bg-sky-500 px-6 py-3 font-semibold text-white hover:bg-sky-400"
        >
          Start auditing
        </Link>
        <span className="text-sm text-slate-500">No credit card. $20/mo default cap, enforced in code.</span>
      </div>
      <div className="grid w-full gap-4 pt-8 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-left">
          <h2 className="font-semibold text-sky-300">Real citations</h2>
          <p className="mt-2 text-sm text-slate-400">
            Every answer is stored verbatim with its citations, so every score is reproducible.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-left">
          <h2 className="font-semibold text-sky-300">Shareable reports</h2>
          <p className="mt-2 text-sm text-slate-400">
            Public report pages, OG images, and PDF exports from the same data source.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-left">
          <h2 className="font-semibold text-sky-300">Bounded spend</h2>
          <p className="mt-2 text-sm text-slate-400">
            Per-run budget, monthly caps, and a 24h response cache — checked before any LLM call.
          </p>
        </div>
      </div>
    </main>
  );
}

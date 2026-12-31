import { notFound } from "next/navigation";
import { PageHeader, StatusBadge, Card, Badge } from "@/components/ui/primitives";
import { PdfButton } from "@/components/export/PdfButton";
import { HiddenIdForm } from "@/components/forms/ActionForm";
import { regenerateReport } from "@/actions/reports";
import { getRunOwned, listResultsForRun, listQueries } from "@/db/queries/tenants";
import { requireWorkspace } from "@/lib/session";
import { ensureDb, getDb } from "@/db";
import { reports } from "@/db/schema";
import { and, eq, desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function RunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ws = await requireWorkspace();
  const run = await getRunOwned(ws.id, id);
  if (!run) notFound(); // foreign or nonexistent: indistinguishable 404 (S2)

  const [resultsRows, queryRows] = await Promise.all([listResultsForRun(ws.id, id), listQueries(ws.id)]);
  const queryById = new Map(queryRows.map((q) => [q.id, q]));

  await ensureDb();
  const reportRows = await getDb()
    .select()
    .from(reports)
    .where(and(eq(reports.workspaceId, ws.id), eq(reports.runId, id)))
    .orderBy(desc(reports.generatedAt))
    .limit(3);
  const latestReport = reportRows[0] ?? null;

  return (
    <div>
      <PageHeader title="Run detail">
        <StatusBadge status={run.status} />
      </PageHeader>
      <Card className="mb-6">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-slate-400">Run key</dt><dd className="mt-1 font-mono text-xs break-all">{run.runKey}</dd></div>
          <div><dt className="text-slate-400">Trigger</dt><dd className="mt-1">{run.trigger}</dd></div>
          <div><dt className="text-slate-400">Attempts</dt><dd className="mt-1">{run.attempts}</dd></div>
          <div><dt className="text-slate-400">Heartbeat</dt><dd className="mt-1">{run.heartbeatAt ? new Date(run.heartbeatAt).toISOString() : "—"}</dd></div>
        </dl>
        {run.error ? <p className="mt-3 text-sm text-red-300">{run.error}</p> : null}
      </Card>

      {latestReport ? (
        <Card className="mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-slate-200">Report</h3>
              <p className="mt-1 text-xs text-slate-500">
                visibility: {latestReport.visibility} · pdf: {latestReport.pdfStatus} · slug {latestReport.slug.slice(0, 8)}…
              </p>
            </div>
            <div className="flex items-center gap-3">
              <HiddenIdForm action={regenerateReport} id={latestReport.runId} submitLabel="regenerate (new slug)" />
              {latestReport.visibility === "public" ? (
                <a href={`/r/${latestReport.slug}`} className="text-sm text-sky-300 underline">
                  View public page
                </a>
              ) : null}
              <PdfButton reportId={latestReport.id} />
            </div>
          </div>
        </Card>
      ) : null}

      {resultsRows.length === 0 ? (
        <Card><p className="text-sm text-slate-400">No results yet.</p></Card>
      ) : (
        <div className="space-y-4">
          {Array.from(new Set(resultsRows.map((r) => r.queryId))).map((queryId) => {
            const q = queryById.get(queryId);
            const rows = resultsRows.filter((r) => r.queryId === queryId);
            const first = rows[0];
            return (
              <Card key={queryId}>
                <h3 className="mb-2 font-semibold text-slate-200">
                  <span className="text-sky-300">{q?.template ?? queryId}</span>
                  {first ? <span className="ml-2 text-xs text-slate-500">{first.model}</span> : null}
                </h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-slate-400">
                      <th className="pb-2 pr-4">Domain</th>
                      <th className="pb-2 pr-4">Present</th>
                      <th className="pb-2 pr-4">Citations</th>
                      <th className="pb-2 pr-4">Position</th>
                      <th className="pb-2">Cost (µ$)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-4">{r.domain}</td>
                        <td className="py-2 pr-4">{r.domainPresent === 1 ? <Badge tone="green">yes</Badge> : <Badge tone="red">no</Badge>}</td>
                        <td className="py-2 pr-4">{r.citationsCount}</td>
                        <td className="py-2 pr-4">{r.position ?? "—"}</td>
                        <td className="py-2">{r.costUsdMicros}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">raw_response</summary>
                  {first ? (
                    <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-300 whitespace-pre-wrap break-all">
{first.rawResponse}
                    </pre>
                  ) : null}
                </details>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

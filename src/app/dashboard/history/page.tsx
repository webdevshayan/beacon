import { PageHeader, Card, EmptyState } from "@/components/ui/primitives";
import { SovTrend } from "@/components/charts/SovTrend";
import { listRunSnapshots } from "@/db/queries/history";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const ws = await requireWorkspace();
  const snapshots = await listRunSnapshots(ws.id);

  if (snapshots.length === 0) {
    return (
      <div>
        <PageHeader title="History" />
        <EmptyState title="No scored runs yet" hint="Run an audit to start your share-of-voice history." />
      </div>
    );
  }

  const domains = snapshots[snapshots.length - 1]!.rows.map((r) => r.domain);
  const series = domains.map((domain) => ({
    domain,
    points: snapshots
      .map((snap, i) => ({ x: i, sov: snap.rows.find((r) => r.domain === domain)?.sov ?? 0 }))
      .filter((p) => Number.isFinite(p.sov)),
  }));
  const labels = snapshots.map((snap) => new Date(snap.queuedAt).toISOString().slice(5, 10));

  return (
    <div>
      <PageHeader title="History" />
      <Card>
        <p className="mb-3 text-sm text-slate-400">
          Share of voice per run ({snapshots.length} run{snapshots.length === 1 ? "" : "s"}). Values are hits / queries scored.
        </p>
        <SovTrend series={series} labels={labels} />
      </Card>
      <details className="mt-4">
        <summary className="cursor-pointer text-sm text-slate-400">Run-by-run table</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-400">
                <th className="pb-2 pr-4">Run</th>
                {domains.map((d) => (
                  <th key={d} className="pb-2 pr-4">{d}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {snapshots.map((snap) => (
                <tr key={snap.runId}>
                  <td className="py-2 pr-4 text-slate-300">{new Date(snap.queuedAt).toISOString().slice(0, 10)}</td>
                  {domains.map((d) => {
                    const row = snap.rows.find((r) => r.domain === d);
                    return (
                      <td key={d} className="py-2 pr-4 text-slate-400">
                        {row ? `${Math.round(row.sov * 100)}% (${row.hits}/${row.total})` : "—"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

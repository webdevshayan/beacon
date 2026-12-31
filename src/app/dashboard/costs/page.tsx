import { PageHeader, Card, Badge, EmptyState } from "@/components/ui/primitives";
import { ledgerMonthToDate, ledgerForRun } from "@/engine/ledger";
import { cacheStats } from "@/engine/cache";
import { listRuns, listLedger } from "@/db/queries/tenants";
import { requireWorkspace } from "@/lib/session";
import { MICROS_PER_USD } from "@/engine/config";

export const dynamic = "force-dynamic";

function usd(micros: number): string {
  return `$${(micros / MICROS_PER_USD).toFixed(4)}`;
}

export default async function CostsPage() {
  const ws = await requireWorkspace();
  const [mtd, runRows, ledgerRows, cache] = await Promise.all([
    ledgerMonthToDate(ws.id),
    listRuns(ws.id, 10),
    listLedger(ws.id, 50),
    cacheStats(),
  ]);

  const capMicros = ws.monthlyCostCapCents * 10_000;
  const pct = capMicros > 0 ? Math.min(100, Math.round((mtd.totalMicros / capMicros) * 100)) : 100;

  const perRun = await Promise.all(
    runRows.slice(0, 8).map(async (r) => ({
      run: r,
      entries: await ledgerForRun(ws.id, r.id),
    })),
  );

  return (
    <div className="space-y-8">
      <PageHeader title="Costs" />

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-sm text-slate-400">Month-to-date spend</p>
          <p className="mt-1 text-2xl font-bold text-sky-300">{usd(mtd.totalMicros)}</p>
          <p className="mt-1 text-xs text-slate-500">of {(capMicros / MICROS_PER_USD).toFixed(2)} cap ({pct}%)</p>
          <div className="mt-2 h-2 rounded-full bg-slate-800">
            <div className="h-2 rounded-full bg-sky-500" style={{ width: `${pct}%` }} />
          </div>
        </Card>
        <Card>
          <p className="text-sm text-slate-400">Cache</p>
          <p className="mt-1 text-2xl font-bold">{cache.live}</p>
          <p className="mt-1 text-xs text-slate-500">live entries of {cache.entries} (24h TTL)</p>
        </Card>
        <Card>
          <p className="text-sm text-slate-400">Ledger entries (recent 50)</p>
          <p className="mt-1 text-2xl font-bold">{ledgerRows.length}</p>
          <p className="mt-1 text-xs text-slate-500">every call is logged, incl. failures and cache hits</p>
        </Card>
      </div>

      <Card>
        <h2 className="mb-3 font-semibold text-slate-200">By kind (month-to-date)</h2>
        {mtd.byKind.length === 0 ? (
          <EmptyState title="No spend recorded this month" />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-400">
                <th className="pb-2 pr-4">Kind</th>
                <th className="pb-2 pr-4">Calls</th>
                <th className="pb-2">Spend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {mtd.byKind.map((k) => (
                <tr key={k.kind}>
                  <td className="py-2 pr-4">
                    <Badge tone={k.kind === "cache_hit" ? "green" : k.kind === "search" ? "sky" : "slate"}>{k.kind}</Badge>
                  </td>
                  <td className="py-2 pr-4 text-slate-400">{k.calls}</td>
                  <td className="py-2">{usd(k.costUsdMicros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold text-slate-200">By model (month-to-date)</h2>
        {mtd.byModel.length === 0 ? (
          <EmptyState title="No model usage this month" />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-400">
                <th className="pb-2 pr-4">Model</th>
                <th className="pb-2 pr-4">Tokens in</th>
                <th className="pb-2 pr-4">Tokens out</th>
                <th className="pb-2">Spend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {mtd.byModel.map((m) => (
                <tr key={m.model}>
                  <td className="py-2 pr-4">{m.model}</td>
                  <td className="py-2 pr-4 text-slate-400">{m.tokensIn}</td>
                  <td className="py-2 pr-4 text-slate-400">{m.tokensOut}</td>
                  <td className="py-2">{usd(m.costUsdMicros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold text-slate-200">Spend per run (recent)</h2>
        {perRun.length === 0 ? (
          <EmptyState title="No runs yet" />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-400">
                <th className="pb-2 pr-4">Run</th>
                <th className="pb-2 pr-4">Calls</th>
                <th className="pb-2 pr-4">Spend</th>
                <th className="pb-2">Queued</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {perRun.map(({ run, entries }) => (
                <tr key={run.id}>
                  <td className="py-2 pr-4 font-mono text-xs">{run.runKey}</td>
                  <td className="py-2 pr-4 text-slate-400">{entries.length}</td>
                  <td className="py-2">{usd(entries.reduce((acc, e) => acc + e.costUsdMicros, 0))}</td>
                  <td className="py-2 text-slate-400">{new Date(run.queuedAt).toISOString().slice(0, 16).replace("T", " ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold text-slate-200">Per day (month-to-date)</h2>
        {mtd.byDay.length === 0 ? (
          <EmptyState title="No daily spend yet" />
        ) : (
          <ul className="space-y-1 text-sm text-slate-300">
            {mtd.byDay.map((d) => (
              <li key={d.day} className="flex justify-between">
                <span>{d.day}</span>
                <span>{usd(d.costUsdMicros)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

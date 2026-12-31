import Link from "next/link";
import { PageHeader, StatusBadge, EmptyState, Card } from "@/components/ui/primitives";
import { RunAuditButton } from "@/components/forms/RunAuditButton";
import { listRuns } from "@/db/queries/tenants";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function RunsPage() {
  const ws = await requireWorkspace();
  const rows = await listRuns(ws.id);

  return (
    <div>
      <PageHeader title="Runs">
        <RunAuditButton />
      </PageHeader>
      {rows.length === 0 ? (
        <EmptyState title="No runs yet" hint="Trigger your first audit with Run audit now." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-400">
                <th className="pb-2 pr-4">Status</th>
                <th className="pb-2 pr-4">Run key</th>
                <th className="pb-2 pr-4">Trigger</th>
                <th className="pb-2 pr-4">Attempts</th>
                <th className="pb-2 pr-4">Queued</th>
                <th className="pb-2">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="py-2 pr-4"><StatusBadge status={r.status} /></td>
                  <td className="py-2 pr-4">
                    <Link href={`/dashboard/runs/${r.id}`} className="text-sky-300 underline">
                      {r.runKey}
                    </Link>
                  </td>
                  <td className="py-2 pr-4 text-slate-400">{r.trigger}</td>
                  <td className="py-2 pr-4 text-slate-400">{r.attempts}</td>
                  <td className="py-2 pr-4 text-slate-400">{new Date(r.queuedAt).toISOString()}</td>
                  <td className="py-2 max-w-xs truncate text-red-300" title={r.error ?? ""}>{r.error ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

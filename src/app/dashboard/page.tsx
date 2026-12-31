import Link from "next/link";
import { PageHeader, Card, Badge, EmptyState } from "@/components/ui/primitives";
import { DomainBars } from "@/components/charts/DomainBars";
import { RunAuditButton } from "@/components/forms/RunAuditButton";
import { latestSnapshot } from "@/db/queries/history";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DashboardOverviewPage() {
  const ws = await requireWorkspace();
  const snapshot = await latestSnapshot(ws.id);

  return (
    <div>
      <PageHeader title="Overview">
        <RunAuditButton />
      </PageHeader>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <p className="text-sm text-slate-400">Workspace</p>
          <p className="mt-1 text-lg font-semibold">{ws.name}</p>
        </Card>
        <Card>
          <p className="text-sm text-slate-400">Monthly cost cap</p>
          <p className="mt-1 text-lg font-semibold">${(ws.monthlyCostCapCents / 100).toFixed(2)}</p>
        </Card>
        <Card>
          <p className="text-sm text-slate-400">Strong model</p>
          <p className="mt-1 text-lg font-semibold">
            {ws.strongModelEnabled ? <Badge tone="amber">enabled</Badge> : <Badge>off</Badge>}
          </p>
        </Card>
      </div>

      <div className="mt-6">
        {snapshot ? (
          <Card>
            <p className="mb-3 text-sm text-slate-400">
              Latest run ({new Date(snapshot.queuedAt).toISOString().slice(0, 10)}) — share of voice
            </p>
            <DomainBars rows={snapshot.rows.map((r) => ({ domain: r.domain, sov: r.sov, rank: r.rank }))} />
            <p className="mt-3 text-sm text-slate-500">
              Trend:{" "}
              <Link href="/dashboard/history" className="text-sky-300 underline">
                /dashboard/history
              </Link>
            </p>
          </Card>
        ) : (
          <EmptyState
            title="No scored runs yet"
            hint="Trigger your first audit with Run audit now — results land here automatically."
          />
        )}
      </div>
    </div>
  );
}

import { PageHeader, Card } from "@/components/ui/primitives";
import { RunAuditButton } from "@/components/forms/RunAuditButton";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DashboardOverviewPage() {
  const ws = await requireWorkspace();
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
          <p className="mt-1 text-lg font-semibold">{ws.strongModelEnabled ? "enabled" : "off"}</p>
        </Card>
      </div>
      <p className="mt-6 text-sm text-slate-500">
        Add domains and queries under <strong>Domains</strong>, then run your first audit.
      </p>
    </div>
  );
}

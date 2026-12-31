import { PageHeader, Card } from "@/components/ui/primitives";
import { SettingsForm } from "@/components/forms/SettingsForm";
import { requireWorkspace } from "@/lib/session";
import { latestReportRow } from "@/lib/report-data";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ws = await requireWorkspace();
  const latestReport = await latestReportRow(ws.id);
  return (
    <div>
      <PageHeader title="Settings" />
      <Card>
        <SettingsForm
          name={ws.name}
          monthlyCostCapCents={ws.monthlyCostCapCents}
          strongModelEnabled={ws.strongModelEnabled === 1}
          reportVisibility={latestReport?.visibility === "public" ? "public" : "private"}
        />
      </Card>
      <p className="mt-4 text-xs text-slate-500">
        Changes apply immediately. The monthly cap is enforced pre-dispatch: runs that do not fit are rejected
        before any LLM call (docs/run-engine.md #4).
      </p>
    </div>
  );
}

import { PageHeader } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

export default function RunsPage() {
  return (
    <div>
      <PageHeader title="Runs" />
      <p className="text-sm text-slate-500">Run list lands in v0.4.0.</p>
    </div>
  );
}

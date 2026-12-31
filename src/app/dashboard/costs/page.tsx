import { PageHeader } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

export default function CostsPage() {
  return (
    <div>
      <PageHeader title="Costs" />
      <p className="text-sm text-slate-500">Cost ledger dashboard lands in v0.8.0.</p>
    </div>
  );
}

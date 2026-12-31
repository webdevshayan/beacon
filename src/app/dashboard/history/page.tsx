import { PageHeader } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

export default function HistoryPage() {
  return (
    <div>
      <PageHeader title="History" />
      <p className="text-sm text-slate-500">SOV trend chart lands in v0.6.0.</p>
    </div>
  );
}

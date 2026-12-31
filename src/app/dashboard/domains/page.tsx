import { PageHeader } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

export default function DomainsPage() {
  return (
    <div>
      <PageHeader title="Domains" />
      <p className="text-sm text-slate-500">Domains, competitors, and query management lands in v0.3.0.</p>
    </div>
  );
}

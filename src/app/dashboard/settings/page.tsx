import { PageHeader } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  return (
    <div>
      <PageHeader title="Settings" />
      <p className="text-sm text-slate-500">Workspace settings land in v0.8.0.</p>
    </div>
  );
}

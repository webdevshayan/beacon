import { redirect } from "next/navigation";
import { OnboardingForm } from "@/components/forms/OnboardingForm";
import { getSessionContext } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/signin");
  if (ctx.workspace) redirect("/dashboard");

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-8 px-6 py-16">
      <div>
        <h1 className="text-2xl font-bold">Set up your workspace</h1>
        <p className="mt-1 text-sm text-slate-400">
          One transaction creates your workspace, primary domain, competitors, and query templates.
        </p>
      </div>
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <OnboardingForm />
      </div>
    </main>
  );
}

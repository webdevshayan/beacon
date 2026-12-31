"use client";

import { useActionState } from "react";
import { createWorkspace, type OnboardingFormState } from "@/actions/workspaces";
import { Button } from "@/components/ui/primitives";

const initial: OnboardingFormState = { ok: false };

interface QueryRow {
  template: string;
  category: string;
  city: string;
}

/**
 * Onboarding leaf (#6): collects workspace + domain + competitors + queries
 * and submits them as one JSON payload — the action creates everything in a
 * single transaction.
 */
export function OnboardingForm() {
  const [state, formAction, pending] = useActionState(createWorkspace, initial);

  function submit(formData: FormData) {
    const name = String(formData.get("name") ?? "").trim();
    const host = String(formData.get("host") ?? "").trim();
    const category = String(formData.get("category") ?? "").trim();
    const city = String(formData.get("city") ?? "").trim();
    const competitors: { host: string; label?: string }[] = [];
    for (let i = 1; i <= 5; i++) {
      const cHost = String(formData.get(`comp${i}`) ?? "").trim();
      if (cHost) competitors.push({ host: cHost });
    }
    const queries: QueryRow[] = [];
    for (let i = 1; i <= 3; i++) {
      const template = String(formData.get(`tmpl${i}`) ?? "").trim();
      if (template) queries.push({ template, category, city });
    }
    const payload = JSON.stringify({ name, host, competitors, queries });
    formData.set("payload", payload);
    formAction(formData);
  }

  return (
    <form action={submit} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm text-slate-300">
          Workspace name
          <input name="name" required maxLength={80} placeholder="Acme Austin"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
        </label>
        <label className="block text-sm text-slate-300">
          Your domain
          <input name="host" required maxLength={253} placeholder="acme.com"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
        </label>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-300">Competitors (up to 5, optional)</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <input key={i} name={`comp${i}`} maxLength={253} placeholder={`competitor${i}.com`}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
          ))}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-300">Queries</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm text-slate-300">
            Category
            <input name="category" maxLength={80} placeholder="vegan restaurants"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
          </label>
          <label className="block text-sm text-slate-300">
            City
            <input name="city" maxLength={80} placeholder="austin"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
          </label>
        </div>
        <div className="mt-3 space-y-3">
          <input name="tmpl1" defaultValue="best {category} in {city}" required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
          <input name="tmpl2" defaultValue="top rated {category} near {city}" placeholder="another template"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
          <input name="tmpl3" defaultValue="{category} {city} recommendations" placeholder="another template"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" />
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Templates must contain a {"{category}"} or {"{city}"} placeholder.
        </p>
      </div>

      {state.error ? <p className="text-sm text-red-400">{state.error}</p> : null}
      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Creating workspace…" : "Create workspace"}
      </Button>
    </form>
  );
}

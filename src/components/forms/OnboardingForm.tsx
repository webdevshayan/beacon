"use client";

import { useActionState } from "react";
import { createWorkspace, type OnboardingFormState } from "@/actions/workspaces";
import { Button } from "@/components/ui/primitives";

const initial: OnboardingFormState = { ok: false };

/**
 * Onboarding leaf (#6): plain form fields posted straight to the server
 * action — the action builds the one-transaction create server-side (raw
 * fields are the no-JS contract, so progressive enhancement works).
 */
export function OnboardingForm() {
  const [state, formAction, pending] = useActionState(createWorkspace, initial);

  return (
    <form action={formAction} className="space-y-6">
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
        <div className="grid gap-3 sm:grid-cols-2">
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

"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/primitives";
import type { FormActionState } from "@/actions/domains";

const initial: FormActionState = { ok: false };

/**
 * Generic wrapper around a (prev, FormData) server action used by dashboard
 * CRUD forms. RSC parents pass the action reference and plain fields.
 */
export function ActionForm({
  action,
  fields,
  submitLabel,
  inline = false,
}: {
  action: (prev: FormActionState, formData: FormData) => Promise<FormActionState>;
  fields: { name: string; placeholder?: string; defaultValue?: string; type?: string; label?: string }[];
  submitLabel: string;
  inline?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, initial);
  return (
    <form action={formAction} className={inline ? "flex items-start gap-2" : "space-y-3"}>
      {fields.map((f) => (
        <label key={f.name} className="block text-sm text-slate-300 flex-1">
          {f.label ? <span className="mb-1 block">{f.label}</span> : null}
          <input
            name={f.name}
            placeholder={f.placeholder}
            defaultValue={f.defaultValue}
            type={f.type ?? "text"}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          />
        </label>
      ))}
      <Button type="submit" disabled={pending}>
        {pending ? "Working…" : submitLabel}
      </Button>
      {state.error ? <p className="text-sm text-red-400 basis-full">{state.error}</p> : null}
    </form>
  );
}

/** One-row submit button form for delete/deactivate actions with hidden ids. */
export function HiddenIdForm({
  action,
  id,
  submitLabel,
}: {
  action: (prev: FormActionState, formData: FormData) => Promise<FormActionState>;
  id: string;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, initial);
  return (
    <form action={formAction} className="inline">
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={pending}
        className="text-xs text-red-400 underline hover:text-red-300 disabled:opacity-50"
      >
        {pending ? "…" : submitLabel}
      </button>
      {state.error ? <span className="ml-1 text-xs text-red-400">{state.error}</span> : null}
    </form>
  );
}

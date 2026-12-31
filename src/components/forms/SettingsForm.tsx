"use client";

import { useActionState } from "react";
import { updateSettings } from "@/actions/workspaces";
import { Button } from "@/components/ui/primitives";

const initial = { ok: false, error: undefined as string | undefined };

interface Props {
  name: string;
  monthlyCostCapCents: number;
  strongModelEnabled: boolean;
  reportVisibility: "public" | "private";
}

/**
 * Settings leaf (#34): name, monthly cap, strong-model opt-in (explicit
 * price-delta confirmation required), latest-report visibility.
 */
export function SettingsForm(props: Props) {
  const [state, formAction, pending] = useActionState(updateSettings, initial);
  return (
    <form action={formAction} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm text-slate-300">
          Workspace name
          <input name="name" defaultValue={props.name} maxLength={80}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
        </label>
        <label className="block text-sm text-slate-300">
          Monthly cost cap (cents)
          <input name="monthlyCostCapCents" type="number" min={0} max={100000} defaultValue={props.monthlyCostCapCents}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100" />
        </label>
      </div>

      <div className="rounded-lg border border-amber-900/60 bg-amber-950/30 p-4">
        <label className="flex items-start gap-2 text-sm text-slate-300">
          <input type="checkbox" name="strongModelEnabled" value="1" defaultChecked={props.strongModelEnabled}
            className="mt-1" />
          <span>
            Enable the strong model (perplexity/sonar-pro) for deeper multi-step search.
            <span className="mt-1 block text-xs text-amber-300">
              Price delta: $3/1M input, $15/1M output — roughly 3-9x the default sonar cost per query.
            </span>
          </span>
        </label>
        <label className="mt-3 flex items-start gap-2 text-sm text-slate-300">
          <input type="checkbox" name="strongPriceConfirmed" value="1" className="mt-1" />
          <span>I understand the price delta and opt in explicitly.</span>
        </label>
      </div>

      <label className="block text-sm text-slate-300">
        Latest report visibility
        <select name="reportVisibility" defaultValue={props.reportVisibility}
          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 sm:w-64">
          <option value="private">private (only you can view)</option>
          <option value="public">public (shareable /r/ link)</option>
        </select>
      </label>

      {state.error ? <p className="text-sm text-red-400">{state.error}</p> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save settings"}
      </Button>
    </form>
  );
}

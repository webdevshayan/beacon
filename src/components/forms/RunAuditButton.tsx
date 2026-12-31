"use client";

import { useActionState } from "react";
import { dispatchRun } from "@/actions/runs";
import type { FormActionState } from "@/actions/domains";
import { Button } from "@/components/ui/primitives";

const initial: FormActionState = { ok: false };

export function RunAuditButton() {
  const [state, formAction, pending] = useActionState(dispatchRun, initial);
  return (
    <form action={formAction} className="inline">
      <Button type="submit" disabled={pending}>
        {pending ? "Running audit…" : "Run audit now"}
      </Button>
      {state.error ? <p className="mt-1 text-sm text-red-400">{state.error}</p> : null}
    </form>
  );
}

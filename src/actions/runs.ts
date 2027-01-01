"use server";

import { revalidateTag } from "next/cache";
import { dispatchRunRateLimited, drainQueue } from "@/engine/queue";
import { requireWorkspace } from "@/lib/session";
import { listDomains, listCompetitors, listQueries } from "@/db/queries/tenants";
import { ok, fail, MESSAGES } from "@/lib/errors";
import type { FormActionState } from "@/actions/domains";

/**
 * runs.dispatch (#13, #32): rate-limited, budget-checked pre-dispatch; the
 * run row lands via INSERT OR IGNORE (idempotent), then we attempt an inline
 * drain so manual runs feel instant — the Actions heartbeat is the backstop.
 */
export async function dispatchRun(_prev: FormActionState, _formData: FormData): Promise<FormActionState> {
  let ws;
  try {
    ws = await requireWorkspace();
  } catch {
    return fail("unauthenticated");
  }

  const [domainRows, _competitorRows, queryRows] = await Promise.all([
    listDomains(ws.id),
    listCompetitors(ws.id),
    listQueries(ws.id),
  ]);
  const activeQueries = queryRows.filter((q) => q.active === 1);
  const primary = domainRows.find((d) => d.isPrimary === 1);
  if (!primary || activeQueries.length === 0) {
    return { ok: false, error: "Add a primary domain and at least one active query before running an audit." };
  }

  const result = await dispatchRunRateLimited(ws.id, "manual", activeQueries.length, ws.strongModelEnabled === 1, ws.monthlyCostCapCents);
  if ("error" in result) {
    if (result.error === "rate_limited") return fail("rateLimited");
    return { ok: false, error: MESSAGES.budgetRun };
  }
  if (!result.created) {
    revalidateTag(`runs:${ws.id}`, { expire: 0 });
    return ok(); // idempotent replay: no-op success (docs/api.md #4)
  }

  // Inline drain (best-effort): heartbeat retries if this fails mid-flight.
  try {
    await drainQueue();
  } catch {
    // leave queued; heartbeat will pick it up
  }
  revalidateTag(`runs:${ws.id}`, { expire: 0 });
  revalidateTag(`sov:${ws.id}`, { expire: 0 });
  return ok();
}

"use server";

import { revalidateTag } from "next/cache";
import { regenerateReportCore } from "@/engine/reports";
import { requireWorkspace } from "@/lib/session";
import { ok, fail, type ActionResult } from "@/lib/errors";
import { idInput } from "@/lib/validation";
import type { FormActionState } from "@/actions/domains";

/**
 * reports.regenerate (docs/api.md #2): mint a fresh report (new slug) for a
 * run the session workspace owns. Foreign ids affect 0 rows (S2, no oracle).
 */
export async function regenerateReport(_prev: FormActionState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const parsed = idInput.safeParse({ id: formData.get("id") });
  if (!parsed.success) return fail("invalidInput");
  const reportId = await regenerateReportCore(wsId, parsed.data.id);
  if (reportId) {
    revalidateTag(`runs:${wsId}`, { expire: 0 });
  }
  return ok();
}

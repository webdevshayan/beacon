"use server";

import { revalidateTag } from "next/cache";
import { addQueryCore, updateQueryCore, deactivateQueryCore } from "@/db/queries/tenants";
import { requireWorkspace } from "@/lib/session";
import { addQueryInput, updateQueryInput, idInput } from "@/lib/validation";
import { ok, fail, type ActionResult } from "@/lib/errors";
import type { FormActionState } from "@/actions/domains";

/**
 * queries.add / queries.update / queries.deactivate (#10): placeholder
 * validation via Zod; statements scoped by the session workspace.
 */
export async function addQuery(_prev: FormActionState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const parsed = addQueryInput.safeParse({
    template: formData.get("template"),
    category: formData.get("category") || undefined,
    city: formData.get("city") || undefined,
  });
  if (!parsed.success) return fail("queryPlaceholder");
  try {
    await addQueryCore(wsId, parsed.data);
  } catch (err) {
    if (err instanceof Error && err.name === "DuplicateQueryError") return fail("queryDuplicate");
    throw err;
  }
  revalidateTag(`runs:${wsId}`, { expire: 0 });
  return ok();
}

export async function updateQuery(_prev: FormActionState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const parsed = updateQueryInput.safeParse({
    id: formData.get("id"),
    template: formData.get("template") || undefined,
    category: formData.get("category") || undefined,
    city: formData.get("city") || undefined,
  });
  if (!parsed.success) return fail("invalidInput");
  const affected = await updateQueryCore(wsId, parsed.data.id, {
    ...(parsed.data.template !== undefined ? { template: parsed.data.template } : {}),
    ...(parsed.data.category !== undefined ? { category: parsed.data.category } : {}),
    ...(parsed.data.city !== undefined ? { city: parsed.data.city } : {}),
  });
  if (affected === 0 && formData.get("id")) {
    // foreign/nonexistent id: success-shape, no oracle (S1)
  }
  revalidateTag(`runs:${wsId}`, { expire: 0 });
  return ok();
}

export async function deactivateQuery(_prev: FormActionState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const parsed = idInput.safeParse({ id: formData.get("id") });
  if (!parsed.success) return fail("invalidInput");
  await deactivateQueryCore(wsId, parsed.data.id);
  revalidateTag(`runs:${wsId}`, { expire: 0 });
  return ok();
}

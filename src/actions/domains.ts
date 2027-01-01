"use server";

import { revalidateTag } from "next/cache";
import { addDomainCore, removeDomainCore, addCompetitorCore, removeCompetitorCore } from "@/db/queries/tenants";
import { requireWorkspace } from "@/lib/session";
import { addDomainInput, addCompetitorInput, idInput } from "@/lib/validation";
import { ok, fail, type ActionResult } from "@/lib/errors";

/**
 * domains.add / domains.removeCompetitor etc. (docs/api.md #2). Every action:
 * session -> workspace -> Zod -> ownership-scoped statement -> revalidate ->
 * { ok, error } envelope. Foreign ids affect 0 rows and return success-shape
 * (no oracle, docs/security.md S1).
 */
export type FormActionState = { ok: boolean; error?: string };

function revalidateWorkspace(wsId: string) {
  revalidateTag(`sov:${wsId}`, { expire: 0 });
  revalidateTag(`runs:${wsId}`, { expire: 0 });
  revalidateTag(`costs:${wsId}`, { expire: 0 });
}

export async function addDomain(_prev: FormActionState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const parsed = addDomainInput.safeParse({ host: formData.get("host") });
  if (!parsed.success) return fail("invalidInput");
  try {
    await addDomainCore(wsId, parsed.data.host);
  } catch (err) {
    if (err instanceof Error && err.name === "DuplicateHostError") return fail("domainDuplicate");
    throw err;
  }
  revalidateWorkspace(wsId);
  return ok();
}

export async function removeDomain(_prev: FormActionState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const parsed = idInput.safeParse({ id: formData.get("id") });
  if (!parsed.success) return fail("invalidInput");
  await removeDomainCore(wsId, parsed.data.id); // 0 rows = foreign/nonexistent: still ok
  revalidateWorkspace(wsId);
  return ok();
}

export async function addCompetitor(_prev: FormActionState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const parsed = addCompetitorInput.safeParse({
    host: formData.get("host"),
    label: formData.get("label") || undefined,
  });
  if (!parsed.success) return fail("invalidInput");
  try {
    await addCompetitorCore(wsId, parsed.data.host, parsed.data.label);
  } catch (err) {
    if (err instanceof Error && err.name === "DuplicateHostError") return fail("domainDuplicate");
    if (err instanceof Error && err.name === "SelfCompetitorError") return fail("domainIsSelf");
    throw err;
  }
  revalidateWorkspace(wsId);
  return ok();
}

export async function removeCompetitor(_prev: FormActionState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const parsed = idInput.safeParse({ id: formData.get("id") });
  if (!parsed.success) return fail("invalidInput");
  await removeCompetitorCore(wsId, parsed.data.id);
  revalidateWorkspace(wsId);
  return ok();
}

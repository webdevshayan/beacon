"use server";

import { redirect } from "next/navigation";
import { createWorkspaceCore, OnboardingError } from "@/lib/onboarding";
import { createWorkspaceInput, settingsInput } from "@/lib/validation";
import { requireWorkspace, getSessionContext } from "@/lib/session";
import { fail, ok, type ActionResult } from "@/lib/errors";
import { ensureDb, getDb } from "@/db";
import { workspaces } from "@/db/schema";
import { eq } from "drizzle-orm";

export type OnboardingFormState = { ok: boolean; error?: string };

/**
 * workspaces.create (#6): onboarding one-transaction create. Resolves the
 * owner from the session, never from the payload. Accepts either the
 * client-built JSON `payload` field or the raw no-JS form fields.
 */
export async function createWorkspace(
  _prev: OnboardingFormState,
  formData: FormData,
): Promise<OnboardingFormState> {
  const ctx = await getSessionContext();
  if (!ctx) return redirect("/signin");
  if (ctx.workspace) return redirect("/dashboard");

  const rawJson = formData.get("payload");
  let raw: unknown;
  if (typeof rawJson === "string" && rawJson.trim() !== "") {
    try {
      raw = JSON.parse(rawJson);
    } catch {
      return { ok: false, error: "Malformed submission." };
    }
  } else {
    // No-JS progressive-enhancement path: build the shape from raw fields.
    const str = (k: string) => {
      const v = formData.get(k);
      return typeof v === "string" ? v.trim() : "";
    };
    const competitors: { host: string }[] = [];
    for (let i = 1; i <= 5; i++) {
      const h = str(`comp${i}`);
      if (h) competitors.push({ host: h });
    }
    const queries: { template: string; category?: string; city?: string }[] = [];
    const category = str("category");
    const city = str("city");
    for (let i = 1; i <= 3; i++) {
      const template = str(`tmpl${i}`);
      if (template) queries.push({ template, ...(category ? { category } : {}), ...(city ? { city } : {}) });
    }
    raw = { name: str("name"), host: str("host"), competitors, queries };
  }
  const parsed = createWorkspaceInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  try {
    await createWorkspaceCore(ctx.email, parsed.data);
  } catch (err) {
    if (err instanceof OnboardingError) return { ok: false, error: err.message };
    throw err;
  }
  redirect("/dashboard");
}

/**
 * workspaces.updateSettings (#34): name, monthly cap, strong-model opt-in
 * (requires explicit price confirmation), report visibility on the latest
 * report. Statement is scoped by the session workspace id.
 */
export async function updateSettings(_prev: OnboardingFormState, formData: FormData): Promise<ActionResult> {
  let wsId: string;
  try {
    wsId = (await requireWorkspace()).id;
  } catch {
    return fail("unauthenticated");
  }
  const rawJson = formData.get("payload");
  let raw: unknown;
  try {
    raw = JSON.parse(typeof rawJson === "string" ? rawJson : "");
  } catch {
    return fail("invalidInput");
  }
  const parsed = settingsInput.safeParse(raw);
  if (!parsed.success) return fail("invalidInput");
  if (parsed.data.strongModelEnabled && !parsed.data.strongPriceConfirmed) {
    return { ok: false, error: "Confirm the price delta to enable the strong model." };
  }

  await ensureDb();
  const db = getDb();
  const now = Date.now();
  await db
    .update(workspaces)
    .set({
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.monthlyCostCapCents !== undefined
        ? { monthlyCostCapCents: parsed.data.monthlyCostCapCents }
        : {}),
      ...(parsed.data.strongModelEnabled !== undefined
        ? { strongModelEnabled: parsed.data.strongModelEnabled ? 1 : 0 }
        : {}),
      updatedAt: now,
    })
    .where(eq(workspaces.id, wsId));

  if (parsed.data.reportVisibility) {
    const { reports } = await import("@/db/schema");
    const { desc } = await import("drizzle-orm");
    const latest = await db
      .select({ id: reports.id })
      .from(reports)
      .where(eq(reports.workspaceId, wsId))
      .orderBy(desc(reports.generatedAt))
      .limit(1);
    const latestReport = latest[0];
    if (latestReport) {
      await db
        .update(reports)
        .set({ visibility: parsed.data.reportVisibility })
        .where(eq(reports.id, latestReport.id));
    }
  }
  return ok();
}

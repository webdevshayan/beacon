import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { ensureDb, getDb } from "@/db";
import { workspaces } from "@/db/schema";
import type { InferSelectModel } from "drizzle-orm";

export type Workspace = InferSelectModel<typeof workspaces>;

/**
 * THE session->workspace resolver (docs/security.md prime directive).
 * Centralized: no file may reach into cookies/headers directly. Every
 * tenant-scoped statement derives workspace_id from here, never from input.
 */
export interface SessionContext {
  userId: string | null;
  email: string;
  workspace: Workspace | null;
}

export const getSessionContext = cache(async (): Promise<SessionContext | null> => {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return null;
  await ensureDb();
  const db = getDb();
  const rows = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.ownerEmail, email.toLowerCase()))
    .limit(1);
  return {
    userId: session.user.id ?? null,
    email: email.toLowerCase(),
    workspace: rows[0] ?? null,
  };
});

export async function requireWorkspace(): Promise<Workspace> {
  const ctx = await getSessionContext();
  if (!ctx) throw new Error("unauthenticated");
  if (!ctx.workspace) throw new Error("no-workspace");
  return ctx.workspace;
}

import "server-only";
import { getDb, ensureDb } from "@/db";
import { workspaces, domains, competitors, queries } from "@/db/schema";
import { generateSlug } from "@/lib/slug";
import { ulid } from "@/lib/ulid";
import type { CreateWorkspaceInput } from "@/lib/validation";

/**
 * Onboarding transaction core (#6): workspace + primary domain + competitors
 * + queries in ONE transaction; any failure rolls the whole thing back.
 * Separated from the server action so tests can exercise the tx directly.
 */
export class OnboardingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OnboardingError";
  }
}

export async function createWorkspaceCore(
  ownerEmail: string,
  input: CreateWorkspaceInput,
): Promise<{ workspaceId: string; slug: string }> {
  await ensureDb();
  const db = getDb();
  const seenCompetitors = new Set<string>();
  for (const c of input.competitors) {
    if (c.host === input.host) {
      throw new OnboardingError("Your own domain cannot be its own competitor.");
    }
    if (seenCompetitors.has(c.host)) {
      throw new OnboardingError(`Duplicate competitor: ${c.host}`);
    }
    seenCompetitors.add(c.host);
  }
  const seenTemplates = new Set<string>();
  for (const q of input.queries) {
    if (seenTemplates.has(q.template)) {
      throw new OnboardingError(`Duplicate query template: ${q.template}`);
    }
    seenTemplates.add(q.template);
    for (const [token, value] of [
      ["{category}", q.category],
      ["{city}", q.city],
    ] as const) {
      if (q.template.includes(token) && (!value || value.length === 0)) {
        // A placeholder without a value expands to nothing at run time; the
        // engine would skip it. Fail early here instead.
        throw new OnboardingError(`Query "${q.template}" is missing a value for ${token}`);
      }
    }
  }

  const now = Date.now();
  const workspaceId = ulid(now);
  const slug = generateSlug();

  await db.transaction(async (tx) => {
    await tx.insert(workspaces).values({
      id: workspaceId,
      name: input.name,
      slug,
      ownerEmail: ownerEmail.toLowerCase(),
      strongModelEnabled: 0,
      monthlyCostCapCents: 2000,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(domains).values({
      id: ulid(),
      workspaceId,
      host: input.host,
      isPrimary: 1,
      createdAt: now,
    });
    if (input.competitors.length > 0) {
      await tx.insert(competitors).values(
        input.competitors.map((c) => ({
          id: ulid(),
          workspaceId,
          host: c.host,
          label: c.label ?? null,
          createdAt: now,
        })),
      );
    }
    await tx.insert(queries).values(
      input.queries.map((q) => ({
        id: ulid(),
        workspaceId,
        template: q.template,
        category: q.category ?? null,
        city: q.city ?? null,
        weight: 1,
        active: 1,
        createdAt: now,
      })),
    );
  });

  return { workspaceId, slug };
}

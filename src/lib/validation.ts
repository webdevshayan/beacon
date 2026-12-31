import { z } from "zod";
import { normalizeHost, isPlausibleHost } from "@/lib/host";

/**
 * Zod schemas shared by server actions and tests (docs/architecture.md #5).
 * One schema = type source (z.infer) + runtime guard.
 */

export const hostInput = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .transform(normalizeHost)
  .refine((h) => isPlausibleHost(h) && h.includes("."), {
    message: "Enter a valid domain like acme.com",
  });

export const templateInput = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((t) => t.includes("{category}") || t.includes("{city}"), {
    message: "Templates must contain a {category} or {city} placeholder",
  });

export const signUpInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10, "Password must be at least 10 characters").max(200),
});

export const signInInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});

export const createWorkspaceInput = z.object({
  name: z.string().trim().min(1).max(80),
  host: hostInput,
  competitors: z
    .array(z.object({ host: hostInput, label: z.string().trim().max(80).optional() }))
    .max(5, "At most 5 competitors"),
  queries: z
    .array(
      z.object({
        template: templateInput,
        category: z.string().trim().max(80).optional(),
        city: z.string().trim().max(80).optional(),
      }),
    )
    .min(1, "Add at least one query template")
    .max(10),
});

export const addDomainInput = z.object({ host: hostInput });

export const idInput = z.object({ id: z.string().min(1).max(26) });

export const addCompetitorInput = z.object({
  host: hostInput,
  label: z.string().trim().max(80).optional(),
});

export const addQueryInput = z.object({
  template: templateInput,
  category: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
});

export const updateQueryInput = addQueryInput.partial().extend({ id: z.string().min(1).max(26) });

export const settingsInput = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  monthlyCostCapCents: z.coerce.number().int().min(0).max(100_000).optional(),
  strongModelEnabled: z.boolean().optional(),
  strongPriceConfirmed: z.boolean().optional(),
  reportVisibility: z.enum(["public", "private"]).optional(),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceInput>;
export type AddQueryInput = z.infer<typeof addQueryInput>;

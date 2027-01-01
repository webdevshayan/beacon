import "server-only";
import { z } from "zod";

/**
 * Server-only env contract (docs/architecture.md #1, docs/security.md S7).
 * Fail-soft where the platform injects lazily (DATABASE_URL in serverless),
 * fail-fast where a bad value would silently corrupt money math.
 *
 * Empty-string values (CI often sets VAR="") are treated as UNSET — otherwise
 * `.optional()` still validates "" against min-length and crashes boot-time
 * page-data collection for edge routes.
 */
const emptyToUndefined = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), inner);

const schema = z.object({
  DATABASE_URL: emptyToUndefined(z.string().min(1).optional()),
  DATABASE_AUTH_TOKEN: z.string().optional(),
  // >=32 bytes: HS256/JWE key material. The README contract always said 32;
  // the runtime now enforces it (review fix 2026-12-31, was min(16)).
  AUTH_SECRET: emptyToUndefined(z.string().min(32).optional()),
  AUTH_TRUST_HOST: z.string().optional(),
  NEXTAUTH_URL: z.string().optional(),
  OPENROUTER_API_KEY: emptyToUndefined(z.string().min(1).optional()),
  LLM_BASE_URL: z.string().optional(),
  LLM_SEARCH_MODEL: z.string().optional(),
  LLM_CHEAP_MODEL: z.string().optional(),
  LLM_STRONG_MODEL: z.string().optional(),
  CRON_SECRET: emptyToUndefined(z.string().min(1).optional()),
  RUN_BUDGET_USD: z.coerce.number().positive().optional(),
  BLOB_READ_WRITE_TOKEN: emptyToUndefined(z.string().min(1).optional()),
  NEXT_PUBLIC_APP_URL: z.string().optional(),
  // Injected by Vercel (build + runtime) as bare hostname; used as the
  // canonical URL fallback when NEXT_PUBLIC_APP_URL/NEXTAUTH_URL are unset.
  VERCEL_URL: z.string().optional(),
  // Vercel-injected (build + runtime, all deployments): the project's
  // PRODUCTION domain (bare hostname) and the deployment track.
  VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
  VERCEL_ENV: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Config is wrong in a way validation can detect: refuse to boot.
  throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
}
const raw = parsed.data;

/** True when DATABASE_URL was absent and we fell back to the file:/tmp path. */
export const DATABASE_URL_DEFAULTED = !raw.DATABASE_URL;
export const DATABASE_URL = raw.DATABASE_URL ?? "file:/tmp/beacon.db";
export const DATABASE_AUTH_TOKEN = raw.DATABASE_AUTH_TOKEN;
/** JWT signing secret (>=32 bytes). Also seeds the edge->node rate-limit hop token. */
export const AUTH_SECRET = raw.AUTH_SECRET ?? "";

export const OPENROUTER_API_KEY = raw.OPENROUTER_API_KEY ?? "";

/** Live read: lets tests rotate/clear the key after module load. */
export function getOpenRouterKey(): string {
  return process.env.OPENROUTER_API_KEY ?? "";
}
export const LLM_BASE_URL = raw.LLM_BASE_URL ?? "https://openrouter.ai/api/v1";
export const LLM_SEARCH_MODEL = raw.LLM_SEARCH_MODEL ?? "perplexity/sonar";
export const LLM_CHEAP_MODEL = raw.LLM_CHEAP_MODEL ?? "meta-llama/llama-3.3-70b-instruct";
export const LLM_STRONG_MODEL = raw.LLM_STRONG_MODEL ?? "perplexity/sonar-pro";
export const CRON_SECRET = raw.CRON_SECRET ?? "";
export const RUN_BUDGET_USD = raw.RUN_BUDGET_USD ?? 0.5;
export const BLOB_READ_WRITE_TOKEN = raw.BLOB_READ_WRITE_TOKEN ?? "";

// Canonical origin (no trailing slash) for metadataBase, canonical/og:url,
// robots.txt and sitemap.xml. On Vercel the platform-injected URLs are
// authoritative: production emits VERCEL_PROJECT_PRODUCTION_URL, previews
// emit the host actually serving the request. An env var pinned to an old
// preview host, or a localhost value copied from .env.example, must never
// leak into a deployed canonical or robots Sitemap line again (both happened).
const EXPLICIT_APP_URL = raw.NEXT_PUBLIC_APP_URL ?? raw.NEXTAUTH_URL;
// Vercel injects bare hostnames; tolerate a scheme'd value just in case.
const toOrigin = (host?: string): string | undefined => {
  if (!host) return undefined;
  const trimmed = host.trim().replace(/\/+$/, "");
  if (!trimmed) return undefined;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};
const PRODUCTION_ORIGIN = toOrigin(raw.VERCEL_PROJECT_PRODUCTION_URL);
const DEPLOYMENT_ORIGIN = toOrigin(raw.VERCEL_URL);
const ON_VERCEL = Boolean(raw.VERCEL_ENV || raw.VERCEL_URL || raw.VERCEL_PROJECT_PRODUCTION_URL);
const isLocalUrl = (url: string): boolean =>
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);
export const APP_URL =
  (raw.VERCEL_ENV === "production" && PRODUCTION_ORIGIN) ? PRODUCTION_ORIGIN :
  (ON_VERCEL && DEPLOYMENT_ORIGIN) ? DEPLOYMENT_ORIGIN :
  (EXPLICIT_APP_URL && !(ON_VERCEL && isLocalUrl(EXPLICIT_APP_URL)) ? EXPLICIT_APP_URL : undefined) ??
  PRODUCTION_ORIGIN ??
  DEPLOYMENT_ORIGIN ??
  "http://localhost:3000";

export const HAS_OPENROUTER_KEY = OPENROUTER_API_KEY.length > 0;
export const HAS_BLOB_TOKEN = BLOB_READ_WRITE_TOKEN.length > 0;
export const HAS_CRON_SECRET = CRON_SECRET.length > 0;

/**
 * User-facing error strings + envelope helpers (docs/api.md #4).
 * Actions return { ok, error }; JSON routes return { ok, error?, ...payload }.
 */
export type ActionResult = { ok: true } | { ok: false; error: string };

export const MESSAGES = {
  unauthenticated: "Please sign in to continue.",
  workspaceMissing: "No workspace found for this account. Complete onboarding first.",
  invalidInput: "That input didn't pass validation. Please check the fields and retry.",
  notFound: "Not found.",
  rateLimited: "Too many requests. Please slow down and retry shortly.",
  budgetRun: "This run exceeds the per-run budget. Lower the query count or raise RUN_BUDGET_USD.",
  budgetMonthly: "Monthly cost cap reached. No new runs until the cap is raised or the month rolls over.",
  domainDuplicate: "That domain is already being watched.",
  domainIsSelf: "Your own domain cannot be its own competitor.",
  queryDuplicate: "A query with that template already exists.",
  queryPlaceholder: "Templates must contain a {category} or {city} placeholder.",
  llmKeyMissing: "LLM credentials are not configured. Contact the operator.",
} as const satisfies Record<string, string>;

export function ok(): ActionResult {
  return { ok: true };
}

export function fail(error: keyof typeof MESSAGES | string): ActionResult {
  const message = MESSAGES[error as keyof typeof MESSAGES];
  return { ok: false, error: message ?? String(error) };
}

import { sqliteTable, text, integer, real, uniqueIndex, index, check } from "drizzle-orm/sqlite-core";
import { sql, desc } from "drizzle-orm";

/**
 * Binding schema — docs/data-model.md. SQLite/libSQL dialect only:
 * epoch-ms INTEGERs, ULID TEXT ids, INTEGER booleans, INTEGER money
 * (cost_usd_micros). PostgreSQL-only syntax is forbidden.
 */
const id = () => text("id").primaryKey();
const ts = (name: string) => integer(name);

export const workspaces = sqliteTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  ownerEmail: text("owner_email").notNull(),
  strongModelEnabled: integer("strong_model_enabled").notNull().default(0),
  monthlyCostCapCents: integer("monthly_cost_cap_cents").notNull().default(2000),
  createdAt: ts("created_at").notNull(),
  updatedAt: ts("updated_at").notNull(),
}, (t) => [uniqueIndex("ux_workspaces_slug").on(t.slug)]);

export const users = sqliteTable("users", {
  id: id(),
  email: text("email").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: ts("created_at").notNull(),
}, (t) => [uniqueIndex("ux_users_email").on(t.email)]);

export const domains = sqliteTable("domains", {
  id: id(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  host: text("host").notNull(),
  isPrimary: integer("is_primary").notNull().default(0),
  createdAt: ts("created_at").notNull(),
}, (t) => [
  uniqueIndex("ux_domains_ws_host").on(t.workspaceId, t.host),
  uniqueIndex("ux_domains_primary").on(t.workspaceId).where(sql`is_primary = 1`),
]);

export const competitors = sqliteTable("competitors", {
  id: id(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  host: text("host").notNull(),
  label: text("label"),
  createdAt: ts("created_at").notNull(),
}, (t) => [uniqueIndex("ux_competitors_ws_host").on(t.workspaceId, t.host)]);

export const queries = sqliteTable("queries", {
  id: id(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  template: text("template").notNull(),
  category: text("category"),
  city: text("city"),
  weight: integer("weight").notNull().default(1),
  active: integer("active").notNull().default(1),
  createdAt: ts("created_at").notNull(),
}, (t) => [
  uniqueIndex("ux_queries_ws_template").on(t.workspaceId, t.template),
  check("ck_queries_template", sql`${t.template} LIKE '%{category}%' OR ${t.template} LIKE '%{city}%'`),
]);

export const runs = sqliteTable("runs", {
  id: id(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  runKey: text("run_key").notNull(),
  trigger: text("trigger").notNull(),
  attempts: integer("attempts").notNull().default(0),
  queuedAt: ts("queued_at").notNull(),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
  heartbeatAt: ts("heartbeat_at"),
  error: text("error"),
}, (t) => [
  uniqueIndex("ux_runs_run_key").on(t.runKey),
  index("idx_runs_status_queued").on(t.status, t.queuedAt),
  index("idx_runs_ws_created").on(t.workspaceId, desc(t.queuedAt)),
  check("ck_runs_status", sql`${t.status} IN ('queued','running','failed','succeeded')`),
  check("ck_runs_trigger", sql`${t.trigger} IN ('manual','cron')`),
]);

export const results = sqliteTable("results", {
  id: id(),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  queryId: text("query_id").notNull(),
  domain: text("domain").notNull(),
  domainPresent: integer("domain_present").notNull(),
  citationsCount: integer("citations_count").notNull().default(0),
  position: integer("position"),
  rawResponse: text("raw_response").notNull(),
  model: text("model").notNull(),
  promptTokens: integer("prompt_tokens").notNull().default(0),
  completionTokens: integer("completion_tokens").notNull().default(0),
  costUsdMicros: integer("cost_usd_micros").notNull().default(0),
  createdAt: ts("created_at").notNull(),
}, (t) => [
  index("idx_results_run").on(t.runId),
  index("idx_results_ws_created").on(t.workspaceId, t.createdAt),
  check("ck_results_present", sql`${t.domainPresent} IN (0,1)`),
]);

export const scores = sqliteTable("scores", {
  id: id(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  runId: text("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  hits: integer("hits").notNull(),
  total: integer("total").notNull(),
  sov: real("sov").notNull(),
  rank: integer("rank").notNull(),
  computedAt: ts("computed_at").notNull(),
}, (t) => [
  uniqueIndex("ux_scores_run_domain").on(t.runId, t.domain),
  index("idx_scores_ws_computed").on(t.workspaceId, desc(t.computedAt)),
]);

export const reports = sqliteTable("reports", {
  id: id(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  runId: text("run_id").notNull().references(() => runs.id),
  slug: text("slug").notNull(),
  visibility: text("visibility").notNull().default("private"),
  title: text("title").notNull(),
  generatedAt: ts("generated_at").notNull(),
  pdfStatus: text("pdf_status").notNull().default("none"),
  pdfUrl: text("pdf_url"),
  pdfBlobKey: text("pdf_blob_key"),
}, (t) => [
  uniqueIndex("ux_reports_slug").on(t.slug),
  index("idx_reports_ws").on(t.workspaceId),
  check("ck_reports_visibility", sql`${t.visibility} IN ('public','private')`),
  check("ck_reports_pdf_status", sql`${t.pdfStatus} IN ('none','inline','stored','failed')`),
]);

export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: integer("window_start").notNull(),
  count: integer("count").notNull().default(0),
});

export const costLedger = sqliteTable("cost_ledger", {
  id: id(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  runId: text("run_id").references(() => runs.id),
  kind: text("kind").notNull(),
  model: text("model").notNull(),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  costUsdMicros: integer("cost_usd_micros").notNull(),
  createdAt: ts("created_at").notNull(),
}, (t) => [
  index("idx_ledger_ws_created").on(t.workspaceId, t.createdAt),
  check("ck_ledger_kind", sql`${t.kind} IN ('search','cheap','strong','pdf','og','cache_hit')`),
]);

export const cache = sqliteTable("cache", {
  key: text("key").primaryKey(),
  response: text("response").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [index("idx_cache_expiry").on(t.expiresAt)]);

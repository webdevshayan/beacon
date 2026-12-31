import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { ensureSchema } from "@/db/ensureSchema";
import * as schema from "@/db/schema";

/**
 * Per-file isolated SQLite (docs/release-plan.md v0.5 acceptance: DB
 * integration tests on DATABASE_URL=file: SQLite). Call BEFORE importing the
 * app singleton: setProcessEnvForDb() pins process.env.DATABASE_URL first.
 */
export function setProcessEnvForDb(filePath: string): void {
  process.env.DATABASE_URL = `file:${filePath}`;
  process.env.AUTH_SECRET = process.env.AUTH_SECRET ?? "test-secret-test-secret-test-secret-32b";
  process.env.NEXTAUTH_URL = process.env.NEXTAUTH_URL ?? "http://localhost:3000";
}

export interface TestDb {
  client: Client;
  db: LibSQLDatabase<typeof schema>;
  rawSql<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
}

let counter = 0;

export async function createTestDb(): Promise<TestDb> {
  counter += 1;
  const filePath = `/tmp/beacon-test-${process.pid}-${Date.now()}-${counter}-${Math.random().toString(36).slice(2, 8)}.db`;
  setProcessEnvForDb(filePath);
  const client = createClient({ url: `file:${filePath}` });
  await ensureSchema(client);
  const db = drizzle(client, { schema });
  // Re-point the app singleton at this test DB so ALL engine/queue/score code
  // runs against the same isolated file.
  const { __setClientForTests } = await import("@/db");
  __setClientForTests(client);
  return {
    client,
    db,
    async rawSql<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await client.execute({ sql, args: params as never[] });
      return res.rows as T[];
    },
  };
}

/** Seed helpers used across ownership/SOV/queue suites. */
export async function seedWorkspace(
  db: TestDb,
  opts: { name: string; ownerEmail: string; host: string; competitors?: string[] },
): Promise<string> {
  const now = Date.now();
  const wsId = `ws-${Math.random().toString(36).slice(2, 12)}${now.toString(36)}`;
  await db.rawSql(
    `INSERT INTO workspaces (id, name, slug, owner_email, strong_model_enabled, monthly_cost_cap_cents, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 2000, ?, ?)`,
    [wsId, opts.name, `slug-${wsId}`, opts.ownerEmail, now, now],
  );
  await db.rawSql(
    `INSERT INTO domains (id, workspace_id, host, is_primary, created_at) VALUES (?, ?, ?, 1, ?)`,
    [`dom-${wsId}`, wsId, opts.host, now],
  );
  for (const [i, c] of (opts.competitors ?? []).entries()) {
    await db.rawSql(
      `INSERT INTO competitors (id, workspace_id, host, label, created_at) VALUES (?, ?, ?, ?, ?)`,
      [`cmp-${wsId}-${i}`, wsId, c, null, now],
    );
  }
  return wsId;
}

export async function seedQuery(
  db: TestDb,
  workspaceId: string,
  template: string,
  category?: string,
  city?: string,
): Promise<string> {
  const id = `q-${Math.random().toString(36).slice(2, 14)}`;
  await db.rawSql(
    `INSERT INTO queries (id, workspace_id, template, category, city, weight, active, created_at)
     VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
    [id, workspaceId, template, category ?? null, city ?? null, Date.now()],
  );
  return id;
}

export async function seedRun(
  db: TestDb,
  workspaceId: string,
  opts: { status?: string; runKey?: string; trigger?: string } = {},
): Promise<string> {
  const id = `run-${Math.random().toString(36).slice(2, 14)}`;
  await db.rawSql(
    `INSERT INTO runs (id, workspace_id, status, run_key, trigger, attempts, queued_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`,
    [id, workspaceId, opts.status ?? "queued", opts.runKey ?? `rk-${id}`, opts.trigger ?? "manual", Date.now()],
  );
  return id;
}

export async function seedResult(
  db: TestDb,
  opts: { runId: string; workspaceId: string; queryId: string; domain: string; present: 0 | 1 },
): Promise<void> {
  await db.rawSql(
    `INSERT INTO results (id, run_id, workspace_id, query_id, domain, domain_present, citations_count, position, raw_response, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', 'test-model', ?)`,
    [
      `res-${Math.random().toString(36).slice(2, 18)}`,
      opts.runId,
      opts.workspaceId,
      opts.queryId,
      opts.domain,
      opts.present,
      opts.present,
      opts.present === 1 ? 1 : null,
      Date.now(),
    ],
  );
}

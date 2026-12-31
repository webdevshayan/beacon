import type { Client } from "@libsql/client";
import { STATEMENTS } from "./ensureStatements.mjs";

/**
 * Idempotent DDL — the deploy-time migration surface (docs/data-model.md #6).
 * Every statement is CREATE ... IF NOT EXISTS so it can run on every boot and
 * in CI. Mirrors src/db/schema.ts column-for-column. SQLite dialect only.
 */
export async function ensureSchema(client: Client): Promise<void> {
  client.execute("PRAGMA foreign_keys = ON").catch(() => {
    // PRAGMA support varies by transport; FK cascades are also enforced at
    // the application layer, so continue.
  });
  try {
    await client.execute("PRAGMA journal_mode = WAL");
  } catch {
    // WAL unsupported on some remote transports — harmless.
  }
  for (const stmt of STATEMENTS) {
    await client.execute(stmt);
  }
}

#!/usr/bin/env node
/**
 * Demo seed (#38 / outreach requirement): builds a genuinely shareable sample
 * workspace auditing a REAL local market — AI-search visibility of Austin
 * vegan-dining media vs its competitors — from the committed REAL
 * perplexity/sonar fixture (tests/fixtures/sonar-vegan-austin.json).
 *
 * No new LLM spend: results rows embed the fixture verbatim; citations and
 * share-of-voice are computed with the same matching rules as the engine.
 *
 * Usage: DATABASE_URL=file:./data/beacon.db node scripts/seed.mjs
 */
import { createClient } from "@libsql/client";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_PATH = path.join(ROOT, "test/fixtures/sonar-vegan-austin.json");

const DEMO_WORKSPACE_NAME = "Taste of Koko — AI visibility demo";
const DEMO_EMAIL = "demo@beacon.local";
const DEMO_HOST = "atasteofkoko.com";
const DEMO_COMPETITORS = ["theinfatuation.com", "austin.culturemap.com", "kut.org"];
const DEMO_TEMPLATE = "best {category} in {city}";
const DEMO_CATEGORY = "vegan restaurants";
const DEMO_CITY = "austin";
const SEARCH_MODEL = "perplexity/sonar";
const SONAR_PRICE_IN_PER_MTOK = 1.0;
const SONAR_PRICE_OUT_PER_MTOK = 1.0;

// ── engine-equivalent helpers (drift-guarded by test/unit/seed.test.ts) ─────

function normalizeHost(input) {
  let host = input.trim().toLowerCase();
  const schemeMatch = host.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/);
  if (schemeMatch) host = schemeMatch[1];
  host = host.split("/")[0] ?? host;
  host = host.split("@").pop() ?? host;
  host = host.split(":")[0] ?? host;
  while (host.endsWith(".")) host = host.slice(0, -1);
  if (host.startsWith("www.")) host = host.slice(4);
  return host;
}

function hostMatches(candidate, watched) {
  const c = normalizeHost(candidate);
  const w = normalizeHost(watched);
  return c === w || c.endsWith(`.${w}`);
}

function extractAnnotationUrls(responseJson) {
  const choices = responseJson?.choices;
  const annotations = choices?.[0]?.message?.annotations;
  if (!Array.isArray(annotations)) return [];
  return annotations
    .map((a) => a?.url_citation?.url)
    .filter((u) => typeof u === "string" && u.length > 0);
}

function extractCitations(rawResponseJson, watchedHosts) {
  const hosts = extractAnnotationUrls(rawResponseJson).map((u) => {
    try {
      return normalizeHost(new URL(u).hostname);
    } catch {
      return normalizeHost(u);
    }
  });
  return watchedHosts.map((watched) => {
    let count = 0;
    let position = null;
    hosts.forEach((h, index) => {
      if (hostMatches(h, watched)) {
        count += 1;
        if (position === null) position = index + 1;
      }
    });
    return { domain: watched, domainPresent: count > 0 ? 1 : 0, citationsCount: count, position };
  });
}

// Canonical single-statement SOV (docs/data-model.md §5) — same statement as
// src/engine/sov.ts.
const CANONICAL_SOV_SQL = `
WITH per_run AS (
  SELECT run_id, domain,
         CAST(COUNT(*) FILTER (WHERE domain_present) AS REAL) AS hits,
         CAST(COUNT(*) AS REAL)                               AS total
  FROM results
  WHERE workspace_id = ? AND run_id = ?
  GROUP BY run_id, domain
)
SELECT domain,
       SUM(hits) / NULLIF(SUM(total), 0) AS sov,
       RANK() OVER (ORDER BY SUM(hits) / NULLIF(SUM(total), 0) DESC) AS rank,
       SUM(hits) AS hits,
       SUM(total) AS total
FROM per_run
GROUP BY domain
`.trim();

// ── scrypt password (same format as src/lib/password.ts) ────────────────────

function hashPassword(password) {
  const N = 16384, R = 8, P = 1;
  const salt = randomBytes(16);
  const dk = scryptSync(password.normalize("NFKC"), salt, 64, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString("hex")}$${dk.toString("hex")}`;
}

function verifyPassword(password, stored) {
  const [tag, n, r, p, saltHex, dkHex] = stored.split("$");
  if (tag !== "scrypt") return false;
  const expected = Buffer.from(dkHex ?? "", "hex");
  const actual = scryptSync(password.normalize("NFKC"), Buffer.from(saltHex ?? "", "hex"), expected.length, {
    N: Number(n), r: Number(r), p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ── ULID (26-char Crockford base32) ─────────────────────────────────────────

const ENC = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function ulid(now = Date.now()) {
  let time = now;
  let out = "";
  for (let i = 0; i < 10; i++) {
    out = ENC[time % 32] + out;
    time = Math.floor(time / 32);
  }
  const bytes = randomBytes(16);
  for (let i = 0; i < 16; i++) out += ENC[bytes[i] % 32];
  return out;
}

function generateSlug() {
  return randomBytes(16).toString("base64url");
}

// ── seed core ────────────────────────────────────────────────────────────────

export async function seedDemoWorkspace(client, { now = Date.now(), fixturePath = FIXTURE_PATH, demoPassword = "demo-password-123" } = {}) {
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
  const rawResponse = JSON.stringify(fixture);
  const usage = fixture.usage ?? { prompt_tokens: 6, completion_tokens: 381 };
  const costMicros = Math.round(
    (usage.prompt_tokens / 1e6) * SONAR_PRICE_IN_PER_MTOK * 1e6 + (usage.completion_tokens / 1e6) * SONAR_PRICE_OUT_PER_MTOK * 1e6,
  );

  const existing = await client.execute({
    sql: `SELECT id, slug FROM workspaces WHERE owner_email = ? LIMIT 1`,
    args: [DEMO_EMAIL],
  });
  if (existing.rows.length > 0) {
    return { created: false, workspaceId: String(existing.rows[0].id), slug: String(existing.rows[0].slug) };
  }

  const watched = [DEMO_HOST, ...DEMO_COMPETITORS];
  const userCreated = await client.execute({
    sql: `INSERT OR IGNORE INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)`,
    args: [ulid(now), DEMO_EMAIL, hashPassword(demoPassword), now],
  });
  void userCreated;

  const workspaceId = ulid(now);
  const workspaceSlug = generateSlug();
  await client.execute({
    sql: `INSERT INTO workspaces (id, name, slug, owner_email, strong_model_enabled, monthly_cost_cap_cents, created_at, updated_at)
          VALUES (?, ?, ?, ?, 0, 2000, ?, ?)`,
    args: [workspaceId, DEMO_WORKSPACE_NAME, workspaceSlug, DEMO_EMAIL, now, now],
  });
  await client.execute({
    sql: `INSERT INTO domains (id, workspace_id, host, is_primary, created_at) VALUES (?, ?, ?, 1, ?)`,
    args: [ulid(now), workspaceId, DEMO_HOST, now],
  });
  for (const comp of DEMO_COMPETITORS) {
    await client.execute({
      sql: `INSERT INTO competitors (id, workspace_id, host, label, created_at) VALUES (?, ?, ?, ?, ?)`,
      args: [ulid(now), workspaceId, comp, null, now],
    });
  }
  const queryId = ulid(now);
  await client.execute({
    sql: `INSERT INTO queries (id, workspace_id, template, category, city, weight, active, created_at)
          VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
    args: [queryId, workspaceId, DEMO_TEMPLATE, DEMO_CATEGORY, DEMO_CITY, now],
  });

  // Three runs on three different days — the history chart gets a real trend.
  const dayMs = 24 * 60 * 60 * 1000;
  let latestRunId = null;
  for (let i = 2; i >= 0; i--) {
    const runAt = now - i * dayMs;
    const runId = ulid(runAt);
    latestRunId = i === 0 ? runId : latestRunId;
    const trigger = i === 0 ? "manual" : "cron";
    await client.execute({
      sql: `INSERT INTO runs (id, workspace_id, status, run_key, trigger, attempts, queued_at, started_at, finished_at, heartbeat_at)
            VALUES (?, ?, 'succeeded', ?, ?, 1, ?, ?, ?, ?)`,
      args: [runId, workspaceId, `${workspaceId}:${new Date(runAt).toISOString().slice(0, 10).replaceAll("-", "")}:${i + 1}`, trigger, runAt, runAt, runAt + 90_000, runAt + 30_000],
    });
    const citationRows = extractCitations(fixture, watched);
    for (const c of citationRows) {
      await client.execute({
        sql: `INSERT INTO results (id, run_id, workspace_id, query_id, domain, domain_present, citations_count, position, raw_response, model, prompt_tokens, completion_tokens, cost_usd_micros, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          ulid(runAt), runId, workspaceId, queryId, c.domain, c.domainPresent, c.citationsCount, c.position,
          rawResponse, SEARCH_MODEL, usage.prompt_tokens, usage.completion_tokens, costMicros, runAt,
        ],
      });
    }
    await client.execute({
      sql: `INSERT INTO cost_ledger (id, workspace_id, run_id, kind, model, tokens_in, tokens_out, cost_usd_micros, created_at)
            VALUES (?, ?, ?, 'search', ?, ?, ?, ?, ?)`,
      args: [ulid(runAt), workspaceId, runId, SEARCH_MODEL, usage.prompt_tokens, usage.completion_tokens, costMicros, runAt],
    });

    // Scores via the canonical single statement.
    const sovRes = await client.execute({ sql: CANONICAL_SOV_SQL, args: [workspaceId, runId] });
    for (const row of sovRes.rows) {
      if (row.sov === null || row.sov === undefined) continue;
      await client.execute({
        sql: `INSERT OR IGNORE INTO scores (id, workspace_id, run_id, domain, hits, total, sov, rank, computed_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [ulid(runAt), workspaceId, runId, String(row.domain), Math.round(Number(row.hits)), Math.round(Number(row.total)), Number(row.sov), Number(row.rank), runAt + 91_000],
      });
    }
  }

  // One public, genuinely shareable report for the latest run.
  const title = `${DEMO_WORKSPACE_NAME} — vegan restaurants in Austin`;
  await client.execute({
    sql: `INSERT INTO reports (id, workspace_id, run_id, slug, visibility, title, generated_at, pdf_status)
          VALUES (?, ?, ?, ?, 'public', ?, ?, 'inline')`,
    args: [ulid(now), workspaceId, latestRunId, generateSlug(), title, now],
  });

  return { created: true, workspaceId, slug: workspaceSlug };
}

async function main() {
  const dbUrl = process.env.DATABASE_URL ?? "file:./data/beacon.db";
  const filePath = dbUrl.startsWith("file:") ? dbUrl.slice(5) : null;
  if (filePath) {
    mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const client = createClient({ url: dbUrl });
  // Idempotent schema (same DDL as src/db/ensureSchema.ts).
  const { STATEMENTS } = await import("../src/db/ensureStatements.mjs");
  for (const stmt of STATEMENTS) await client.execute(stmt);
  await client.execute("PRAGMA foreign_keys = ON").catch(() => {});

  const demoPassword = process.env.DEMO_PASSWORD ?? "demo-password-123";
  const result = await seedDemoWorkspace(client, { demoPassword });
  if (!result.created) {
    console.log(`seed: demo workspace already exists (${result.workspaceId})`);
  }
  const report = await client.execute({
    sql: `SELECT slug, visibility FROM reports WHERE workspace_id = ? AND visibility = 'public' LIMIT 1`,
    args: [result.workspaceId],
  });
  const reportSlug = report.rows[0]?.slug;
  console.log("seed: demo workspace ready");
  console.log(`  login:   ${DEMO_EMAIL} / (password from DEMO_PASSWORD, default demo-password-123)`);
  if (reportSlug) {
    console.log(`  report:  /r/${reportSlug}`);
  }
  console.log(`  db:      ${dbUrl}`);
  client.close();
}

const invokedAsMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (invokedAsMain) {
  main().catch((err) => {
    console.error("seed failed:", err);
    process.exit(1);
  });
}

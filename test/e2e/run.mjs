#!/usr/bin/env node
/**
 * Offline integration e2e (docs/release-plan.md v0.4/v0.5/v0.7 acceptance).
 * Boots the production server + mock OpenRouter server, then drives the REAL
 * user path over HTTP: signup -> onboarding -> dispatch -> queue pulse ->
 * runs pages. Server actions are invoked exactly like a no-JS browser:
 * parse the rendered form, replay its hidden $ACTION_* fields.
 *
 * Requires a fresh `next build` first (CI does build -> test -> e2e).
 */
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@libsql/client";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const APP_PORT = 3917;
const MOCK_PORT = 3919;
const APP = `http://localhost:${APP_PORT}`;
const DB_FILE = `/tmp/beacon-e2e-${process.pid}-${Math.random().toString(36).slice(2, 8)}.db`;
const CRON_SECRET = "e2e-cron-secret-value";
const AUTH_SECRET = "e2e-auth-secret-e2e-auth-secret-32b";
const EMAIL = `e2e-${Math.random().toString(36).slice(2, 10)}@test.local`;
const PASSWORD = "e2e-password-long-enough";

process.env.DATABASE_URL = `file:${DB_FILE}`;
const dbClient = createClient({ url: `file:${DB_FILE}` });

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const cookieJar = new Map();

function storeCookies(response) {
  const setCookies = response.headers.getSetCookie?.() ?? [];
  for (const c of setCookies) {
    const [pair] = c.split(";");
    const eq = pair.indexOf("=");
    if (eq > 0) cookieJar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

function cookieHeader() {
  return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function get(pathname) {
  const res = await fetch(APP + pathname, { redirect: "manual", headers: { cookie: cookieHeader() } });
  storeCookies(res);
  return res;
}

/** Extract rendered <form> blocks with their hidden inputs. */
function extractForms(html) {
  const forms = [];
  const re = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] ?? "";
    const inner = m[2] ?? "";
    const inputs = [];
    const inputRe = /<input\b([^>]*)>/gi;
    let im;
    while ((im = inputRe.exec(inner))) {
      const tag = im[1] ?? "";
      const name = /name="([^"]*)"/.exec(tag)?.[1];
      if (!name) continue;
      const value = (/value="([^"]*)"/.exec(tag)?.[1] ?? "").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
      inputs.push({ name, value });
    }
    forms.push({ attrs, inner, inputs, action: (/action="([^"]*)"/.exec(attrs)?.[1] ?? "") });
  }
  return forms;
}

/** POST a rendered form back to the server like a no-JS browser would. */
async function submitForm(pagePath, form, fields) {
  const fd = new FormData();
  for (const input of form.inputs) {
    fd.append(input.name, input.value);
  }
  for (const [k, v] of Object.entries(fields)) {
    fd.set(k, v);
  }
  const res = await fetch(APP + pagePath, {
    method: "POST",
    redirect: "manual",
    headers: { cookie: cookieHeader() },
    body: fd,
  });
  storeCookies(res);
  return res;
}

async function debugDump(res, label) {
  try {
    const text = await res.clone().text();
    const errMatch = /"error":"([^"]{0,160})"/.exec(text) ?? /"error\\\\":\\"([^\\]{0,160})/.exec(text);
    console.error(`  [debug:${label}] status=${res.status} headers=${[...res.headers.keys()].join(",")} err=${errMatch?.[1] ?? "-"} body=${text.slice(0, 220).replace(/\s+/g, " ")}`);
  } catch {
    console.error(`  [debug:${label}] status=${res.status} (body unreadable)`);
  }
}

async function waitFor(url, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timeout waiting for ${url}`);
}

function startServer(cmd, args, env, label) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.env.E2E_VERBOSE && console.log(`[${label}]`, String(d).trim().slice(0, 200)));
  child.stderr.on("data", (d) => process.env.E2E_VERBOSE && console.error(`[${label}!]`, String(d).trim().slice(0, 300)));
  return child;
}

async function main() {
  console.log(`e2e: app=${APP} db=${DB_FILE}`);

  // ── mock OpenRouter (fixture-backed) ──────────────────────────────────────
  const mockFixture = path.join(ROOT, "test/fixtures/sonar-vegan-austin.json");
  const mockChild = startServer(process.execPath, [path.join(ROOT, "test/e2e/mock-llm.mjs"), String(MOCK_PORT), mockFixture], {}, "mock");
  await waitFor(`http://127.0.0.1:${MOCK_PORT}/health-ping`).catch(() => {}); // warm-up attempt, 404 tolerated

  // ── Next server ───────────────────────────────────────────────────────────
  const nextBin = path.join(ROOT, "node_modules/next/dist/bin/next");
  const nextChild = startServer("node", [nextBin, "start", "-p", String(APP_PORT)], {
    DATABASE_URL: `file:${DB_FILE}`,
    AUTH_SECRET,
    NEXTAUTH_URL: APP,
    AUTH_TRUST_HOST: "true",
    CRON_SECRET,
    OPENROUTER_API_KEY: "e2e-not-a-real-key",
    LLM_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
    NEXT_PUBLIC_APP_URL: APP,
  }, "next");
  await waitFor(`${APP}/api/health`);

  try {
    // ── health ──────────────────────────────────────────────────────────────
    const health = await get("/api/health");
    const healthBody = await health.json();
    check("GET /api/health -> 200 ok:true", health.status === 200 && healthBody.ok === true, JSON.stringify(healthBody));

    // ── landing + auth gate ─────────────────────────────────────────────────
    const landing = await get("/");
    check("GET / -> 200 landing", landing.status === 200);
    const dashAnon = await get("/dashboard");
    check("GET /dashboard unauthenticated -> redirect to signin", dashAnon.status === 307 || dashAnon.status === 302, `got ${dashAnon.status}`);

    // ── signup (progressive-enhancement form POST) ──────────────────────────
    const signinPage = await get("/signin");
    const signinHtml = await signinPage.text();
    const forms = extractForms(signinHtml);
    const signupForm = forms.find((f) => f.inner.includes('minLength="10"'));
    check("/signin renders signup form with action refs", !!signupForm && signupForm.inputs.some((i) => i.name.startsWith("$ACTION")), `forms found: ${forms.length}`);
    const signupRes = await submitForm("/signin", signupForm, { email: EMAIL, password: PASSWORD });
    const signupRedirect = signupRes.headers.get("x-action-redirect") ?? signupRes.headers.get("location") ?? signupRes.headers.get("x-nextjs-redirect");
    if (!signupRedirect) await debugDump(signupRes, "signup");
    const sessionCookie = [...cookieJar.keys()].find((k) => k.includes("session-token") || k.includes("authjs.session-token"));
    check("signup established a session cookie", !!sessionCookie, `cookies: ${[...cookieJar.keys()].join(",")}`);

    // ── onboarding (one-transaction workspace create) ───────────────────────
    const onboarding = await get("/onboarding");
    check("GET /onboarding authenticated -> 200", onboarding.status === 200);
    const onboardingHtml = await onboarding.text();
    const onboardingForm = extractForms(onboardingHtml).find((f) => f.inputs.some((i) => i.name === "name"));
    check("/onboarding renders the create form", !!onboardingForm);
    // Progressive-enhancement fallback: the action accepts RAW fields when the
    // client-built JSON payload is absent (no-JS path).
    const onboardRes = await submitForm("/onboarding", onboardingForm, {
      name: "E2E Vegan Austin",
      host: "www.atasteofkoko.com",
      comp1: "theinfatuation.com",
      comp2: "www.austin.culturemap.com",
      comp3: "kut.org",
      category: "vegan restaurants",
      city: "austin",
      tmpl1: "best {category} in {city}",
    });
    const onboardRedirect = onboardRes.headers.get("x-action-redirect") ?? onboardRes.headers.get("location") ?? onboardRes.headers.get("x-nextjs-redirect");
    if (!onboardRedirect) await debugDump(onboardRes, "onboarding");

    const dash = await get("/dashboard");
    check("GET /dashboard signed in -> 200", dash.status === 200);
    const dashHtml = await dash.text();
    check("dashboard shows the workspace", dashHtml.includes("E2E Vegan Austin"));

    // host normalization landed in the DB (www stripped)
    const hosts = await dbClient.execute(`SELECT host FROM domains`);
    check("onboarding normalized www.atasteofkoko.com -> atasteofkoko.com", hosts.rows.some((r) => r.host === "atasteofkoko.com"), JSON.stringify(hosts.rows.map((r) => r.host)));

    // ── run dispatch (manual) ───────────────────────────────────────────────
    const dash2 = await get("/dashboard");
    const dash2Html = await dash2.text();
    const dashForms = extractForms(dash2Html);
    const runForm = dashForms.find((f) => f.inner.includes("Run audit now"));
    check("dashboard renders the Run audit form", !!runForm);
    if (!runForm) { check("dashboard renders the Run audit form", false); process.exit(1); }
    const runRes = await submitForm("/dashboard", runForm, {});
    check("dispatch form POST -> 200 ok", runRes.status === 200, `status=${runRes.status}`);
    // inline drain: the run should already be succeeded
    const runRow = await dbClient.execute(`SELECT id, status, run_key, attempts FROM runs ORDER BY queued_at DESC LIMIT 1`);
    const run = runRow.rows[0];
    check("manual dispatch created a run", !!run);
    check("manual run drained inline to succeeded", run?.status === "succeeded", `status=${run?.status}`);

    const queryCount = Number((await dbClient.execute(`SELECT COUNT(*) AS n FROM queries WHERE active = 1`)).rows[0]?.n);
    const results = await dbClient.execute(`SELECT COUNT(*) AS n FROM results`);
    check("results rows = active queries x watched domains", Number(results.rows[0]?.n) === queryCount * 4, `results=${results.rows[0]?.n} queries=${queryCount}`);
    const scores = await dbClient.execute(`SELECT domain, sov, rank FROM scores ORDER BY sov DESC`);
    check("scores written for all watched domains", scores.rows.length === 4, `rows=${scores.rows.length}`);
    const kokoScore = scores.rows.find((r) => r.domain === "atasteofkoko.com");
    check("atasteofkoko.com has SOV 1.0 on the fixture", Number(kokoScore?.sov) === 1.0, `sov=${kokoScore?.sov}`);

    const runsPage = await get("/dashboard/runs");
    const runsHtml = await runsPage.text();
    check("runs list page shows the succeeded run", runsPage.status === 200 && runsHtml.includes("succeeded"));
    const runDetail = await get(`/dashboard/runs/${run?.id}`);
    const detailHtml = await runDetail.text();
    check("run detail page 200 with raw_response viewer", runDetail.status === 200 && detailHtml.includes("raw_response"));

    // ── queue endpoint (C) ──────────────────────────────────────────────────
    const noAuth = await fetch(`${APP}/api/queue/run`, { method: "POST" });
    check("POST /api/queue/run without secret -> 401", noAuth.status === 401, `got ${noAuth.status}`);
    const wrongAuth = await fetch(`${APP}/api/queue/run`, { method: "POST", headers: { authorization: "Bearer wrong-secret" } });
    check("POST /api/queue/run wrong secret -> 401", wrongAuth.status === 401);
    // Seed a queued run directly (cron-style replay), then pulse.
    await dbClient.execute({
      sql: `INSERT INTO runs (id, workspace_id, status, run_key, trigger, attempts, queued_at)
            SELECT 'e2e-queued-' || hex(randomblob(6)), workspace_id, 'queued', run_key || ':replay', 'cron', 0, ?
            FROM runs ORDER BY queued_at DESC LIMIT 1`,
      args: [Date.now()],
    });
    const pulse = await fetch(`${APP}/api/queue/run`, { method: "POST", headers: { authorization: `Bearer ${CRON_SECRET}` } });
    const pulseBody = await pulse.json();
    check("POST /api/queue/run with secret -> picked+succeeded", pulse.status === 200 && pulseBody.picked === 1 && pulseBody.succeeded === 1, JSON.stringify(pulseBody));
    const pulse2 = await fetch(`${APP}/api/queue/run`, { method: "POST", headers: { authorization: `Bearer ${CRON_SECRET}` } });
    const pulse2Body = await pulse2.json();
    check("pulse idempotent when queue empty -> picked 0", pulse2.status === 200 && pulse2Body.picked === 0, JSON.stringify(pulse2Body));

    // ── cross-tenant guards on public surface (S3) ──────────────────────────
    const unknownSlug = await get("/r/nonexistentslug0000000000aa");
    check("GET /r/{unknown} -> 404", unknownSlug.status === 404, `got ${unknownSlug.status}`);

    // ── public report (v0.7) ────────────────────────────────────────────────
    const reportRow = (await dbClient.execute(`SELECT id, slug, visibility, title FROM reports ORDER BY generated_at DESC LIMIT 1`)).rows[0];
    check("successful run generated a report row", !!reportRow);
    check("report slug is 22-char base64url", /^[A-Za-z0-9_-]{22}$/.test(String(reportRow?.slug)));
    // private -> 404 on the public path (S3)
    const privRes = await get(`/r/${reportRow?.slug}`);
    check("private report -> 404 on /r/{slug}", privRes.status === 404, `got ${privRes.status}`);
    // flip visibility (settings UI ships in v0.8)
    await dbClient.execute({ sql: `UPDATE reports SET visibility = 'public' WHERE id = ?`, args: [reportRow?.id] });
    const pubRes = await get(`/r/${reportRow?.slug}`);
    const pubHtml = await pubRes.text();
    check("public report -> 200 with SOV table", pubRes.status === 200 && pubHtml.includes("Share of voice"), `got ${pubRes.status}`);
    check("public report shows real fixture data", pubHtml.includes("atasteofkoko.com"));

    // OG images
    const edgeOg = await get(`/r/${reportRow?.slug}/opengraph-image`);
    const edgeOgType = edgeOg.headers.get("content-type") ?? "";
    check("edge opengraph-image -> 200 image/png", edgeOg.status === 200 && edgeOgType.includes("image/png"), `${edgeOg.status} ${edgeOgType}`);
    const nodeOg = await get(`/api/og/${reportRow?.slug}`);
    const nodeOgType = nodeOg.headers.get("content-type") ?? "";
    check("/api/og/{slug} -> 200 image/png", nodeOg.status === 200 && nodeOgType.includes("image/png"), `${nodeOg.status} ${nodeOgType}`);
    const foreignOg = await get("/api/og/nonexistentslug0000000000aa");
    check("/api/og/{unknown} -> generic fallback PNG (200, no tenant data)", foreignOg.status === 200 && (foreignOg.headers.get("content-type") ?? "").includes("image/png"));

    // PDF export
    const pdfNoAuth = await fetch(`${APP}/api/reports/${reportRow?.id}/pdf`);
    check("PDF without session -> 401", pdfNoAuth.status === 401, `got ${pdfNoAuth.status}`);
    const pdfRes = await get(`/api/reports/${reportRow?.id}/pdf`);
    const pdfType = pdfRes.headers.get("content-type") ?? "";
    check("PDF with session -> 200 application/pdf", pdfRes.status === 200 && pdfType.includes("application/pdf"), `${pdfRes.status} ${pdfType}`);
    const pdfBuf = await pdfRes.arrayBuffer();
    check("PDF payload starts with %PDF", String.fromCharCode(...new Uint8Array(pdfBuf).slice(0, 5)) === "%PDF-");

    // Foreign/nonexistent PDF id -> 404 (indistinguishable)
    const pdfForeign = await get(`/api/reports/does-not-exist`);
    check("PDF with unknown id -> 404", pdfForeign.status === 404, `got ${pdfForeign.status}`);

    // ── public per-IP rate limit (#29): 31st request/min -> 429 ─────────────
    const rlSlug = "rltestslug00000000000000aa";
    await dbClient.execute({
      sql: `INSERT INTO reports (id, workspace_id, run_id, slug, visibility, title, generated_at, pdf_status)
            SELECT 'e2e-rl-report', workspace_id, run_id, ?, 'public', title, ?, 'none' FROM reports ORDER BY generated_at DESC LIMIT 1`,
      args: [rlSlug, Date.now()],
    });
    let rl429 = false;
    let rlRetryAfter = "";
    for (let i = 0; i < 31; i++) {
      const res = await get(`/r/${rlSlug}`);
      if (res.status === 429) {
        rl429 = true;
        rlRetryAfter = res.headers.get("retry-after") ?? "";
        break;
      }
    }
    check("31st request/min from one IP -> 429 + Retry-After", rl429 && rlRetryAfter !== "", `429=${rl429} retry-after=${rlRetryAfter}`);

    // ── SEO meta + robots/sitemap (review fix 2026-12-31) ─────────────────
    // <title> content is HTML-escaped by React (em dashes etc.); decode before comparing.
    const decodeEntities = (s) => s.replaceAll(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16))).replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&#x27;", "'");
    const titleTag = /<title>([^<]+)<\/title>/.exec(pubHtml)?.[1];
    check("public report has <title> from report title", !!titleTag && decodeEntities(titleTag) === reportRow?.title, `${titleTag} vs ${reportRow?.title}`);
    check("public report has meta description", /<meta name="description" content="[^"]+"\/>/.test(pubHtml));
    const canonical = /<link rel="canonical" href="([^"]+)"\/>/.exec(pubHtml)?.[1];
    check("public report has canonical to /r/{slug}", !!canonical && canonical.endsWith(`/r/${reportRow?.slug}`), canonical ?? "none");
    const ogImage = /<meta property="og:image" content="([^"]+)"\/>/.exec(pubHtml)?.[1];
    check("public report og:image points at the OG route", !!ogImage && ogImage.includes(`/r/${reportRow?.slug}/opengraph-image`), ogImage ?? "none");
    check("public report has og:title + og:url + twitter card", /<meta property="og:title"/.test(pubHtml) && /<meta property="og:url"/.test(pubHtml) && /<meta name="twitter:card"/.test(pubHtml));
    check("public report has JSON-LD", pubHtml.includes('application/ld+json'));
    const robotsRes = await get("/robots.txt");
    const robotsBody = await robotsRes.text();
    check("robots.txt allows / and disallows dashboard/auth/api", robotsRes.status === 200 && robotsBody.includes("Disallow: /dashboard") && robotsBody.includes("Disallow: /signin") && robotsBody.includes("Disallow: /api") && !/Disallow: \/$\n/m.test(robotsBody));
    const sitemapRes = await get("/sitemap.xml");
    const sitemapBody = await sitemapRes.text();
    check("sitemap.xml lists / and the public report only", sitemapRes.status === 200 && sitemapBody.includes("<loc>") && sitemapBody.includes(`/r/${reportRow?.slug}`) && !sitemapBody.includes("/dashboard") && !sitemapBody.includes("rep-A-priv"));
    check("private reports are not in the sitemap", !sitemapBody.includes("/r/3ybX9zgbkPmpWwzls7Z93w"));

    // ── security headers (review fix 2026-12-31) ─────────────────────────
    const landingRes = await get("/");
    const headerChecks = {
      "x-frame-options": landingRes.headers.get("x-frame-options") === "DENY",
      "x-content-type-options": landingRes.headers.get("x-content-type-options") === "nosniff",
      "referrer-policy": landingRes.headers.get("referrer-policy") === "strict-origin-when-cross-origin",
      "content-security-policy": (landingRes.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'"),
      "permissions-policy": (landingRes.headers.get("permissions-policy") ?? "").length > 0,
      "strict-transport-security": (landingRes.headers.get("strict-transport-security") ?? "").length > 0,
    };
    for (const [name, ok] of Object.entries(headerChecks)) check(`security header ${name}`, ok);

    // ── internal rate-limit endpoint is token-gated (review fix) ─────────
    const rlUnauth = await fetch(`${APP}/api/internal/rate-limit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ip: "1.2.3.4", path: "r" }) });
    check("POST /api/internal/rate-limit without internal token -> 403", rlUnauth.status === 403, `got ${rlUnauth.status}`);
    const { createHash } = await import("node:crypto");
    const internalToken = createHash("sha256").update(`${AUTH_SECRET}:beacon-internal-rate-limit-v1`).digest("hex");
    const rlAuth = await fetch(`${APP}/api/internal/rate-limit`, { method: "POST", headers: { "content-type": "application/json", "x-beacon-internal-token": internalToken }, body: JSON.stringify({ ip: "1.2.3.4", path: "r" }) });
    const rlAuthBody = await rlAuth.json();
    check("POST /api/internal/rate-limit with internal token -> allowed", rlAuth.status === 200 && rlAuthBody.allowed === true, JSON.stringify(rlAuthBody));
    const rlWrongToken = await fetch(`${APP}/api/internal/rate-limit`, { method: "POST", headers: { "content-type": "application/json", "x-beacon-internal-token": "deadbeef" }, body: JSON.stringify({ ip: "1.2.3.4", path: "r" }) });
    check("POST /api/internal/rate-limit with wrong token -> 403", rlWrongToken.status === 403, `got ${rlWrongToken.status}`);

    // ── costs/ledger sanity (fixture cost landed in ledger) ─────────────────
    const ledger = await dbClient.execute(`SELECT kind, COUNT(*) AS n, SUM(cost_usd_micros) AS micros FROM cost_ledger GROUP BY kind`);
    const kinds = Object.fromEntries(ledger.rows.map((r) => [String(r.kind), r]));
    check("cost_ledger has search rows with real fixture cost", !!kinds["search"] && Number(kinds["search"].micros) > 0, JSON.stringify(kinds));

    console.log(`\ne2e summary: ${passed} passed, ${failed} failed`);
  } finally {
    nextChild.kill("SIGTERM");
    mockChild.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    try {
      rmSync(DB_FILE, { force: true });
      rmSync(`${DB_FILE}-journal`, { force: true });
      rmSync(`${DB_FILE}-wal`, { force: true });
      rmSync(`${DB_FILE}-shm`, { force: true });
    } catch {
      // best-effort cleanup
    }
  }

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("e2e crashed:", err);
  process.exit(1);
});

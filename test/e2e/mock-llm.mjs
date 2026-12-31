#!/usr/bin/env node
/**
 * Offline OpenRouter mock (#16): serves the recorded real sonar fixture at
 * POST /chat/completions. The e2e rig points LLM_BASE_URL here, so the whole
 * pipeline runs without spending a single token.
 *
 * Usage: node test/e2e/mock-llm.mjs <port> <fixture-path>
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 3919);
const fixturePath = process.argv[3] ?? new URL("../fixtures/sonar-vegan-austin.json", import.meta.url).pathname;
const fixtureBody = readFileSync(fixturePath, "utf8");

const server = createServer((req, res) => {
  if (req.method === "POST" && (req.url ?? "").includes("/chat/completions")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(fixtureBody);
    });
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { message: "not found" } }));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[mock-llm] serving fixture on http://127.0.0.1:${port}`);
});

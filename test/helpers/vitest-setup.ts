/**
 * Vitest global setup — runs before every test file's imports.
 * Provides the env contract the app modules expect, so tests never need a
 * real OpenRouter key or DB provisioning.
 */
import { randomBytes } from "node:crypto";

process.env.DATABASE_URL = `file:/tmp/beacon-vitest-${process.pid}-${randomBytes(4).toString("hex")}.db`;
process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret-32b";
process.env.NEXTAUTH_URL ??= "http://localhost:3000";
// CI sets OPENROUTER_API_KEY="" (empty string is not nullish, so ??= keeps
// it) which would flip every mocked-LLM path into LlmKeyMissingError. Force
// the test key; the key-missing behavior is tested by explicitly deleting
// this var inside the test.
process.env.OPENROUTER_API_KEY = "test-key-not-real";
process.env.CRON_SECRET ??= "test-cron-secret";
process.env.LLM_BASE_URL ??= "http://127.0.0.1:9"; // tests inject fetchImpl; this URL is never hit

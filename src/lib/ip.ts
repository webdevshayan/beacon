import "server-only";
import { createHash } from "node:crypto";

/**
 * Client IP extraction per docs/security.md S6: take the Vercel-injected
 * proxy header only, hash before use as key material. Never store raw IPs.
 */
export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get("x-vercel-forwarded-for") ?? headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || "unknown";
  return sha256Hex(ip);
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

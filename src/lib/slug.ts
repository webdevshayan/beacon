import { randomBytes } from "node:crypto";

/**
 * Public/share tokens per docs/data-model.md #1 and docs/security.md S4:
 * 16 random bytes -> base64url = 22 chars, ~128 bits entropy. Never
 * sequential, never derived from ids or timestamps.
 */
export function generateSlug(): string {
  return randomBytes(16).toString("base64url");
}

/** URL-safe, 22 chars, base64url alphabet. */
export function isSlugShape(value: string): boolean {
  return /^[A-Za-z0-9_-]{22}$/.test(value);
}

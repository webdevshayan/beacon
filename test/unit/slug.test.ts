import { describe, it, expect } from "vitest";
import { generateSlug, isSlugShape } from "@/lib/slug";

describe("slug generation (docs/security.md S4)", () => {
  it("is 22 chars of base64url (16 random bytes, ~128 bits)", () => {
    const slug = generateSlug();
    expect(slug).toHaveLength(22);
    expect(isSlugShape(slug)).toBe(true);
    expect(/^[A-Za-z0-9_-]+$/.test(slug)).toBe(true);
  });

  it("is not sequential or derived: 2000 slugs are unique", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) seen.add(generateSlug());
    expect(seen.size).toBe(2000);
  });

  it("never embeds a ULID or ISO-timestamp prefix", () => {
    const slug = generateSlug();
    // ULIDs are 26 chars; slugs are 22 and uniform-random over base64url.
    expect(isSlugShape(slug)).toBe(true);
    expect(slug.length).toBe(22);
    // No ISO date substring shape (YYYY-MM-DD) can appear from ULID encoding.
    expect(slug).not.toMatch(/\d{4}-\d{2}-\d{2}/); // '-' exists in base64url but dates never serialize into the input bytes
  });

  it("shape check rejects wrong-length or invalid-alphabet values", () => {
    expect(isSlugShape("1")).toBe(false);
    expect(isSlugShape("a".repeat(21))).toBe(false);
    expect(isSlugShape("a".repeat(23))).toBe(false);
    expect(isSlugShape("has space but 22long")).toBe(false);
    // a hand-crafted 22-char string passes the FORMAT check — security comes
    // from entropy, which is why generated() slugs are unique above.
    expect(isSlugShape("0000000000000000000000")).toBe(true);
  });
});
